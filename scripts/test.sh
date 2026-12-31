#!/bin/sh
# Runs the test suites side by side and prints only what matters.
#   scripts/test.sh             everything
#   scripts/test.sh zoom pages  only these files (tests/e2e, tests/unit, tests/real)
# With MH_MOODLE=http://127.0.0.1:8081 also tests/real, against a real Moodle.
cd "$(dirname "$0")/.." || exit 1
out=$(mktemp -d); fail=0
if [ $# -gt 0 ]; then
  list=$(for n in "$@"; do ls tests/*/"$n".test.mjs; done)
else
  list=$(ls tests/e2e/*.test.mjs; [ -n "$MH_MOODLE" ] && ls tests/real/*.test.mjs)
  node --test tests/unit/*.test.mjs > "$out/unit.txt" 2>&1 || true
fi
printf '%s\n' $list | xargs -P "${JOBS:-7}" -I{} sh -c 'node --test "{}" > "'"$out"'/$(echo "{}" | sed "s#tests/##; s#/#-#; s#.test.mjs##").txt" 2>&1 || true'
for f in "$out"/*.txt; do
  echo "$(basename "$f" .txt): $(grep -E '^# (pass|fail)' "$f" | tr '\n' ' ')"
  if ! grep -q '^# fail 0' "$f"; then fail=1; grep -A30 -E '^ *not ok' "$f"; fi
done
rm -rf "$out"
exit $fail
