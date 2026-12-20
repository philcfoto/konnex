import { App, Aspects, Stack } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import * as logs from 'aws-cdk-lib/aws-logs';
import { LogRetentionGuardrail } from '../lib/aspects/guardrails';
import { konnex } from '../lib/config';
import { AppStack } from '../lib/stacks/app-stack';
import { CertificateStack } from '../lib/stacks/certificate-stack';
import { FoundationStack } from '../lib/stacks/foundation-stack';

const env = { account: '123456789012', region: konnex.region };

describe('FoundationStack', () => {
  const app = new App();
  const stack = new FoundationStack(app, 'Foundation', { env, alertEmail: 'alerts@example.com' });
  const t = Template.fromStack(stack);

  test('registers GitHub as an OIDC provider for STS', () => {
    t.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
  });

  test('deploy role trusts only the default branch of this repo', () => {
    t.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'konnex-github-deploy',
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
              StringLike: { 'token.actions.githubusercontent.com:sub': [
                'repo:philcfoto/konnex:ref:refs/heads/main',
                'repo:philcfoto@235701730/konnex@1503816269:ref:refs/heads/main',
              ] },
            },
          }),
        ],
      },
    });
  });

  test('plan role trusts only pull requests and can assume only the lookup role', () => {
    t.hasResourceProperties('AWS::IAM::Role', {
      RoleName: 'konnex-github-plan',
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: Match.objectLike({
              StringLike: { 'token.actions.githubusercontent.com:sub': [
                'repo:philcfoto/konnex:pull_request',
                'repo:philcfoto@235701730/konnex@1503816269:pull_request',
              ] },
            }),
          }),
        ],
      },
    });
    const policies = t.findResources('AWS::IAM::Policy');
    const planPolicy = Object.values(policies).find((p) =>
      JSON.stringify(p.Properties.Roles).includes('GitHubPlanRole'),
    );
    const resources = JSON.stringify(planPolicy?.Properties.PolicyDocument.Statement[0].Resource);
    expect(resources).toContain('lookup-role');
    expect(resources).not.toContain('deploy-role');
  });

  test('no IAM policy grants anything but sts:AssumeRole / sts:TagSession', () => {
    for (const policy of Object.values(t.findResources('AWS::IAM::Policy'))) {
      for (const statement of policy.Properties.PolicyDocument.Statement) {
        expect(statement.Action).toEqual(['sts:AssumeRole', 'sts:TagSession']);
        expect(JSON.stringify(statement.Resource)).not.toContain('*');
      }
    }
  });

  test('budget alerts at $5, $20 and $50 forecast, excluding credits', () => {
    t.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({
        TimeUnit: 'MONTHLY',
        CostTypes: { IncludeCredit: false, IncludeRefund: false },
      }),
      NotificationsWithSubscribers: Match.arrayWith(
        [5, 20, 50].map((usd) =>
          Match.objectLike({
            Notification: Match.objectLike({ NotificationType: 'FORECASTED', Threshold: usd }),
            Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'alerts@example.com' }],
          }),
        ),
      ),
    });
  });

  test('hosted zone for konnex.co.uk is retained on destroy', () => {
    t.hasResource('AWS::Route53::HostedZone', {
      Properties: { Name: 'konnex.co.uk.' },
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
  });

  test('CAA record limits certificate issuers to Amazon', () => {
    t.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'CAA',
      ResourceRecords: ['0 issue "amazon.com"', '0 issuewild "amazon.com"'],
    });
  });
});

describe('CertificateStack', () => {
  test('issues a DNS-validated apex + wildcard certificate', () => {
    const app = new App();
    const stack = new CertificateStack(app, 'Cert', { env, hostedZoneId: 'Z0123456789ABC' });
    Template.fromStack(stack).hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'konnex.co.uk',
      SubjectAlternativeNames: ['*.konnex.co.uk'],
      ValidationMethod: 'DNS',
      DomainValidationOptions: Match.arrayWith([
        { DomainName: 'konnex.co.uk', HostedZoneId: 'Z0123456789ABC' },
      ]),
    });
  });
});

describe('AppStack', () => {
  const app = new App();
  const stack = new AppStack(app, 'App', { env, stage: 'dev', version: 'abc123' });
  const t = Template.fromStack(stack);

  test('records the deployed version per stage', () => {
    t.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/konnex/dev/deployed-version',
      Value: 'abc123',
    });
  });

  test('has nothing that survives cdk destroy', () => {
    const retained = Object.entries(t.toJSON().Resources as Record<string, { DeletionPolicy?: string }>)
      .filter(([, r]) => r.DeletionPolicy === 'Retain')
      .map(([id]) => id);
    expect(retained).toEqual([]);
  });

  test('log groups keep 7 days', () => {
    t.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 7 });
  });
});

describe('LogRetentionGuardrail', () => {
  test('fails synth for a log group that keeps logs forever', () => {
    const app = new App();
    const stack = new Stack(app, 'Leaky', { env });
    new logs.LogGroup(stack, 'Forever', { retention: logs.RetentionDays.INFINITE });
    Aspects.of(stack).add(new LogRetentionGuardrail());
    Annotations.fromStack(stack).hasError('/Leaky/Forever/Resource', Match.stringLikeRegexp('retention'));
  });
});
