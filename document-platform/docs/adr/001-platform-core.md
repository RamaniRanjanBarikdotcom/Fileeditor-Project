# ADR 001 Hub-and-spoke platform core

**Decision.** Keep identity, organization membership, billing, entitlements,
metering, credits, notifications, flags and audit in the core. Products depend
on the SDK and share IDs through its contracts. Keep product flag defaults off
for new routes and background consumers.

**Consequences.** A new product supplies a manifest, an API module and any
worker registrations it needs. Legacy call sites move behind the SDK while
existing public routes and persisted data remain available.
