#!/usr/bin/env bash
# Lets merchant-api store Agent Readiness screenshots in S3 (docs/agent-readiness/RUNNER.md): adds the inline
# policy "uhoney-readiness-evidence-s3" to the instance role, for the readiness-evidence/ prefix only.
#
# Delete rights are needed for the dashboards' "delete screenshots" buttons. The bucket is versioned, so the
# server deletes the exact object version it wrote (s3:DeleteObjectVersion): that is what frees the space.
# Nothing outside readiness-evidence/ (datasets/, models/) is touched by this policy.
#
# Usage:
#   infrastructure/aws/readiness-evidence-iam.sh               # bucket uhoney-training-data-<account>
#   infrastructure/aws/readiness-evidence-iam.sh --bucket NAME [--prefix readiness-evidence] [--role uhoney-dataset-export]
#   infrastructure/aws/readiness-evidence-iam.sh --print       # show the policy, change nothing
set -euo pipefail

ROLE="uhoney-dataset-export"
PREFIX="readiness-evidence"
BUCKET=""
PRINT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --bucket) BUCKET="$2"; shift 2 ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    --role) ROLE="$2"; shift 2 ;;
    --print) PRINT=1; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 1 ;;
  esac
done
if [ -z "$BUCKET" ]; then
  ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
  BUCKET="uhoney-training-data-${ACCOUNT}"
fi

POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadinessEvidence",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:DeleteObjectVersion"],
      "Resource": "arn:aws:s3:::${BUCKET}/${PREFIX}/*"
    }
  ]
}
JSON
)

if [ "$PRINT" = 1 ]; then echo "$POLICY"; exit 0; fi
aws iam put-role-policy --role-name "$ROLE" --policy-name uhoney-readiness-evidence-s3 --policy-document "$POLICY"
echo "Added uhoney-readiness-evidence-s3 to role $ROLE: s3://${BUCKET}/${PREFIX}/* (put, get, delete incl. versions)."
echo "On the server, merchant-api uses READINESS_EVIDENCE_BUCKET, or DATASET_BUCKET when that is empty."
