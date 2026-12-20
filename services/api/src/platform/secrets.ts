import { GetParametersByPathCommand, SSMClient } from "@aws-sdk/client-ssm";

// Third-party keys live in SSM Parameter Store as SecureStrings under
// SECRETS_PATH (e.g. /konnex/dev/), named after the environment variable
// they become: /konnex/dev/STRIPE_SECRET_KEY -> process.env.STRIPE_SECRET_KEY.
// Read once per cold start, only by the functions outside the VPC (the data
// functions never hold a third-party key). Locally the same names come from
// the environment, so a missing key means "run the labelled stub".
let loaded: Promise<void> | undefined;

export function loadSecrets(): Promise<void> {
  const path = process.env.SECRETS_PATH;
  if (!path) return Promise.resolve();
  loaded ??= (async () => {
    const ssm = new SSMClient({});
    let token: string | undefined;
    do {
      const page = await ssm.send(
        new GetParametersByPathCommand({ Path: path, Recursive: false, WithDecryption: true, NextToken: token }),
      );
      for (const p of page.Parameters ?? []) {
        const name = p.Name?.slice(path.length);
        if (name && /^[A-Z][A-Z0-9_]*$/.test(name) && p.Value && p.Value !== "-" && !process.env[name]) {
          process.env[name] = p.Value;
        }
      }
      token = page.NextToken;
    } while (token);
  })().catch((e) => {
    loaded = undefined; // retry on the next request rather than caching a failure
    throw e;
  });
  return loaded;
}
