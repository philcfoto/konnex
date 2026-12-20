import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as route53 from 'aws-cdk-lib/aws-route53';
import { Construct } from 'constructs';
import { konnex } from '../config';

export interface FoundationStackProps extends StackProps {
  /** Where AWS Budgets sends forecast-spend alerts. */
  readonly alertEmail: string;
}

/**
 * Account-level foundations, deployed once by hand with admin credentials
 * (it creates the roles that CI then uses):
 *  - GitHub Actions OIDC provider and two roles, so no long-lived AWS keys exist
 *  - AWS Budgets forecast alerts
 *  - The Route 53 public hosted zone for konnex.co.uk (retained on destroy, so
 *    the nameservers set at the registrar never change)
 */
export class FoundationStack extends Stack {
  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, props);

    const { owner, repo, ownerId, repoId, defaultBranch } = konnex.github;
    // GitHub's legacy subject and the immutable-ID subject that repos created
    // after 15 July 2026 use by default (github.blog changelog 2026-04-23).
    const repoSubs = [`repo:${owner}/${repo}`, `repo:${owner}@${ownerId}/${repo}@${repoId}`];
    const subs = (suffix: string) => repoSubs.map((r) => `${r}:${suffix}`);

    // ---- GitHub Actions OIDC -------------------------------------------
    const github = new iam.OidcProviderNative(this, 'GitHubOidc', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });

    const trust = (subjects: string[]) =>
      new iam.WebIdentityPrincipal(github.oidcProviderArn, {
        StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
        StringLike: { 'token.actions.githubusercontent.com:sub': subjects },
      });

    // CDK bootstrap role names end in -<account>-<region>. Naming both
    // bootstrapped regions exactly keeps the policies free of wildcards.
    const cdkRoleArns = (...kinds: string[]) =>
      kinds.flatMap((kind) =>
        [konnex.region, konnex.edgeRegion].map(
          (region) =>
            `arn:${this.partition}:iam::${this.account}:role/cdk-${konnex.cdkQualifier}-${kind}-role-${this.account}-${region}`,
        ),
      );

    // Deploy role: only workflows on the default branch (push, schedule,
    // manual dispatch) can assume it. It holds no AWS permissions of its own;
    // it may only assume the CDK bootstrap roles, which CloudFormation then
    // uses. Pull requests, forks and other branches cannot get it.
    const deployRole = new iam.Role(this, 'GitHubDeployRole', {
      roleName: 'konnex-github-deploy',
      description: 'Assumed by GitHub Actions on the default branch to run cdk deploy/destroy',
      assumedBy: trust(subs(`ref:refs/heads/${defaultBranch}`)),
      maxSessionDuration: Duration.hours(1),
    });
    deployRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'AssumeCdkBootstrapRoles',
        actions: ['sts:AssumeRole', 'sts:TagSession'],
        resources: cdkRoleArns('deploy', 'file-publishing', 'image-publishing', 'lookup'),
      }),
    );

    // Plan role: pull requests from this repo can read deployed state for
    // `cdk diff`, through the read-only CDK lookup role and nothing else.
    const planRole = new iam.Role(this, 'GitHubPlanRole', {
      roleName: 'konnex-github-plan',
      description: 'Assumed by GitHub Actions on pull requests to run cdk diff (read-only)',
      assumedBy: trust(subs('pull_request')),
      maxSessionDuration: Duration.hours(1),
    });
    planRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'AssumeCdkLookupRole',
        actions: ['sts:AssumeRole', 'sts:TagSession'],
        resources: cdkRoleArns('lookup'),
      }),
    );

    // ---- Cost guardrails -------------------------------------------------
    // Credits are excluded, so alerts track the real usage that burns the
    // Free plan credits rather than a net figure that stays at $0.
    const maxThreshold = Math.max(...konnex.budgetAlertsUsd);
    new CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: 'konnex-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: maxThreshold, unit: 'USD' },
        costTypes: { includeCredit: false, includeRefund: false },
      },
      notificationsWithSubscribers: [
        ...konnex.budgetAlertsUsd.map((usd) => ({
          notification: {
            notificationType: 'FORECASTED',
            comparisonOperator: 'GREATER_THAN',
            threshold: usd,
            thresholdType: 'ABSOLUTE_VALUE',
          },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.alertEmail }],
        })),
        {
          // Belt and braces: an actual-spend alert once anything bills at all.
          notification: {
            notificationType: 'ACTUAL',
            comparisonOperator: 'GREATER_THAN',
            threshold: 1,
            thresholdType: 'ABSOLUTE_VALUE',
          },
          subscribers: [{ subscriptionType: 'EMAIL', address: props.alertEmail }],
        },
      ],
    });

    // ---- DNS ------------------------------------------------------------
    const zone = new route53.PublicHostedZone(this, 'Zone', {
      zoneName: konnex.domainName,
      comment: 'Konnex demo store. Managed by CDK; registrar nameservers point here.',
    });
    zone.applyRemovalPolicy(RemovalPolicy.RETAIN);

    // Only Amazon (ACM) may issue certificates for the domain.
    new route53.CaaRecord(this, 'Caa', {
      zone,
      values: [
        { flag: 0, tag: route53.CaaTag.ISSUE, value: 'amazon.com' },
        { flag: 0, tag: route53.CaaTag.ISSUEWILD, value: 'amazon.com' },
      ],
    });

    new CfnOutput(this, 'HostedZoneId', {
      value: zone.hostedZoneId,
      description: 'Put this in infra/cdk.json as context "hostedZoneId" once the nameservers are changed',
    });
    new CfnOutput(this, 'NameServers', {
      value: Fn.join(' ', zone.hostedZoneNameServers!),
      description: 'Set these four nameservers at the konnex.co.uk registrar',
    });
    new CfnOutput(this, 'GitHubDeployRoleArn', { value: deployRole.roleArn });
    new CfnOutput(this, 'GitHubPlanRoleArn', { value: planRole.roleArn });
  }
}
