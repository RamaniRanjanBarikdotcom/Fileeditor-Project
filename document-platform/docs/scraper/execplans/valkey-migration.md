# Execplan: move the queue and cache store from Redis to Valkey

Status: **PLANNED, not started.** Decision record: [SD-014](../DECISIONS.md).
Owner approval is needed before step 1. This plan is not part of Phase 00
and is not tied to a scraper phase. Settle it before Phase 11 (production
deployment).

## Why

`redis:7-alpine` resolves to Redis 7.4.12, which is dual-licensed under
RSALv2 and SSPLv1. That is source-available, not OSI open source. Running it
as this application's internal store is allowed. The licenses restrict
offering Redis itself as a service. Valkey is the BSD-3-Clause fork of Redis
7.2.4. BullMQ and ioredis both support it. Moving to Valkey removes the
licence question without changing the application's design.

## What uses Redis today

This inventory was taken from `feat/platform-core` on 2026-12-16. Refresh
it before starting:

```
grep -rn --include='*.ts' --exclude-dir=node_modules --exclude-dir=dist -E "redis\.call|\.eval\(|'NX'|\.multi\(|from 'ioredis'" apps packages
```

| Area | Where | Redis features |
|---|---|---|
| BullMQ queues (all products, including `scraper:*`) | `packages/shared-types/src/product-queues.ts`, `apps/worker/src/index.ts`, `apps/api` (`@nestjs/bullmq`) | BullMQ's own Lua scripts, streams, blocking commands, delayed sets |
| Job recovery | `apps/worker/src/job-recovery.ts` | BullMQ job state, `removeOnComplete` / `removeOnFail` retention |
| Device and IP rate limits | `apps/api/src/common/redis.service.ts` (`EVAL`, `MULTI`) | Lua `GET`/`INCR`/`TTL`/`EXPIRE`, guarded `DECR` |
| Cost budget (org and global) | `packages/shared-types/src/cost-budget.ts` | Lua `INCRBY`, `EXPIREAT`, `SET … EXAT` |
| Queue fairness leases | `packages/shared-types/src/queue-fairness.ts` | Lua `TIME`, sorted sets, `PEXPIRE`/`PTTL` |
| Marketplace token bucket | `apps/worker/src/commerce/marketplace.ts` | Lua `TIME`, hashes, `PEXPIRE` |
| Commerce sync lock | `apps/worker/src/commerce/worker.ts` | `SET NX PX` plus a compare-and-delete Lua unlock |
| Scraper per-host delay | `apps/worker/src/scraper/crawl.ts` | `SET NX PX` |
| Observability counters | `packages/logging/src/observability.ts` | `MULTI` / `HINCRBY` |
| Conversion events, metrics, storefront worker | `apps/api/src/products/docs/events/…`, `apps/api/src/core/health/platform-metrics.ts`, `apps/worker/src/storefront-worker.ts` | ioredis clients |

**Credits do not live in Redis.** Credit balances, reservations and refunds
are Postgres transactions in `PlatformDataService`. The Redis pieces that
must stay atomic are the cost budget, rate limits, fairness leases and locks
above. Every one of them is a single-key or same-slot multi-key Lua script,
or a `SET NX`.

All of these commands and Lua APIs exist in Redis 7.2, and therefore in
Valkey. That is the compatibility hypothesis this plan tests. It is not yet
verified.

## Constraints

- Tenant isolation must not change. Keys keep their current `org_id`-scoped
  names. No key renames are part of this plan.
- `maxmemory-policy noeviction` and `appendonly yes` stay. BullMQ requires
  `noeviction`.
- No change to the application code unless a test proves it necessary.
  Expect a config-only change: image and env.
- Pin the image by tag and immutable digest, like the MinIO image
  ([SD-016](../DECISIONS.md)).
- Do not change the developer's running `docconv-redis` container or its
  volume without their go-ahead.

## Steps

1. **Pick and pin the image.** Use `valkey/valkey:<8.x>-alpine` (BSD-3-Clause)
   and record the tag and multi-arch digest from
   `docker buildx imagetools inspect`. Confirm the BullMQ release in
   `pnpm-lock.yaml` lists that Valkey line as supported.
2. **Wire the existing Redis tests first.** `apps/worker/test/cost-budget.redis.cjs`,
   `queue-fairness.redis.cjs` and `commerce-rate.redis.cjs` exist but no
   script or CI job runs them today. Add a `test:redis` script and a CI job
   that runs them against the *current* pinned Redis 7.4.12 digest. This
   gives a baseline before anything changes.
3. **Compatibility run.** Run the same job against Valkey, along with:
   - BullMQ: add, process, delay, retry with backoff, stalled-job recovery
     after a killed worker, and `removeOn*` retention. Cover API producer to
     worker consumer for at least the `scraper:*` and docs queues.
   - Lua scripts: every script in the table, including concurrent callers.
     The cost budget must never overshoot under parallel `INCRBY`, and a
     fairness slot must never be double-granted.
   - Distributed locks: `SET NX PX` contention, expiry, and compare-and-delete
     unlock by the wrong owner, which must be a no-op.
   - Rate limiting: the device/IP limiter and the marketplace bucket give the
     same allow and deny sequence as on Redis.
   - Tenant isolation: two orgs' budgets, leases and limits stay separate.
   - The scraper fixture (`corepack pnpm test:scraper:db`) and the
     queue-disabled and memory e2e suites, with `PLATFORM_REDIS_TEST_URL`
     pointing at Valkey.
4. **Persistence.** Write queue state and AOF on Redis 7.4.12, stop it, and
   start Valkey on the same volume. Valkey reads Redis 7.2-format RDB/AOF,
   but 7.4 may write newer encodings, so this must be tested, not assumed.
   If Valkey cannot load the data, use the drain procedure in step 5 and do
   not convert files.
5. **Data migration procedure.** The default is drain, not convert:
   1. Stop producers by turning the product feature flags off.
   2. Let the workers drain active and waiting jobs. Record the counts per
      queue.
   3. Snapshot the Redis volume.
   4. Start Valkey on a fresh volume.
   5. Re-enable producers.

   Cost-budget and rate-limit keys are short-lived and rebuild themselves.
   Delayed and failed jobs that must survive are re-enqueued from Postgres
   job rows where the product keeps them. Scraper jobs do, in
   `scraper.jobs`.
6. **Rollback.** Keep the Redis volume snapshot and the previous compose and
   CI image references, and keep producers paused. Switch the image back,
   restore the snapshot volume and re-enable producers. Jobs created on
   Valkey after cut-over are re-enqueued from Postgres the same way.
   Rehearse the rollback once in a disposable environment before cut-over.
7. **Performance regression.** Use the same machine and the same pinned
   versions, Redis then Valkey. Measure:
   - BullMQ throughput: jobs per second for N=10,000 small jobs with 4
     workers.
   - p50 and p99 enqueue-to-start latency.
   - Lua script ops per second for the cost budget and fairness scripts.
   - Memory after the run.

   Accept if no metric regresses by more than 10%. Record the numbers in
   [TEST_MATRIX.md](../TEST_MATRIX.md).
8. **Switch.** Change `docker-compose.yml`, the CI scraper job's Redis
   service and any deployment manifests together, in one commit. Update
   SD-014 to APPROVED/DONE with the digests and results.

## Acceptance

Steps 2 to 7 pass on Valkey with the same test counts as the Redis
baseline, and nothing is skipped. The rollback has been rehearsed once.
The owner has approved the switch.
