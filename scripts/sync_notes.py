#!/usr/bin/env python3
"""Build deterministic notes data from ChenTang01/Notes.

The source repository currently stores every note as a top-level list item in
README.md.  This script turns those items into a small JSON index plus one
Markdown file per note, and mirrors only the local images that the notes use.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import uuid
from contextlib import contextmanager
from pathlib import Path, PurePosixPath
from typing import Dict, Iterator, List, Optional, Sequence, Tuple
from urllib.parse import quote, unquote, urlsplit, urlunsplit


REPOSITORY = "https://github.com/ChenTang01/Notes"
CLONE_URL = f"{REPOSITORY}.git"
DEFAULT_REF = "main"
SITE_ROOT = Path(__file__).resolve().parents[1]
NOTES_ROOT = SITE_ROOT / "notes"

ENTRY_RE = re.compile(
    r"^- \*\*(?P<title>[^\n]+?)\*\*[ \t]+(?P<meta>[^\n]+?)[ \t]*$",
    re.MULTILINE,
)
META_RE = re.compile(
    r"^(?P<venue>.+?)[ \t]+\((?P<year>\d{4})\)[ \t]+(?P<authors>.+?)$"
)
MARKDOWN_IMAGE_RE = re.compile(
    r"(?P<prefix>!\[[^\]\n]*\]\(\s*)"
    r"(?P<destination><[^>\n]+>|[^\s)\n]+)"
    r"(?P<suffix>[^)\n]*\))"
)
HTML_IMAGE_RE = re.compile(
    r"(?P<prefix><img\b[^>]*?[ \t\r\n]src\s*=\s*)"
    r"(?P<quote>[\"'])(?P<url>[^\"']*)(?P=quote)",
    re.IGNORECASE,
)
HTML_IMAGE_UNQUOTED_RE = re.compile(
    r"(?P<prefix><img\b[^>]*?[ \t\r\n]src\s*=\s*)"
    r"(?P<url>[^\s>\"']+)",
    re.IGNORECASE,
)
ALLOWED_IMAGE_SUFFIXES = {
    ".avif",
    ".gif",
    ".jpeg",
    ".jpg",
    ".png",
    ".svg",
    ".webp",
}


class SyncError(RuntimeError):
    """A source, validation, or installation error safe to show to users."""


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sync the public Notes repository into static website data."
    )
    parser.add_argument(
        "--source",
        type=Path,
        help="Use an existing Notes checkout instead of cloning the public repository.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Check whether generated files are current without changing them.",
    )
    parser.add_argument(
        "--repo",
        default=CLONE_URL,
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--ref",
        default=DEFAULT_REF,
        help=argparse.SUPPRESS,
    )
    return parser.parse_args(argv)


def run_git(arguments: Sequence[str], cwd: Optional[Path] = None) -> str:
    command = ["git", *arguments]
    try:
        completed = subprocess.run(
            command,
            cwd=str(cwd) if cwd else None,
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except FileNotFoundError as error:
        raise SyncError("git is required but was not found on PATH") from error

    if completed.returncode != 0:
        detail = completed.stderr.strip() or completed.stdout.strip()
        raise SyncError(f"{' '.join(command)} failed: {detail}")
    return completed.stdout.strip()


@contextmanager
def source_checkout(args: argparse.Namespace) -> Iterator[Path]:
    if args.source:
        source = args.source.expanduser().resolve()
        if not source.is_dir():
            raise SyncError(f"source directory does not exist: {source}")
        yield source
        return

    with tempfile.TemporaryDirectory(prefix="chen-notes-") as temporary:
        source = Path(temporary) / "Notes"
        run_git(
            [
                "clone",
                "--depth",
                "1",
                "--single-branch",
                "--branch",
                args.ref,
                args.repo,
                str(source),
            ]
        )
        yield source


def git_commit(source: Path) -> Optional[str]:
    try:
        commit = run_git(["rev-parse", "HEAD"], cwd=source)
    except SyncError:
        return None
    if re.fullmatch(r"[0-9a-fA-F]{40}", commit):
        return commit.lower()
    return None


def slugify(title: str) -> str:
    ascii_title = (
        unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")
    digest = hashlib.sha256(title.encode("utf-8")).hexdigest()[:8]
    if not slug:
        return f"note-{digest}"
    if len(slug) > 72:
        slug = f"{slug[:63].rstrip('-')}-{digest}"
    return slug


def remove_outer_list_indent(raw_body: str, title: str) -> str:
    lines = raw_body.splitlines()
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()

    if not lines:
        raise SyncError(f"note has no body: {title}")

    output: List[str] = []
    for line_number, line in enumerate(lines, start=1):
        if not line.strip():
            output.append("")
        elif line.startswith("  "):
            output.append(line[2:])
        else:
            raise SyncError(
                f"body line {line_number} for {title!r} is not indented as part "
                "of its top-level README list item"
            )
    return "\n".join(output) + "\n"


def parse_readme(source_text: str) -> List[Dict[str, object]]:
    matches = list(ENTRY_RE.finditer(source_text))
    if not matches:
        raise SyncError("README.md contains no top-level '- **Title** ...' notes")

    notes: List[Dict[str, object]] = []
    seen_ids = set()
    for index, match in enumerate(matches):
        title = match.group("title").strip()
        meta = match.group("meta").strip()
        meta_match = META_RE.fullmatch(meta)
        if not meta_match:
            raise SyncError(
                f"could not parse metadata for {title!r}; expected "
                "'Venue (YYYY) Authors'"
            )

        note_id = slugify(title)
        if note_id in seen_ids:
            raise SyncError(f"duplicate generated note id: {note_id}")
        seen_ids.add(note_id)

        next_start = matches[index + 1].start() if index + 1 < len(matches) else len(source_text)
        body = remove_outer_list_indent(source_text[match.end() : next_start], title)
        notes.append(
            {
                "id": note_id,
                "order": index + 1,
                "title": title,
                "meta": meta,
                "venue": meta_match.group("venue").strip(),
                "year": int(meta_match.group("year")),
                "authorsText": meta_match.group("authors").strip(),
                "body": body,
            }
        )
    return notes


def local_asset(
    url: str,
    source: Path,
    assets: Dict[PurePosixPath, Path],
    casefolded_assets: Dict[str, PurePosixPath],
) -> Tuple[str, bool]:
    """Return a rewritten URL and whether it refers to a copied local asset."""

    parsed = urlsplit(html.unescape(url.strip()))
    scheme = parsed.scheme.lower()
    if scheme in {"http", "https", "data"} or parsed.netloc:
        return url, False
    if scheme:
        raise SyncError(f"unsupported image URL scheme in {url!r}")
    if not parsed.path or parsed.path.startswith("/") or "\\" in parsed.path:
        raise SyncError(f"unsafe local image path: {url!r}")

    decoded_path = unquote(parsed.path)
    relative = PurePosixPath(decoded_path)
    if relative.is_absolute() or any(part == ".." for part in relative.parts):
        raise SyncError(f"local image path escapes the Notes repository: {url!r}")
    clean_parts = tuple(part for part in relative.parts if part not in {"", "."})
    if not clean_parts:
        raise SyncError(f"empty local image path: {url!r}")
    relative = PurePosixPath(*clean_parts)

    if relative.suffix.lower() not in ALLOWED_IMAGE_SUFFIXES:
        raise SyncError(f"unsupported local image type: {relative.as_posix()}")

    source_root = source.resolve()
    candidate = source.joinpath(*relative.parts)
    if candidate.is_symlink():
        raise SyncError(f"refusing to copy symlinked image: {relative.as_posix()}")
    try:
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(source_root)
    except (FileNotFoundError, ValueError) as error:
        raise SyncError(f"missing or unsafe local image: {relative.as_posix()}") from error
    if not resolved.is_file():
        raise SyncError(f"local image is not a file: {relative.as_posix()}")

    folded = relative.as_posix().casefold()
    previous = casefolded_assets.get(folded)
    if previous is not None and previous != relative:
        raise SyncError(
            "image paths differ only by case and are unsafe on common local "
            f"filesystems: {previous.as_posix()} and {relative.as_posix()}"
        )
    casefolded_assets[folded] = relative
    assets[relative] = resolved

    encoded_path = quote(relative.as_posix(), safe="/-._~")
    rewritten = urlunsplit(("", "", f"media/{encoded_path}", parsed.query, parsed.fragment))
    return rewritten, True


def rewrite_images(
    markdown: str,
    source: Path,
    assets: Dict[PurePosixPath, Path],
    casefolded_assets: Dict[str, PurePosixPath],
) -> str:
    def markdown_replacement(match: re.Match[str]) -> str:
        destination = match.group("destination")
        angled = destination.startswith("<") and destination.endswith(">")
        raw_url = destination[1:-1] if angled else destination
        rewritten, is_local = local_asset(raw_url, source, assets, casefolded_assets)
        if not is_local:
            return match.group(0)
        if angled:
            rewritten = f"<{rewritten}>"
        return f"{match.group('prefix')}{rewritten}{match.group('suffix')}"

    def html_replacement(match: re.Match[str]) -> str:
        rewritten, is_local = local_asset(
            match.group("url"), source, assets, casefolded_assets
        )
        if not is_local:
            return match.group(0)
        escaped = html.escape(rewritten, quote=True)
        quote_character = match.group("quote")
        return f"{match.group('prefix')}{quote_character}{escaped}{quote_character}"

    def unquoted_html_replacement(match: re.Match[str]) -> str:
        rewritten, is_local = local_asset(
            match.group("url"), source, assets, casefolded_assets
        )
        if not is_local:
            return match.group(0)
        return f"{match.group('prefix')}\"{html.escape(rewritten, quote=True)}\""

    rewritten = MARKDOWN_IMAGE_RE.sub(markdown_replacement, markdown)
    rewritten = HTML_IMAGE_RE.sub(html_replacement, rewritten)
    return HTML_IMAGE_UNQUOTED_RE.sub(unquoted_html_replacement, rewritten)


def source_hash(readme_bytes: bytes, assets: Dict[PurePosixPath, Path]) -> str:
    digest = hashlib.sha256()
    digest.update(b"README.md\0")
    digest.update(readme_bytes)
    for relative, path in sorted(assets.items(), key=lambda item: item[0].as_posix()):
        digest.update(b"\0")
        digest.update(relative.as_posix().encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()


def write_utf8(path: Path, value: str) -> None:
    # Pin line endings so local macOS/Windows runs and Linux Actions produce
    # byte-identical generated files.
    with path.open("w", encoding="utf-8", newline="\n") as output:
        output.write(value)


def build_outputs(source: Path, stage: Path, repository: str, ref: str) -> None:
    readme = source / "README.md"
    if not readme.is_file():
        raise SyncError(f"source README.md does not exist: {readme}")

    readme_bytes = readme.read_bytes()
    try:
        source_text = readme_bytes.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SyncError("source README.md is not valid UTF-8") from error
    source_text = source_text.replace("\r\n", "\n").replace("\r", "\n")

    parsed_notes = parse_readme(source_text)
    assets: Dict[PurePosixPath, Path] = {}
    casefolded_assets: Dict[str, PurePosixPath] = {}

    data = stage / "data"
    content = data / "content"
    media = stage / "media"
    content.mkdir(parents=True)
    media.mkdir(parents=True)

    index_notes: List[Dict[str, object]] = []
    for note in parsed_notes:
        note_id = str(note["id"])
        rewritten_body = rewrite_images(
            str(note["body"]), source, assets, casefolded_assets
        )
        write_utf8(content / f"{note_id}.md", rewritten_body)
        index_notes.append(
            {
                "id": note_id,
                "order": note["order"],
                "title": note["title"],
                "meta": note["meta"],
                "venue": note["venue"],
                "year": note["year"],
                "authorsText": note["authorsText"],
                "contentUrl": f"data/content/{note_id}.md",
            }
        )

    for relative, source_path in sorted(
        assets.items(), key=lambda item: item[0].as_posix()
    ):
        destination = media.joinpath(*relative.parts)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source_path, destination)

    clone_display = repository[:-4] if repository.endswith(".git") else repository
    payload = {
        "schemaVersion": 1,
        "source": {
            "repository": clone_display,
            "ref": ref,
            "commit": git_commit(source),
            "contentHash": source_hash(source_text.encode("utf-8"), assets),
        },
        "notes": index_notes,
    }
    index_text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    write_utf8(data / "index.json", index_text)


def file_snapshot(directory: Path) -> Dict[str, bytes]:
    if not directory.exists():
        return {}
    if directory.is_symlink() or not directory.is_dir():
        raise SyncError(f"generated output path is not a directory: {directory}")

    snapshot: Dict[str, bytes] = {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink():
            raise SyncError(f"generated output contains a symlink: {path}")
        if path.is_file():
            snapshot[path.relative_to(directory).as_posix()] = path.read_bytes()
    return snapshot


def output_changes(stage: Path) -> List[str]:
    changes: List[str] = []
    for name in ("data", "media"):
        expected = file_snapshot(stage / name)
        current = file_snapshot(NOTES_ROOT / name)
        for relative in sorted(expected.keys() - current.keys()):
            changes.append(f"+ notes/{name}/{relative}")
        for relative in sorted(current.keys() - expected.keys()):
            changes.append(f"- notes/{name}/{relative}")
        for relative in sorted(expected.keys() & current.keys()):
            if expected[relative] != current[relative]:
                changes.append(f"~ notes/{name}/{relative}")
    return changes


def remove_path(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.exists():
        shutil.rmtree(path)


def install_outputs(stage: Path) -> None:
    names = ("data", "media")
    backup = NOTES_ROOT / f".sync-notes-backup-{uuid.uuid4().hex}"
    backup.mkdir()
    installed = set()
    preserve_backup = False
    try:
        for name in names:
            target = NOTES_ROOT / name
            old = backup / name
            if target.exists() or target.is_symlink():
                os.replace(target, old)
            os.replace(stage / name, target)
            installed.add(name)
    except Exception as error:
        rollback_errors = []
        for name in reversed(names):
            target = NOTES_ROOT / name
            old = backup / name
            try:
                if name in installed:
                    remove_path(target)
                if old.exists() or old.is_symlink():
                    os.replace(old, target)
            except Exception as rollback_error:  # pragma: no cover - catastrophic I/O
                rollback_errors.append(str(rollback_error))
        preserve_backup = bool(rollback_errors)
        detail = f"; rollback errors: {'; '.join(rollback_errors)}" if rollback_errors else ""
        raise SyncError(f"could not install generated notes: {error}{detail}") from error
    finally:
        # If rollback itself ever fails, keep the old files in their explicit
        # backup directory rather than deleting the last recoverable copy.
        if backup.exists() and not preserve_backup:
            shutil.rmtree(backup)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    NOTES_ROOT.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=".sync-notes-stage-", dir=str(NOTES_ROOT)))
    try:
        with source_checkout(args) as source:
            build_outputs(source, stage, args.repo, args.ref)

        changes = output_changes(stage)
        if args.check:
            if changes:
                print("Notes data is out of date:")
                for change in changes:
                    print(f"  {change}")
                return 1
            print("Notes data is up to date.")
            return 0

        if not changes:
            print("Notes data is already up to date.")
            return 0

        install_outputs(stage)
        print(f"Synced {len(file_snapshot(NOTES_ROOT / 'data')) - 1} notes.")
        for change in changes:
            print(f"  {change}")
        return 0
    except (SyncError, OSError) as error:
        print(f"sync-notes: {error}", file=sys.stderr)
        return 2
    finally:
        if stage.exists():
            shutil.rmtree(stage)


if __name__ == "__main__":
    raise SystemExit(main())
