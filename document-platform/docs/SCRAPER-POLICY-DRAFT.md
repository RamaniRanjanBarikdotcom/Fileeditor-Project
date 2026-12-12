# Scraper acceptable-use policy draft

**NEEDS HUMAN** Product and legal owners must approve and publish the policy
before enabling this product for customers. The proposed policy version is
`public-crawl-v1`.

Workspaces may use Scraper to collect public pages they own or have permission
to collect. Operators should review each site's terms and applicable privacy,
copyright and data protection obligations. Access-controlled pages, CAPTCHA,
anti-bot challenges, and private destinations are out of scope. Stop a crawl if
the site's owner requests it. Only a workspace owner or admin may accept the
policy for the organization.

The product collects same-origin HTML page URLs, titles and status codes. It
respects robots.txt for its named user agent, spaces requests per hostname and
caps each job at 50 page requests. Download links expire within five minutes,
and exports are available for 24 hours. Avoid URLs that contain credentials,
personal identifiers or access tokens.

## Deployment validation

Use synthetic fixtures for local verification. For an approved deployment,
attach the crawler to a controlled infrastructure network that reaches its
Postgres, Redis and object storage through private or explicitly allowed
routes. Give public egress only to the separate filtering service. It uses the
existing DNS-pinned outbound HTTP transport and runs without database or
object-storage credentials.

Set the release SHA and runtime file paths, configure the dedicated egress
token privately and validate the deployment topology.

```sh
PLATFORM_IMAGE_SHA="$(git rev-parse HEAD)" docker compose -f docker-compose.scraper.yml --profile scraper config --quiet
```

Configure a 24-hour object lifecycle for the `scraper/` prefix of the
dedicated SCRAPER_EXPORT_BUCKET. Confirm the operator-managed R2 bucket
lifecycle before activating the product. Set FEATURE_SCRAPER,
FEATURE_PLATFORM_ENTITLEMENTS and FEATURE_COST_GUARDS to true, set
SCRAPER_ORG_MONTHLY_BANDWIDTH_BYTES, and configure scraper access and
monthly page allowances in the workspace's plan. Once the policy is approved
and published, set SCRAPER_APPROVED_POLICY_VERSION to `public-crawl-v1`.
