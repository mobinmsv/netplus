#!/bin/sh
set -eu
: "${DATABASE_URL:?DATABASE_URL is required}"
: "${SESSION_SECRET:?SESSION_SECRET is required (>=32 random bytes)}"
: "${PUBLIC_ORIGIN:?PUBLIC_ORIGIN is required, e.g. https://portal.example.ir}"
: "${SEED_ADMIN_EMAIL:?SEED_ADMIN_EMAIL is required}"
: "${SEED_ADMIN_PASSWORD:?SEED_ADMIN_PASSWORD is required}"
export CONTROL_KEY_DIR="${CONTROL_KEY_DIR:-/data/keys}"
export FILE_TRANSFER_DIR="${FILE_TRANSFER_DIR:-/data/file-transfers}"
export RECORDING_DIR="${RECORDING_DIR:-/data/recordings}"
node /app/apps/api/dist/index.js
