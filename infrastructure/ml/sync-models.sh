#!/usr/bin/env bash
# Copy model bundles from S3 (s3://$DATASET_BUCKET/models/<version>/) to ~/uhoney-models/<version>/ on this
# server, where merchant-api loads them (docs/ML.md). Only versions not here yet; a
# bundle is never changed once copied. Installed as a cron job by infrastructure/aws/deploy.sh.
# Uses the dataset-export image (boto3) and the instance role (read on models/*). No-op without DATASET_BUCKET.
# Usage: infrastructure/ml/sync-models.sh <repo-dir>
set -euo pipefail
REPO_DIR="${1:?Usage: sync-models.sh <repo-dir>}"
cd "$REPO_DIR"
set -a; source .env; set +a
[ -n "${DATASET_BUCKET:-}" ] || exit 0
mkdir -p "$HOME/uhoney-models"
docker image inspect uhoney-dataset-export >/dev/null 2>&1 || docker build -q -t uhoney-dataset-export infrastructure/dataset >/dev/null
docker run --rm -e AWS_DEFAULT_REGION="${AWS_REGION:-us-east-1}" -e BUCKET="$DATASET_BUCKET" \
  --user "$(id -u):$(id -g)" -v "$HOME/uhoney-models:/models" --entrypoint python uhoney-dataset-export -c '
import os, re, boto3
s3, bucket = boto3.client("s3"), os.environ["BUCKET"]
pages = s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix="models/", Delimiter="/")
versions = [p["Prefix"].split("/")[1] for page in pages for p in page.get("CommonPrefixes", [])]
for v in versions:
    if not re.fullmatch(r"m-\d{8}-[0-9a-f]{8}", v) or os.path.exists(f"/models/{v}/model.json"):
        continue
    tmp = f"/models/.{v}.partial"
    os.makedirs(tmp, exist_ok=True)
    for o in s3.list_objects_v2(Bucket=bucket, Prefix=f"models/{v}/").get("Contents", []):
        name = o["Key"].split("/")[-1]
        if re.fullmatch(r"[A-Za-z0-9_.-]+", name):
            s3.download_file(bucket, o["Key"], f"{tmp}/{name}")
    if os.path.exists(f"{tmp}/model.json"):
        os.rename(tmp, f"/models/{v}")
        print("synced", v)
'
