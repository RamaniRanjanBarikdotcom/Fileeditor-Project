# ADR 005 Isolated scraper infrastructure

**Decision.** Run crawling and browser rendering in isolated workers. Reuse
the outbound validation, DNS pinning and response limits in the URL-security
package. Keep database, queue and storage credentials outside the Chromium
network. Apply robots, rate, bandwidth and page limits before dispatch.

**Consequences.** The web API manages requests and results. Challenge detection
stops a crawl. Policy exceptions and marketplace access require owner review.
