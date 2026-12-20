import { Duration, RemovalPolicy, Stack, Validations } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';
import { Stage } from '../config';

export interface AuthProps {
  readonly stage: Stage;
  /** Where the storefront runs, for the sign-in callback. */
  readonly storefrontUrl: string;
}

/**
 * Cognito for shopper sign-in (Lite feature plan: no charge at demo scale).
 * The storefront uses the hosted sign-in page with the authorisation-code
 * flow and PKCE; API Gateway checks the ID token. PostgreSQL keeps the
 * customer record and links it by customer.cognito_sub (ADR 0006).
 */
export class Auth extends Construct {
  readonly userPool: cognito.UserPool;
  readonly client: cognito.UserPoolClient;
  readonly domain: cognito.UserPoolDomain;

  constructor(scope: Construct, id: string, props: AuthProps) {
    super(scope, id);
    this.userPool = new cognito.UserPool(this, 'Shoppers', {
      featurePlan: cognito.FeaturePlan.LITE,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true }, givenName: { required: false, mutable: true } },
      passwordPolicy: { minLength: 12, requireDigits: true, requireLowercase: true, requireUppercase: false, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: props.stage === 'dev' ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
    });
    Validations.of(this.userPool).acknowledge({
      id: 'AwsSolutions-COG2',
      reason: 'MFA is optional for a demo shop; it is listed as a production setting.',
    });
    Validations.of(this.userPool).acknowledge({
      id: 'AwsSolutions-COG8',
      reason: 'The Plus feature plan is charged per monthly active user; the demo stays on Lite and names Plus as the production setting.',
    });
    Validations.of(this.userPool).acknowledge({
      id: 'AwsSolutions-COG3',
      reason: 'Threat protection needs the Plus feature plan, which is charged per user; the demo stays on Lite.',
    });
    Validations.of(this.userPool).acknowledge({
      id: 'AwsSolutions-COG1',
      reason: 'Password policy is 12+ characters with lower case and digits; upper case and symbols are not forced (NCSC guidance favours length).',
    });

    new cognito.CfnUserPoolGroup(this, 'Admins', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'admin',
      description: 'Konnex ops console (phase 4)',
    });

    const callbacks = [...new Set([`${props.storefrontUrl}/auth/callback`, 'http://localhost:3000/auth/callback'])];
    const logouts = [...new Set([`${props.storefrontUrl}/`, 'http://localhost:3000/'])];
    this.client = this.userPool.addClient('Storefront', {
      generateSecret: false,
      authFlows: { userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: callbacks,
        logoutUrls: logouts,
      },
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(7),
    });

    this.domain = this.userPool.addDomain('Hosted', {
      cognitoDomain: { domainPrefix: `konnex-${props.stage}-${Stack.of(this).account}` },
    });
  }

  get issuer(): string {
    return `https://cognito-idp.${Stack.of(this).region}.amazonaws.com/${this.userPool.userPoolId}`;
  }
}
