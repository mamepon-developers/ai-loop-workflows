#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Smoke Verification for toheros
# Verifies dependency installation, TypeScript type-checking, and all unit tests
# under Node.js 26 native strip-types execution.
# Returning a non-zero exit code automatically escalates `Release` issues to `Wait`.
# ==============================================================================

echo "[smoke-test] Running toheros smoke verification..."

pnpm install --frozen-lockfile
pnpm typecheck
pnpm test

echo "[smoke-test] Typecheck and unit tests passed!"
