# 0011: People reach PostgreSQL through an Instance Connect Endpoint and a stop-when-idle bastion

**Context.** The database lives in isolated subnets with no NAT and no
internet gateway (ADR 0005). People still need to look at the data with
DataGrip, IntelliJ, VS Code or psql. The usual options cost more than the
rest of the demo: Session Manager port forwarding needs three interface
endpoints (about $22 a month) or an internet gateway plus a public IP; a
public database is not an option; the RDS query editor and Data API work
only with Aurora.

**Decision.** A free EC2 Instance Connect Endpoint in one isolated subnet
lets an IAM-authorised user open SSH (it only forwards ports 22 and 3389) to
a t4g.micro Amazon Linux 2023 bastion (nano is not Free Tier eligible) with no public IP. SSH forwards a local
port to RDS on 5432. Keys are pushed for 60 seconds per session with
SendSSHPublicKey, so the bastion holds no standing key. The bastion stops
itself after 30 idle minutes and `scripts/db-connect.sh` starts it again. The
database login is `konnex_reader` (migration 0013): SELECT only, read-only
transactions, a 60-second statement timeout, and IAM authentication, so its
password is a 15-minute token. The managed policy `konnex-<stage>-db-reader`
grants exactly this to a non-admin user.

**Consequences.** Roughly £0.01 per hour of use plus about 60p a month for
the 8 GB disk; nothing opens to the internet and every session is in
CloudTrail. The bastion cannot be patched with dnf (no internet), so it is
replaced whenever a new AMI is published and the stack deploys. Tokens
expire, so the script refreshes `~/.pgpass` every 10 minutes; tools that
cannot read `.pgpass` get a fresh token pasted in. Writes stay with the
migrations and the API; an admin UI (separate work) is the place for edits.
Production would add IAM Identity Center and session logging.
