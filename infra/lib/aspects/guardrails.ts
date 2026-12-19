import { Annotations, IAspect, Stack, Tags } from 'aws-cdk-lib';
import { CfnLogGroup } from 'aws-cdk-lib/aws-logs';
import { IConstruct } from 'constructs';
import { konnex } from '../config';

/**
 * Cost guardrail: every CloudWatch log group must keep logs for at most
 * konnex.logRetentionDays. A log group without retention keeps data forever
 * and quietly accrues storage cost, so synth fails instead.
 */
export class LogRetentionGuardrail implements IAspect {
  visit(node: IConstruct): void {
    if (!(node instanceof CfnLogGroup)) return;
    const days = node.retentionInDays;
    if (days === undefined || days > konnex.logRetentionDays) {
      Annotations.of(node).addError(
        `Log group retention must be set and be ${konnex.logRetentionDays} days or less (found ${days ?? 'none'}).`,
      );
    }
  }
}

/** Cost allocation tags on every taggable resource. */
export function applyProjectTags(scope: IConstruct, stage?: string): void {
  Tags.of(scope).add('project', konnex.project);
  Tags.of(scope).add('managed-by', 'cdk');
  Tags.of(scope).add('repo', `${konnex.github.owner}/${konnex.github.repo}`);
  if (stage) Tags.of(scope).add('stage', stage);
}

/** Convenience for stacks: the account ID token, for building ARNs. */
export const accountOf = (scope: IConstruct): string => Stack.of(scope).account;
