#!/usr/bin/env bash
# latest.json of a release, for the desktop apps to update themselves (src-tauri/src/updater.rs):
# for each system whose signed file is already in the release (its .sig), the file and its
# signature. Run by each job of desktop.yml once its files are uploaded (a system can update as
# soon as its own build is done, without waiting for the others), then once more at the end.
#
#   scripts/update-manifest.sh <tag>      (GH_TOKEN, GITHUB_REPOSITORY)
set -euo pipefail

tag=$1
repo=${GITHUB_REPOSITORY:?}
work=$(mktemp -d)
cd "$work"
gh release download "$tag" --repo "$repo" --pattern '*.sig' || true
if ! ls ./*.sig >/dev/null 2>&1; then
  echo "::notice::No signed file in $tag (no signing key): no latest.json."
  exit 0
fi
v="${tag#v}"
app=$(echo "$v" | sed -E 's/^([0-9]+)\.0*([0-9]+)\.0*([0-9]+)/\1.\2.\3/')
base="https://github.com/$repo/releases/download/$tag"
platforms='{}'
add() { # add <file> <updater target>...
  local file=$1; shift
  [ -f "$file.sig" ] || return 0
  for t in "$@"; do
    platforms=$(jq -c --arg t "$t" --arg u "$base/$file" --rawfile s "$file.sig" '. + {($t): {url: $u, signature: $s}}' <<<"$platforms")
  done
}
add "thermobox-$v-macos-universal.app.tar.gz" darwin-aarch64 darwin-x86_64 darwin-aarch64-app darwin-x86_64-app
add "thermobox-$v-windows-x64-setup.exe" windows-x86_64 windows-x86_64-nsis
add "thermobox-$v-linux-x86_64.AppImage" linux-x86_64 linux-x86_64-appimage
add "thermobox-$v-linux-amd64.deb" linux-x86_64-deb
add "thermobox-$v-linux-x86_64.rpm" linux-x86_64-rpm
notes=$(gh release view "$tag" --repo "$repo" --json url --jq .url)
jq -n --arg v "$app" --arg n "$notes" --arg d "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson p "$platforms" \
  '{version: $v, notes: $n, pub_date: $d, platforms: $p}' > latest.json
cat latest.json
gh release upload "$tag" latest.json --repo "$repo" --clobber
