#!/bin/bash
set -e
pnpm install --frozen-lockfile
# No schema push here. Database changes are the additive SQL files in
# lib/db/migrations, applied by hand before the code that needs them.
