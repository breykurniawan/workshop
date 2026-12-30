#!/bin/sh
set -eu
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
(cd dist && COPYFILE_DISABLE=1 zip -q -r "$stage/sakira-cpanel.zip" . -x '*.DS_Store')
COPYFILE_DISABLE=1 zip -q -r "$stage/sakira-source.zip" src public tests scripts Buka-Sakira.command README.md package.json package-lock.json tsconfig.json astro.config.mjs .gitignore -x '*.DS_Store'
for f in "$stage"/*.zip; do unzip -tq "$f"; mv "$f" ../; done
