#!/usr/bin/env bash
# Opens an SSH tunnel from this laptop to merchant-api on the server, for Agent Readiness runners
# (apps/readiness-runner). merchant-api listens on the server's loopback (127.0.0.1:8095); nginx never
# routes /internal/*, so this tunnel is the only way in. No public endpoint, no nginx change.
#
# Usage:
#   infrastructure/aws/readiness-tunnel.sh            # foreground; Ctrl-C closes it
#   infrastructure/aws/readiness-tunnel.sh --port 18095   # local port (default 18095)
# Then: READINESS_API_URL=http://127.0.0.1:18095 pnpm --filter @honeypot/readiness-runner readiness ping
set -euo pipefail

NAME="network-honeypot"
REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || echo us-east-1)}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
KEY_FILE="$REPO_ROOT/infrastructure/aws/${NAME}-key.pem"
LOCAL_PORT=18095
while [ $# -gt 0 ]; do
  case "$1" in
    --port) LOCAL_PORT="$2"; shift 2 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 1 ;;
  esac
done

PUBLIC_IP=$(aws ec2 describe-addresses --region "$REGION" --filters "Name=tag:Name,Values=$NAME" --query 'Addresses[0].PublicIp' --output text 2>/dev/null || echo "None")
if [ "$PUBLIC_IP" = "None" ] || [ -z "$PUBLIC_IP" ]; then
  echo "No provisioned instance found." >&2
  exit 1
fi
echo "Tunnel: http://127.0.0.1:${LOCAL_PORT} → ${PUBLIC_IP}:127.0.0.1:8095 (Ctrl-C to close)"
exec ssh -i "$KEY_FILE" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ExitOnForwardFailure=yes -N \
  -L "127.0.0.1:${LOCAL_PORT}:127.0.0.1:8095" "ubuntu@$PUBLIC_IP"
