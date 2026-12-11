# Legacy Blog Studio import

Postgres is the platform database. The API workspace declares MongoDB as a
development dependency for the one-time import of legacy Blog Studio documents
and schedules. The running API and worker use Postgres.

Run the importer from `document-platform/` against an authorized legacy source
and a prepared destination organization. Set the source and destination
connection strings through the process environment. Imported items are assigned to a destination organization owner. Previously active schedules import paused for review. The command is
`ORG_ID=<destination-org-id> node scripts/migrate-mongo-to-postgres.mjs`.
