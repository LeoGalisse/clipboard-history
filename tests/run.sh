#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/.."
for t in tests/*.test.js; do
  echo "== $t =="
  gjs -m "$t"
done
echo "All tests passed."
