const SENSITIVE_PARAMETER = /token|key|secret|sig|password|passwd|pwd|auth|session|sid$|code|credential|jwt|bearer|cookie|^x-amz-|^x-goog-|otp|nonce|^policy$|^state$|e-?mail|phone|^tel$/i;

/**
 * A URL that is safe to log: no userinfo, no fragment, and the values of
 * credential-like query parameters replaced. Invalid input is not echoed.
 */
export function redactUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '[invalid-url]';
  }
  url.username = '';
  url.password = '';
  url.hash = '';
  const redacted = new URLSearchParams();
  for (const [name, parameter] of url.searchParams) redacted.append(name, SENSITIVE_PARAMETER.test(name) ? 'REDACTED' : parameter);
  url.search = redacted.toString();
  return url.href;
}
