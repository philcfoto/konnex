/**
 * Settings shared by every Konnex stack. Nothing here is secret: the repo is
 * public, so personal values (alert email, hosted zone ID) arrive as CDK
 * context at deploy time instead of being committed.
 */
export const konnex = {
  project: 'konnex',
  /** UK data-residency story for a UK brand (ADR 0001). */
  region: 'eu-west-2',
  /** CloudFront only accepts ACM certificates from us-east-1. */
  edgeRegion: 'us-east-1',
  domainName: 'konnex.co.uk',
  github: {
    owner: 'philcfoto',
    repo: 'konnex',
    /**
     * Immutable GitHub IDs. Repos created after 15 July 2026 get OIDC subjects
     * like repo:owner@<ownerId>/repo@<repoId>:..., so the roles trust both forms.
     */
    ownerId: 235701730,
    repoId: 1503816269,
    defaultBranch: 'main',
  },
  /** Two stages from the same code; dev is torn down nightly. */
  stages: ['dev', 'demo'] as const,
  /** Forecast-spend alert thresholds in USD (blueprint guardrails). */
  budgetAlertsUsd: [5, 20, 50],
  logRetentionDays: 7,
  /** API Gateway throttling for the whole API: protects the micro database. */
  apiThrottle: { rateLimit: 20, burstLimit: 40 },
  /** The database login the API functions use (IAM authentication, no password). */
  /** The database owner RDS creates; only the migration function uses it. No function may log in under this name. */
  masterDbUser: 'konnex_admin',
  apiDbUser: 'konnex_api',
  /** The admin console's database login (IAM authentication, no password; 0013_admin.sql). */
  adminDbUser: 'konnex_console',
  /** Read-only login for people: DataGrip, VS Code, psql (migration 0013, IAM authentication). */
  readerDbUser: 'konnex_reader',
  /** Default CDK bootstrap qualifier; the GitHub roles may only assume these roles. */
  cdkQualifier: 'hnb659fds',
} as const;

export type Stage = (typeof konnex.stages)[number];
