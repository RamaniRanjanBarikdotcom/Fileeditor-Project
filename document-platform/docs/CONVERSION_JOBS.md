# Conversion jobs

Postgres `conversion_jobs.status` is authoritative. BullMQ transports the job ID
and manages delivery and retries. The API creates the job, quota reservation and
outbox event in one transaction. A worker claims a delivery only if the job is
still queued and the observed attempt count matches.

Completion commits the output record, status, quota settlement and usage in
one database transaction. Attempt-specific object keys allow cleanup without
deleting a newer attempt's output. User cancellation and timeout recovery use
conditional updates, so a terminated job cannot later commit as completed.

The worker sweeps every 30 seconds. It re-enqueues missing BullMQ jobs after
`CONVERSION_QUEUE_RECOVERY_MS` (default 120 seconds) and fails attempts that
exceed the configured conversion deadline plus a 30-second recovery grace
period. The API expires jobs that wait past their expiry before getting a
worker. Both terminal paths release a reserved quota.
