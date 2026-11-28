#!/usr/bin/env bash
# MAB सर्वर e2e परीक्षण रनर — Termux और sandbox दोनों में चलता है।
set -u
cd "$(dirname "$0")/.."   # mab/server
mkdir -p ../tests/results
node tests/e2e.mjs 2>&1 | tee ../tests/results/e2e-run.log
exit "${PIPESTATUS[0]}"
