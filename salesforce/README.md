# Salesforce metadata

Deployed once to the Konnex Salesforce Developer Edition org
([docs/phase-4-setup.md](../docs/phase-4-setup.md), step 1):

```bash
sf project deploy start --source-dir salesforce/force-app --target-org konnex
```

| Metadata | Purpose |
| --- | --- |
| Contact fields `Konnex_*__c` | `Konnex_Customer_Id__c` is the External ID: the Konnex `customer_ref`, the key for every upsert. The rest are summary fields synced from PostgreSQL (lifetime value, order count, last order, RFM segment, preferred category, source) and SMS consent |
| Permission set `Konnex_Integration` | Assigned to the integration user that the External Client App runs as (client credentials flow): Contact read/write, Case read, API access |
| Channel `Konnex_Relay__chn` with `ContactChangeEvent` and `CaseChangeEvent` | The Change Data Capture events that Event Relay forwards to Amazon EventBridge |

The named credential and the event relay hold your AWS account id, so they
are created in Setup rather than committed (the repo is public).
