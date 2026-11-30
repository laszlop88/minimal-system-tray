#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Claude Code PreToolUse hook (ADR 0008).
# Runs `make check` before any Bash command that performs `git commit`, and
# blocks the commit (exit 2, output fed back to Claude) when it fails.

set -uo pipefail

input=$(cat)
command=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null)

# Only act on git commit invocations.
if ! printf '%s' "$command" | grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-[^[:space:]]+)*[[:space:]]+commit([[:space:]]|$)'; then
    exit 0
fi

if printf '%s' "$command" | grep -Eq -- '--no-verify'; then
    echo "Blocked: bypassing the pre-commit check is not allowed (ADR 0008)." >&2
    exit 2
fi

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || exit 2

if output=$(make check 2>&1); then
    exit 0
fi

{
    echo "Commit blocked: \`make check\` failed. Fix the cause and commit again."
    echo "Do not bypass this check or weaken tests/lint rules to pass it."
    echo
    printf '%s\n' "$output" | tail -n 80
} >&2
exit 2
