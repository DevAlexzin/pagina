#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
if [ ! -d .princess2/.git ]; then
    git init --initial-branch=main .princess2
fi
git -C .princess2 fetch --depth=1 https://github.com/DevAlexzin/Princess2.git a327f17c4b353f972cc382341516d8f71cd9d88b
git -C .princess2 checkout --detach FETCH_HEAD
npm --prefix .princess2 install --no-package-lock
test -f .princess2/starlights.js
test -f .princess2/node_modules/@whiskeysockets/baileys/package.json
echo "Princess2 y Baileys instalados en .princess2."
