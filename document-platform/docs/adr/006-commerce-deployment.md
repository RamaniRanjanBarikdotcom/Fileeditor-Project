# ADR 006 Commerce Seller Tools database and split triggers

**Decision.** Commerce Seller Tools use their own schema and role on the
platform Postgres instance. Connector jobs reference organizations and store
connections by ID. Raw provider payloads use object storage with retention.

**Split triggers.** Measure sustained database CPU or I/O attributable to
commerce, persistent queue delays and backup or residency obligations. Review
a separate instance when independent scaling, recovery objectives or tenant
isolation requirements justify the operational cost.
