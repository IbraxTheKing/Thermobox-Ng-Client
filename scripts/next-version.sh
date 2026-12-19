#!/usr/bin/env bash
# Next version of the client (rolling release), for the Beta / RC and Nightly workflows.
#
# The client is a rolling release: YY.M.PATCH, where PATCH counts every update of the month,
# fixes and features alike.
#   - the last stable is of the current month (or later): the next version is its patch + 1
#     (26.12.0 published in December -> 26.12.1);
#   - else a new month starts: YY.M.0 of the current month (26.12.3, now January 2027 -> 27.1.0: no leading zero since 27.1);
#   - no stable yet: the version of the last prerelease, else YY.M.0 of the current month.
#
# Prints the version (e.g. 26.12.1). Reads the tags of the repository in the current directory;
# NOW=YYMM (e.g. 2701) replaces the current month, for tests.
set -euo pipefail

now=${NOW:-$(date -u +%y%m)}
now_yy=$((10#${now:0:2}))
now_mm=$((10#${now:2:2}))

stable=$(git tag --list | grep -E '^v?[0-9]+\.[0-9]+(\.[0-9]+)?$' | sed 's/^v//' | sort -V | tail -n1 || true)
if [ -n "$stable" ]; then
  IFS=. read -r sy sm sp <<<"$stable"
  sy=$((10#$sy)); sm=$((10#$sm)); sp=$((10#${sp:-0}))
  if [ $((sy * 100 + sm)) -ge $((now_yy * 100 + now_mm)) ]; then
    printf '%d.%d.%d\n' "$sy" "$sm" "$((sp + 1))"
    exit 0
  fi
else
  pre=$(git tag --list | grep -E '^v?[0-9]+\.[0-9]+\.[0-9]+-' | sed -E 's/^v//; s/-.*//' | sort -V | tail -n1 || true)
  if [ -n "$pre" ]; then
    IFS=. read -r py pm pp <<<"$pre"
    printf '%d.%d.%d\n' "$((10#$py))" "$((10#$pm))" "$((10#$pp))"
    exit 0
  fi
fi
printf '%d.%d.0\n' "$now_yy" "$now_mm"
