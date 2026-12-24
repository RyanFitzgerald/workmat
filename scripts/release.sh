#!/bin/bash
# Publishes the version in package.json, then checks the public download.
# `npm run release -- --check` only checks the latest public download.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=RyanFitzgerald/workmat
version=$(node -p "require('./package.json').version")
tag=v$version
fail() { echo "$1" >&2; exit 1; }

if [[ ${1:-} != --check ]]; then
  [[ $(git branch --show-current) == main ]] || fail 'Switch to main first.'
  [[ -z $(git status --porcelain) ]] || fail 'Commit your changes first.'
  [[ $(node -p "require('./package-lock.json').version") == "$version" ]] || fail 'package-lock.json has a different version. Use npm version.'
  awk -v v="$version" '/^## /{on=($2==v);next} on' CHANGELOG.md | grep -q . || fail "Add a $version section to CHANGELOG.md."
  git fetch -q origin main
  git merge-base --is-ancestor origin/main HEAD || fail 'Pull the latest main first.'
  [[ -z $(git ls-remote --tags origin "$tag") ]] || fail "$tag is already on GitHub. Use a new version."
  # An earlier push can fail after the tag exists here.
  git rev-parse -q --verify "refs/tags/$tag" >/dev/null || git tag "$tag"
  [[ $(git rev-parse "$tag^{commit}") == $(git rev-parse HEAD) ]] || fail "The local $tag points to another commit."
  git push --atomic origin main "$tag"

  # GitHub can take a moment to list the run.
  run=
  for _ in {1..30}; do
    run=$(gh run list -R $repo --workflow release.yml --branch "$tag" --limit 1 --json databaseId -q '.[].databaseId' 2>/dev/null || true)
    [[ -z $run ]] || break
    sleep 2
  done
  [[ -n $run ]] || fail "No workflow run found for $tag. Check https://github.com/$repo/actions, then run: npm run release -- --check"
  echo "https://github.com/$repo/actions/runs/$run"
  gh run watch "$run" -R $repo --exit-status --interval 15 >/dev/null || fail "The release workflow failed. Run: gh run view $run -R $repo --log-failed"
fi

base=https://github.com/$repo/releases/latest/download
tmp=$(mktemp -d)
trap 'hdiutil detach -quiet "$tmp/dmg" 2>/dev/null || true; rm -rf "$tmp"' EXIT
curl -fsSL "$base/latest-mac.yml" -o "$tmp/latest-mac.yml"
grep -qx "version: $version" "$tmp/latest-mac.yml" || fail "The update feed does not offer $version."
curl -fsSL "$base/Workmat-arm64.dmg" -o "$tmp/Workmat.dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$tmp/dmg" "$tmp/Workmat.dmg"
app=$tmp/dmg/Workmat.app
[[ $(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist") == "$version" ]] || fail 'The download has a different version.'
codesign --verify --deep --strict "$app"
spctl --assess --type execute --verbose "$app"
# The updater downloads this file by its versioned name.
curl -fsSIL -o /dev/null "https://github.com/$repo/releases/download/$tag/Workmat-$version-arm64-mac.zip"
echo "Workmat $version is live: https://github.com/$repo/releases/tag/$tag"
