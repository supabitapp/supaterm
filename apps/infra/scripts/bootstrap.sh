#!/usr/bin/env bash
set -euo pipefail

state_region=eu-north-1
relay_regions="$(jq -c '[.[] | select(.cloud == "aws") | .region] + ["eu-west-2"] | unique' "$(dirname "$0")/../relays.json")"
repo=supabitapp/supaterm
account="$(aws sts get-caller-identity --query Account --output text)"
bucket="supaterm-pulumi-state-$account"
oidc_host=token.actions.githubusercontent.com
oidc_arn="arn:aws:iam::$account:oidc-provider/$oidc_host"
subject_prefix="$(gh api "repos/$repo/actions/oidc/customization/sub" --jq '.sub_claim_prefix // empty')"
subject_prefix="${subject_prefix:-repo:$repo}"

if ! aws s3api head-bucket --bucket "$bucket" --region "$state_region" >/dev/null 2>&1; then
  aws s3api create-bucket --bucket "$bucket" --region "$state_region" \
    --create-bucket-configuration "LocationConstraint=$state_region" >/dev/null
fi
aws s3api put-bucket-versioning --bucket "$bucket" --region "$state_region" \
  --versioning-configuration Status=Enabled

if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$oidc_arn" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url "https://$oidc_host" \
    --client-id-list sts.amazonaws.com >/dev/null
fi

trust() {
  local subjects="" subject
  for subject in "$@"; do
    subjects+="${subjects:+, }\"$subject_prefix:$subject\""
  done
  cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "$oidc_arn" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "$oidc_host:aud": "sts.amazonaws.com", "$oidc_host:sub": [$subjects] }
    }
  }]
}
JSON
}

deploy_permissions="$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::$bucket" },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::$bucket/*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "lightsail:GetInstance",
        "lightsail:GetInstancePortStates",
        "lightsail:GetStaticIp",
        "lightsail:GetInstanceAccessDetails",
        "lightsail:GetOperation",
        "lightsail:PutInstancePublicPorts",
        "lightsail:AttachStaticIp",
        "lightsail:TagResource",
        "lightsail:UntagResource"
      ],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": $relay_regions } }
    }
  ]
}
JSON
)"

preview_permissions="$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::$bucket" },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::$bucket/*" },
    {
      "Effect": "Allow",
      "Action": ["lightsail:GetInstance", "lightsail:GetInstancePortStates", "lightsail:GetStaticIp"],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": $relay_regions } }
    }
  ]
}
JSON
)"

ensure_role() {
  local name="$1" description="$2" permissions="$3" policy
  shift 3
  policy="$(trust "$@")"
  if aws iam get-role --role-name "$name" >/dev/null 2>&1; then
    aws iam update-assume-role-policy --role-name "$name" --policy-document "$policy"
  else
    aws iam create-role --role-name "$name" --assume-role-policy-document "$policy" \
      --description "$description" >/dev/null
  fi
  aws iam put-role-policy --role-name "$name" --policy-name infra --policy-document "$permissions"
  echo "role:   arn:aws:iam::$account:role/$name"
}

ensure_role supaterm-infra-github "GitHub Actions deploys apps/infra" "$deploy_permissions" \
  environment:infra environment:infra-drift
ensure_role supaterm-infra-github-preview "GitHub Actions previews apps/infra" "$preview_permissions" \
  pull_request
echo "state:  s3://$bucket?region=$state_region"
