#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Headless GNOME Shell integration tests.
#
# Placeholder: the real runner (headless shell with a virtual monitor on a
# private D-Bus session, enable/disable cycles, log assertions) is ticket T-005.
# Usage: tools/run-integration.sh <staged-extension-dir>

set -euo pipefail

echo "Integration tests are not implemented yet (ticket T-005)." >&2
echo "Staged extension: ${1:-<none>}" >&2
exit 1
