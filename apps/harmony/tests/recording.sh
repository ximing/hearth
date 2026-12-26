#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cpp=entry/src/main/cpp
"${CXX:-c++}" -std=c++17 -Wall -Wextra -Werror -pthread -Itests/mock -I"$cpp" \
    tests/recording.cpp "$cpp/Pcm.cpp" "$cpp/Mic.cpp" -lz -o "$tmp/recording"
"$tmp/recording" "$tmp"
