#!/usr/bin/env bash
# Nightly training-dataset export (docs/DATASET.md). Installed as a cron job by infrastructure/aws/deploy.sh.
# Writes ~/datasets/<date>/ on the host and, when DATASET_BUCKET is set in .env and the instance role
# allows it, uploads the same files to s3://$DATASET_BUCKET/datasets/<date>/ and datasets/latest/.
# Usage: infrastructure/dataset/export-cron.sh <repo-dir>
set -euo pipefail
REPO_DIR="${1:?Usage: export-cron.sh <repo-dir>}"
cd "$REPO_DIR"
set -a; source .env; set +a
mkdir -p "$HOME/datasets" && chmod 777 "$HOME/datasets"
docker build -q -t uhoney-dataset-export infrastructure/dataset >/dev/null
docker run --rm --network "container:$(docker compose ps -q postgres)" \
  -e PGHOST=localhost -e POSTGRES_DB="${POSTGRES_DB:-honeypot}" \
  -e POSTGRES_SUPERUSER="${POSTGRES_SUPERUSER:-honeypot_owner}" -e POSTGRES_SUPERUSER_PASSWORD \
  -e DATASET_BUCKET="${DATASET_BUCKET:-}" -e AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" \
  -e DEPLOYED_SHA="$(sed -n 's/^commit=//p' .deployed-commit 2>/dev/null || echo unknown)" \
  -v "$HOME/datasets:/out" uhoney-dataset-export
# Keep 30 local snapshots (S3 keeps every one).
ls -1d "$HOME"/datasets/20*/ 2>/dev/null | sort | head -n -30 | xargs -r rm -rf
