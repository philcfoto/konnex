# Phase 0 setup: the steps only Phil can do

Everything else in phase 0 is in this repo already. These steps need your
accounts, so they are yours. Do them in order; each takes 5 to 15 minutes,
except waiting for DNS. All commands run in **AWS CloudShell**, so you install
nothing on your own computer and never create an AWS access key.

| # | Step | Where |
| --- | --- | --- |
| 1 | Create the AWS account and secure it | aws.amazon.com |
| 2 | Earn the extra $100 of credits (optional, recommended) | AWS console |
| 3 | Create the GitHub repo | github.com |
| 4 | Bootstrap CDK and deploy the foundation stack | CloudShell |
| 5 | Point konnex.co.uk at Route 53 | Your registrar |
| 6 | Connect GitHub Actions to AWS | github.com |
| 7 | Turn on the certificates and run the phase 0 gate | Repo + Actions |
| 8 | Switch on cost tracking by tag | AWS Billing |

---

## 1. Create the AWS account and secure it

The 6-month Free plan clock starts when the account is created, so do this
only when you are ready to build.

1. Go to <https://aws.amazon.com/free> and choose **Create a free account**.
   Use an email address you keep for this project only.
2. When asked to choose a plan, pick **Free plan**. It cannot bill beyond your
   credits; you can upgrade later.
3. Sign in as the root user. Top right, open your account name, then
   **Security credentials** and **Assign MFA device**. Use an authenticator app.
4. Still as root, open **IAM** and create a user for daily work:
   - **Users > Create user**, name `phil-admin`, tick **Provide user access to
     the AWS Management Console**.
   - **Attach policies directly**: `AdministratorAccess`.
   - Sign in as `phil-admin`, then add an MFA device to it the same way.
5. From now on sign in as `phil-admin`, not root. Set the console region
   (top right) to **Europe (London) eu-west-2**.

> Why not IAM Identity Center? Its standard setup enables AWS Organizations,
> and joining Organizations stops you earning the onboarding credits in step 2.
> It is noted in ADR 0001 as the production approach.

## 2. Earn the extra $100 of credits (optional)

AWS pays $20 per onboarding activity, up to $100, from **Explore AWS** on the
console home page. Five that are quick and cost nothing on the Free plan:

- Set up a cost budget with AWS Budgets
- Create a table with Amazon DynamoDB
- Create a web app with AWS Lambda
- Use a foundation model in the Amazon Bedrock playground
- Create a database with Amazon RDS (pick the free-tier template)

Delete the resources each one creates when you're done (especially the RDS
database), because CDK will create Konnex's real ones. Do these **before**
anything that turns on AWS Organizations.

## 3. Create the GitHub repo

1. <https://github.com/new>: owner `philcfoto`, name `konnex`, **Public**.
   Leave **Add a README**, **.gitignore** and **license** unticked: the repo
   must start empty.
2. **Settings > Advanced Security** (or **Code security**): make sure
   **Secret Protection / secret scanning** and **Push protection** are both on.
3. Tell Claude in the project thread. Claude pushes this scaffold to it.

## 4. Bootstrap CDK and deploy the foundation stack

Open CloudShell: the `>_` icon at the top of the AWS console, with the region
set to eu-west-2.

```bash
# Node 22 or later is needed. Check, and install it if the version is lower:
node --version
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc && nvm install 22

# CloudShell's home folder is only 1 GB, which the full install overflows.
# Work in /tmp (bigger, but wiped when CloudShell closes; just clone again)
# and install only the workspaces CDK needs.
cd /tmp && git clone https://github.com/philcfoto/konnex.git
cd /tmp/konnex && npm ci --cache /tmp/npm-cache -w infra -w services/api -w packages/commerce
cd infra

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
# One-off: creates the CDK deployment roles and asset buckets.
npx cdk bootstrap aws://$ACCOUNT/eu-west-2
# Only if you will use the CloudFront certificate (-c edgeCertificate=true).
# Some accounts block us-east-1 with an organisation policy; skip it there.
npx cdk bootstrap aws://$ACCOUNT/us-east-1

# Creates the GitHub OIDC roles, the budget alerts and the hosted zone.
# Use the email address you want budget alerts sent to.
npx cdk deploy Konnex-Foundation -c alertEmail=YOUR_EMAIL
```

Type `y` when CDK shows the IAM changes. At the end it prints **Outputs**.
Copy two of them somewhere:

- `Konnex-Foundation.NameServers`: four names like `ns-123.awsdns-45.com`
- `Konnex-Foundation.HostedZoneId`: like `Z0123456789ABCDEFGHIJ`

Your email address is passed in at deploy time and never stored in the repo.
Re-run the same `cdk deploy` line whenever this stack changes; CI never
touches it (ADR 0003).

## 5. Point konnex.co.uk at Route 53

1. Sign in at your registrar and find the **nameservers** (sometimes "DNS
   servers" or "custom nameservers") setting for konnex.co.uk.
2. If the registrar currently hosts any records you need (for example email
   MX records), tell Claude first so they can be recreated in Route 53.
3. If **DNSSEC** is on at the registrar, turn it off first.
4. Replace the existing nameservers with the four from step 4, without the
   trailing dot. Save.
5. Check it worked from Terminal on your own computer (CloudShell has no
   `dig`). Changes for .co.uk usually show within an hour, but allow up to 48:

   ```bash
   dig NS konnex.co.uk +short
   ```

   When this prints the four `awsdns` names, DNS is delegated.

## 6. Connect GitHub Actions to AWS

In the repo: **Settings > Secrets and variables > Actions > Variables tab >
New repository variable**.

- Name: `AWS_ACCOUNT_ID`
- Value: your 12-digit account number (top right of the AWS console)

This is a variable, not a secret: an account ID is not a credential, and the
roles only trust this repo's `main` branch and its own pull requests. Until
this variable exists, the deploy workflows skip themselves instead of failing.

## 7. Turn on the certificates and run the phase 0 gate

1. Send Claude the **HostedZoneId** from step 4. Claude adds it to
   `infra/cdk.json` in a pull request (it is not sensitive). When you merge
   it, the Deploy workflow creates the konnex.co.uk certificate (eu-west-2)
   and the dev and demo stacks. The us-east-1 CloudFront certificate is
   opt-in with context `edgeCertificate=true`, because nothing uses it yet:
   Amplify issues its own certificate for the storefront.
2. In the repo, **Actions > Phase 0 gate (deploy, verify, destroy) > Run
   workflow**. Green means the gate is passed: a stack deployed from CI,
   reported the right version and was destroyed cleanly.

## 8. Switch on cost tracking by tag

The `project` tag appears in Billing up to 24 hours after the first tagged
resource exists.

1. **Billing and Cost Management > Cost allocation tags**, select `project`,
   **Activate**.
2. **Cost Explorer > Reports > Create report**, filter **Tag: project =
   konnex**, save it as "Konnex".

Phase 0 is then done: account, guardrails, DNS, certificates, keyless CI and a
proven teardown.
