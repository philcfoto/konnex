#!/usr/bin/env node
import { App, Annotations, Aspects, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { applyProjectTags, LogRetentionGuardrail } from '../lib/aspects/guardrails';
import { konnex } from '../lib/config';
import { AppStack } from '../lib/stacks/app-stack';
import { CertificateStack } from '../lib/stacks/certificate-stack';
import { FoundationStack } from '../lib/stacks/foundation-stack';

const app = new App();
const account = process.env.CDK_DEFAULT_ACCOUNT;
const env = { account, region: konnex.region };

// Personal values come in as context so they never land in the public repo:
//   npx cdk deploy Konnex-Foundation -c alertEmail=you@example.com
const alertEmail: string | undefined = app.node.tryGetContext('alertEmail');
const hostedZoneId: string | undefined = app.node.tryGetContext('hostedZoneId');
const edgeCertificateContext: unknown = app.node.tryGetContext('edgeCertificate');
const edgeCertificate = edgeCertificateContext === true || edgeCertificateContext === 'true';
const version: string = app.node.tryGetContext('version') ?? 'local';
// Optional per-stage settings, also context so nothing personal is committed:
//   -c storefrontUrl=https://main.xxxx.amplifyapp.com -c orderEmailFrom=orders@konnex.co.uk
const storefrontUrl: string | undefined = app.node.tryGetContext('storefrontUrl');
const orderEmailFrom: string | undefined = app.node.tryGetContext('orderEmailFrom');
// Phase 4: -c salesforceEventBus=aws.partner/salesforce.com/<org id>/<relay id>
// (deploy.yml passes it per stage from SALESFORCE_EVENT_BUS_<STAGE>).
const salesforceEventBus: string | undefined = app.node.tryGetContext('salesforceEventBus');

const foundation = new FoundationStack(app, 'Konnex-Foundation', {
  env,
  description: 'Konnex: GitHub OIDC roles, budgets and the konnex.co.uk hosted zone',
  terminationProtection: true,
  alertEmail: alertEmail ?? 'alerts@example.com',
});
if (!alertEmail) {
  Annotations.of(foundation).addWarning(
    'No alertEmail context: budget alerts would go to alerts@example.com. Pass -c alertEmail=... when deploying this stack.',
  );
}

if (hostedZoneId) {
  new CertificateStack(app, 'Konnex-Certificate', {
    env,
    description: 'Konnex: konnex.co.uk certificate for regional services (API Gateway)',
    hostedZoneId,
  });
  // CloudFront only takes certificates from us-east-1, and some accounts
  // (Phil's included) have us-east-1 blocked by an organisation policy.
  // Nothing uses this certificate yet (Amplify issues its own for the
  // storefront), so it is opt-in: -c edgeCertificate=true, or set it in cdk.json.
  if (edgeCertificate) {
    new CertificateStack(app, 'Konnex-EdgeCertificate', {
      env: { account, region: konnex.edgeRegion },
      description: 'Konnex: konnex.co.uk certificate for CloudFront',
      hostedZoneId,
    });
  }
}

for (const stage of konnex.stages) {
  const stack = new AppStack(app, `Konnex-${stage}-App`, {
    env,
    description: `Konnex ${stage} application stack`,
    stage,
    version,
    storefrontUrl,
    orderEmailFrom,
    alertEmail,
    salesforceEventBus,
  });
  applyProjectTags(stack, stage);
}

applyProjectTags(app);
Aspects.of(app).add(new LogRetentionGuardrail());
Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
