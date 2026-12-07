#!/bin/bash
# Double-click in Finder to sync, or run ./sync-notes.command --check.
# Forward all arguments to the shared Python sync script.

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export PYTHONUTF8=1

sync_pause=false
sync_check=false
if [[ $# -eq 0 && -t 0 ]]; then
    sync_pause=true
fi
for argument in "$@"; do
    if [[ "$argument" == --check ]]; then
        sync_check=true
    fi
done

finish() {
    sync_exit_code=$?
    if [[ "$sync_pause" == true ]]; then
        printf '\nPress Return to finish…'
        read -r
    fi
    exit "$sync_exit_code"
}
trap finish EXIT

cd -- "$(dirname -- "${BASH_SOURCE[0]}")" || {
    printf 'Could not open the website folder.\n' >&2
    exit 2
}

sync_python=''
for candidate in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
    if "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 8))' >/dev/null 2>&1; then
        sync_python="$candidate"
        break
    fi
done

if [[ -z "$sync_python" ]]; then
    printf 'Python 3.8 or newer is required. Install it and try again.\n' >&2
    exit 2
fi

printf 'Syncing notes…\n\n'
"$sync_python" scripts/sync_notes.py "$@"
sync_result=$?

if [[ "$sync_check" == true && $sync_result -eq 1 ]]; then
    printf '\nUpdates are available. Double-click this file to sync.\n'
elif [[ $sync_result -ne 0 ]]; then
    printf '\nSync failed (exit code %s). See the message above.\n' "$sync_result" >&2
elif [[ "$sync_check" == false && $# -eq 0 ]]; then
    printf '\nSync complete. To publish local changes, commit and push them to GitHub.\n'
fi
exit "$sync_result"
