# Commerce Seller Tools data policy draft

**NEEDS HUMAN** Approve this policy and check each marketplace's current data
protection and developer requirements before enabling a connector. Review the
applicable marketplace account permissions, token scopes, retention schedule,
permitted processing locations, and customer data deletion procedures. Use
synthetic accounts until this review is complete.

The product stores seller-owned listing identifiers and titles, per-location
stock counts, prices, order identifiers, line quantities, fees, and totals.
The ingestion layer allowlists fields before storing connector records in
Postgres or private R2. Buyer names, full addresses, telephone numbers, email
addresses, payment details and freeform order notes are excluded. New
features requiring buyer data need an explicit privacy review, a minimum
retention period, encryption and audited access.

Marketplace access and refresh tokens live in a separate private R2 bucket.
A random 32-byte data key encrypts each credential payload with AES-256-GCM.
The dedicated COMMERCE_ENCRYPTION_KEY wraps that data key. The organization,
connection and object reference are authenticated with the ciphertext. A
database connection row contains only its credential object reference.
Application logs and job payloads exclude tokens.

Generate a dedicated key in the authorized secret store workflow. Use a
different key from licensing, Blog Studio, JWT signing and object storage.

```sh
openssl rand -base64 32
```

Store the generated value privately as COMMERCE_ENCRYPTION_KEY. Configure
COMMERCE_CREDENTIALS_BUCKET separately from COMMERCE_RAW_BUCKET. Use bucket
policies scoped to the approved service identities. Before rotation, retain
the old key in the approved secret store until existing credential references
have been rewrapped or the connections have been reauthorized. Object
retention remains subject to the approved marketplace and organization policy.
