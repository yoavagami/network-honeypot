#!/usr/bin/env bash
# Lets this machine SSH to the server from wherever it is now (e.g. travelling): adds the current
# public IP to the instance's security group for port 22, tagged with a description. Existing rules
# (the provisioning machine's IP) are kept. Re-run when your address changes.
#
# Usage:
#   infrastructure/aws/allow-ssh-here.sh "SSH from Israel"     # add this machine's current IP
#   infrastructure/aws/allow-ssh-here.sh --list                # show who may SSH in
#   infrastructure/aws/allow-ssh-here.sh --remove 1.2.3.4      # take an address away again
set -euo pipefail

NAME="network-honeypot"
REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || echo us-east-1)}"
SG=$(aws ec2 describe-instances --region "$REGION" --filters "Name=tag:Name,Values=$NAME" "Name=instance-state-name,Values=running" \
  --query 'Reservations[0].Instances[0].SecurityGroups[0].GroupId' --output text)
[ -n "$SG" ] && [ "$SG" != "None" ] || { echo "No running $NAME instance found in $REGION." >&2; exit 1; }

list() {
  aws ec2 describe-security-group-rules --region "$REGION" --filters "Name=group-id,Values=$SG" \
    --query 'SecurityGroupRules[?FromPort==`22` && !IsEgress].[CidrIpv4,Description]' --output text
}

case "${1:-}" in
  --list) list; exit 0 ;;
  --remove)
    [ -n "${2:-}" ] || { echo "Usage: $0 --remove <ip>" >&2; exit 1; }
    aws ec2 revoke-security-group-ingress --region "$REGION" --group-id "$SG" --protocol tcp --port 22 --cidr "${2%/32}/32" >/dev/null
    echo "Removed ${2%/32}/32."; list; exit 0 ;;
esac

DESC="${1:-SSH from $(hostname -s)}"
IP=$(curl -fsS -m 10 https://checkip.amazonaws.com | tr -d '[:space:]')
[[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Could not determine this machine's public IP." >&2; exit 1; }
if list | awk '{print $1}' | grep -qx "$IP/32"; then
  echo "$IP is already allowed."
else
  aws ec2 authorize-security-group-ingress --region "$REGION" --group-id "$SG" \
    --ip-permissions "IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=$IP/32,Description=\"$DESC\"}]" >/dev/null
  echo "Allowed $IP ($DESC)."
fi
list
