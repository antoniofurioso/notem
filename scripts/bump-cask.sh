#!/usr/bin/env bash
# Point the Homebrew cask at a published release: scripts/bump-cask.sh 0.7.0
set -euo pipefail
v="${1:?usage: scripts/bump-cask.sh <version>}"
dmg="Notem_${v}_universal.dmg"
sha=$(gh api "repos/antoniofurioso/notem/releases/tags/v${v}" --jq ".assets[] | select(.name==\"${dmg}\") | .digest" | sed 's/^sha256://')
[ -n "$sha" ] || { echo "No ${dmg} in release v${v} (is the build finished?)" >&2; exit 1; }
tmp=$(mktemp -d)
gh repo clone antoniofurioso/homebrew-notem "$tmp" -- -q
sed -i '' -E "s/^  version \".*\"/  version \"${v}\"/; s/^  sha256 \".*\"/  sha256 \"${sha}\"/" "$tmp/Casks/notem.rb"
git -C "$tmp" commit -qam "Notem ${v}" && git -C "$tmp" push -q
rm -rf "$tmp"
echo "Cask now points to Notem ${v}"
