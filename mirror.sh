#!/usr/bin/env bash
# Pushes this folder, with its history, to the SDK's public repository (github.com/fobodotfun/sdk). That repository is
# a copy: the package is changed here, beside the API it speaks to, and published there by this script.
#   pnpm sdk:mirror          the checked-out commit
#   pnpm sdk:mirror <ref>    another commit or branch
set -euo pipefail

MIRROR_URL='git@github-fobodotfun:fobodotfun/sdk.git'
PREFIX='packages/sdk'
REF="${1:-HEAD}"

cd "$(git rev-parse --show-toplevel)"
if [ "$REF" = HEAD ] && [ -n "$(git status --porcelain -- "$PREFIX")" ]; then
    echo "[sdk:mirror] $PREFIX has uncommitted changes: commit them first" >&2
    exit 1
fi
# only this folder's commits, rewritten with it as the root; the same commits give the same result, so a later run
# pushes as a fast-forward
split="$(git subtree split --quiet --prefix="$PREFIX" "$REF")"
echo "[sdk:mirror] $(git rev-parse --short "$REF") -> $MIRROR_URL main ($(git rev-parse --short "$split"))"
git push "$MIRROR_URL" "$split:refs/heads/main"
