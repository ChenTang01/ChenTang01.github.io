#!/bin/bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "$project_dir"

python3 scripts/sync_notes.py "$@"
