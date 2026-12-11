#!/usr/bin/env bash
set -euo pipefail

region=eu-north-1
repo=supabitapp/supaterm
account="$(aws sts get-caller-identity --query Account --output text)"
bucket="supaterm-pulumi-state-$account"
oidc_host=token.actions.githubusercontent.com
oidc_arn="arn:aws:iam::$account:oidc-provider/$oidc_host"

if ! aws s3api head-bucket --bucket "$bucket" --region "$region" >/dev/null 2>&1; then
  aws s3api create-bucket --bucket "$bucket" --region "$region" \
    --create-bucket-configuration "LocationConstraint=$region" >/dev/null
fi
aws s3api put-bucket-versioning --bucket "$bucket" --region "$region" \
  --versioning-configuration Status=Enabled

if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$oidc_arn" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url "https://$oidc_host" \
    --client-id-list sts.amazonaws.com >/dev/null
fi

trust() {
  local subjects="" subject
  for subject in "$@"; do
    subjects+="${subjects:+, }\"repo:$repo:$subject\""
  done
  cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "$oidc_arn" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "$oidc_host:aud": "sts.amazonaws.com" },
      "ForAnyValue:StringEquals": { "$oidc_host:sub": [$subjects] }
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
        "lightsail:Get*",
        "lightsail:PutInstancePublicPorts",
        "lightsail:OpenInstancePublicPorts",
        "lightsail:CloseInstancePublicPorts",
        "lightsail:AttachStaticIp",
        "lightsail:TagResource",
        "lightsail:UntagResource"
      ],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "$region" } }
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
      "Action": ["s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::$bucket/.pulumi/locks/*"
    },
    {
      "Effect": "Allow",
      "Action": "lightsail:Get*",
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "$region" } }
    },
    { "Effect": "Deny", "Action": "lightsail:GetInstanceAccessDetails", "Resource": "*" }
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
  environment:infra ref:refs/heads/main
ensure_role supaterm-infra-github-preview "GitHub Actions previews apps/infra" "$preview_permissions" \
  pull_request
echo "state:  s3://$bucket?region=$region"
