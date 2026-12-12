# Platform billing in the sandbox

Platform billing registers its checkout and webhook routes when
`FEATURE_PLATFORM_ENTITLEMENTS=true`, `FEATURE_SUBSCRIPTIONS=true`, and Redis
is enabled. New adapters require sandbox provider keys. The plans table holds
the published prices in minor units and their provider price references.
India selects Razorpay unless `BILLING_PROVIDER` sets a different provider.
Only visible plans with a positive regional amount and a corresponding price
reference offer checkout.

Set the sandbox credentials through the local secret store. Link only prices
created in the sandbox workspace. An operator can inspect the configured views
after local migrations and startup.

```sh
curl -fsS 'http://127.0.0.1:4201/api/v1/billing/plans?region=US'
curl -fsS 'http://127.0.0.1:4201/api/v1/billing/plans?region=IN'
stripe listen --events customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.payment_failed,invoice.paid --forward-to http://127.0.0.1:4201/api/v1/webhooks/platform/stripe
```

Use the Stripe CLI's sandbox webhook signing secret for this run. Send
Razorpay sandbox events to `/api/v1/webhooks/platform/razorpay` with the
configured sandbox signing secret and the provider event header. Razorpay
requires an approved endpoint reachable by its sandbox.

Stripe opens the billing portal for the current workspace's subscription.
Razorpay opens the subscription's hosted link. Verify payment-method changes,
invoice access and cancellation through that link in the intended Razorpay
sandbox account before publishing the feature. Platform checkout confirms
the subscription through the signed webhook event.

Provider references
[Stripe portal sessions](https://docs.stripe.com/api/customer_portal/sessions/create),
[Stripe webhooks](https://docs.stripe.com/webhooks), and
[Razorpay subscriptions](https://razorpay.com/subscriptions/).
