#!/bin/sh
set -e

# The named volume may already contain files owned by root from a previous
# deploy (this image used to run as root) — fix ownership once per start,
# then drop to the non-root `node` user for the actual process.
mkdir -p "$CHIPMUNKS_DATA_DIR"
chown -R node:node "$CHIPMUNKS_DATA_DIR"

# shortcut: plain `su` (not gosu/tini) forwards signals less cleanly than a
# real init; fine for this single foreground process on a low-traffic app —
# revisit if graceful shutdown under load ever becomes a problem.
exec su node -c "exec $*"
