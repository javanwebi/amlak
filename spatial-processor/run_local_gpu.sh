#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
python3 reconstruct_pipeline.py --check
echo "Starting BamYazd Spatial 3D GPU Worker on port ${PORT:-8787}..."
exec uvicorn worker_server:app --host 0.0.0.0 --port "${PORT:-8787}"
