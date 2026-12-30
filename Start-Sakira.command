#!/bin/zsh
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd -- "${0:A:h}"
if (( $# == 0 )); then set -- --all; fi
exec python3 live/scripts/sakira-local.py start "$@"
