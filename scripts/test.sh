#!/bin/sh
# Runs every test suite at the same time and prints only what matters.
cd "$(dirname "$0")/.." || exit 1
out=$(mktemp -d); fail=0
for t in tests/unit tests/e2e/moodle tests/e2e/moodle-more tests/e2e/zoom tests/e2e/zoom-more tests/e2e/zoom-links tests/e2e/pages tests/e2e/store-build; do
  case $t in tests/unit) files='tests/unit/*.test.mjs' ;; *) files="$t.test.mjs" ;; esac
  node --test $files > "$out/$(basename $t).txt" 2>&1 &
done
wait
for f in "$out"/*.txt; do
  echo "$(basename "$f" .txt): $(grep -E '^# (pass|fail)' "$f" | tr '\n' ' ')"
  if ! grep -q '^# fail 0' "$f"; then fail=1; grep -A30 -E '^ *not ok' "$f"; fi
done
exit $fail
