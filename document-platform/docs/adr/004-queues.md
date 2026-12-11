# ADR 004 Product queues and tenant fairness

**Decision.** Describe queues as `<product>:<job>`. Use the product as the
BullMQ Redis prefix and the job as the BullMQ queue name for new queues.
Keep existing queues during a compatibility transition and configure worker
subscriptions by product and job.

**Consequences.** Each product configures concurrency and timeouts. Atomic
tenant slot acquisition bounds occupancy. Entitlements provide priority and
wait ceilings protect a quiet tenant during a burst.
