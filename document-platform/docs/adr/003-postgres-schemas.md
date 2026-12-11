# ADR 003 One Postgres with schemas by owner

**Decision.** Use Prisma multi-schema for the shared generator. Existing models
map to `public` during the additive transition. The schemas `platform`, `docs`,
`blog`, `invoice`, `memory`, `scraper` and `commerce` own new tables.

**Consequences.** Product connections can use different roles and shared core
views. Table moves require a backup, rehearsal and owner-approved maintenance
window. APIs exchange identifiers and access product records through the owning
schema connection. [The relocation plan](../SCHEMA-MIGRATION-PLAN.md) records the
78 existing mappings and requires owner review.
