#!/usr/bin/env bash
set -euo pipefail
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$project_dir/backend/.env" ]]; then
  echo 'Create backend/.env from backend/.env.example and set a unique admin password before first launch.' >&2
  exit 1
fi
cd "$project_dir/frontend"
if [[ ! -d node_modules ]]; then
  npm ci
fi
npm run build
cd "$project_dir/backend"
exec cargo run
