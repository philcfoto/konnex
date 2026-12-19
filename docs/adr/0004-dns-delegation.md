# 0004: Keep the registrar, delegate konnex.co.uk to Route 53

**Context.** konnex.co.uk is registered elsewhere. Transferring a .co.uk
domain is possible but adds cost and delay for no demo value.

**Decision.** CDK creates a Route 53 public hosted zone, retained on destroy
so its nameservers never change. The registrar's nameservers point at it.
A CAA record allows only Amazon to issue certificates. ACM certificates
(apex + wildcard) are DNS-validated in eu-west-2 and us-east-1.

**Consequences.** CDK owns every DNS record and certificate from then on. The
hosted zone costs about $0.50 a month, one of the few fixed costs.
