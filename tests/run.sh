#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/.."
shopt -s nullglob
for t in tests/*.test.js; do
  echo "== $t =="
  gjs -m "$t"
done
echo "All tests passed."
