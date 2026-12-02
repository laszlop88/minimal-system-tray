#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Package check (T-034, NFR-RELP-03): the release ZIP must contain exactly the
# tracked runtime files: nothing missing, and no tests, docs, tooling,
# development files or untracked files that happen to sit in a shipped folder.
#
# Usage: tools/check-package.sh <zip> <runtime file or dir>...
#        (the Makefile passes RUNTIME_FILES)

set -euo pipefail

ZIP=${1:?usage: $0 <zip> <runtime file or dir>...}
shift
(($# > 0)) || { echo "no runtime files given" >&2; exit 2; }
[[ -f "$ZIP" ]] || { echo "no such ZIP: $ZIP" >&2; exit 2; }

cd "$(dirname "$0")/.."

expected=$(git ls-files -- "$@" | grep -v '\.gitkeep$' | sort)
actual=$(unzip -Z1 "$ZIP" | grep -v '/$' | sort)

[[ -n "$expected" ]] || { echo "no tracked runtime files found" >&2; exit 1; }

if [[ "$expected" != "$actual" ]]; then
    echo "package contents differ from the tracked runtime files:" >&2
    echo "(< missing from the ZIP, > not a tracked runtime file)" >&2
    diff <(echo "$expected") <(echo "$actual") >&2 || true
    exit 1
fi

# The packed metadata must be the repository's, with matching versions.
packed_meta=$(unzip -p "$ZIP" metadata.json)
[[ "$packed_meta" == "$(cat metadata.json)" ]] ||
    { echo "packed metadata.json differs from the repository's" >&2; exit 1; }
meta_version=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["version-name"])' <<<"$packed_meta")
pkg_version=$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')
[[ "$meta_version" == "$pkg_version" ]] ||
    { echo "metadata.json version-name $meta_version != package.json version $pkg_version" >&2; exit 1; }

echo "package ok: $(wc -l <<<"$actual") files, version $meta_version"
