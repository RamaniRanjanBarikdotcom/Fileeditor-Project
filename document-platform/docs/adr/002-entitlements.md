# ADR 002 Entitlements over plan names

**Decision.** Route access and limits through named capabilities such as
`docs.conversions.monthly`. Merge active grants, bundles and overrides with
explicit per-key semantics. Record organization-scoped usage and credits
with idempotency keys.

**Consequences.** Pricing and plan display can change independently of product
authorization. Billing events and override changes invalidate cached grants.
