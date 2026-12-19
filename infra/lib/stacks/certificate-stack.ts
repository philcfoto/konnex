import { CfnOutput, Stack, StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import { Construct } from 'constructs';
import { konnex } from '../config';

export interface CertificateStackProps extends StackProps {
  readonly hostedZoneId: string;
}

/**
 * A DNS-validated wildcard certificate for konnex.co.uk in one region.
 * Deployed in eu-west-2 (API Gateway custom domain) and us-east-1 (CloudFront).
 * Only added to the app once hostedZoneId is set, because DNS validation
 * waits until the registrar's nameservers point at Route 53.
 */
export class CertificateStack extends Stack {
  public readonly certificate: acm.ICertificate;

  constructor(scope: Construct, id: string, props: CertificateStackProps) {
    super(scope, id, props);

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: konnex.domainName,
    });

    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: konnex.domainName,
      subjectAlternativeNames: [`*.${konnex.domainName}`],
      validation: acm.CertificateValidation.fromDns(zone),
    });

    new CfnOutput(this, 'CertificateArn', { value: this.certificate.certificateArn });
  }
}
