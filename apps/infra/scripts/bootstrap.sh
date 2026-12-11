#!/usr/bin/env bash
set -euo pipefail

region=eu-north-1
repo=supabitapp/supaterm
role=supaterm-infra-github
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
aws s3api put-public-access-block --bucket "$bucket" --region "$region" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$oidc_arn" >/dev/null 2>&1; then
  aws iam create-open-id-connect-provider --url "https://$oidc_host" \
    --client-id-list sts.amazonaws.com >/dev/null
fi

trust="$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "$oidc_arn" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "$oidc_host:aud": "sts.amazonaws.com" },
      "ForAnyValue:StringEquals": {
        "$oidc_host:sub": [
          "repo:$repo:pull_request",
          "repo:$repo:environment:infra",
          "repo:$repo:ref:refs/heads/main"
        ]
      }
    }
  }]
}
JSON
)"

permissions="$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::$bucket"
    },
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

if aws iam get-role --role-name "$role" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$role" --policy-document "$trust"
else
  aws iam create-role --role-name "$role" --assume-role-policy-document "$trust" \
    --description "GitHub Actions deploys apps/infra" >/dev/null
fi
aws iam put-role-policy --role-name "$role" --policy-name infra --policy-document "$permissions"

echo "state:  s3://$bucket?region=$region"
echo "role:   arn:aws:iam::$account:role/$role"
