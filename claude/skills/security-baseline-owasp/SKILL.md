---
name: security-baseline-owasp
description: What the security baseline checks, the signed-off scope file it requires, and how findings map to OWASP Top 10 and ASVS. Use when preparing, running or explaining the security scope.
---

# Security baseline (OWASP)

## Scope file (required)

`apps/<app>/security-scope.yaml`, signed off by a person who owns the system:

```yaml
owner: QE team
approver: human:<name>
approvedAt: 2026-12-02
hosts: [staging.shop.example]
window: { from: 2026-12-01T00:00:00Z, to: 2027-03-31T23:59:59Z }
techniques: [passive]        # add active only for non-production, with written sign-off
```

Without it, for a host not in it, or outside the window, the scope refuses to run. Active checks are refused in production-class environments.

## Checks

- Passive: CSP, nosniff, framing, Referrer-Policy, HSTS on HTTPS, version disclosure headers; cookie HttpOnly, Secure, SameSite; CORS with a foreign origin; mixed content; stack traces on error pages; TLS.
- Authorization: routes the discovered permission matrix denies to a role must stay closed to it. Object-level access is covered by the API scope's cross-user cases.
- Sessions: the session cookie is renewed at sign-in (fixation), and replayed cookies fail after logout.
- ZAP (opt-in): `scopes.security.zap: { enabled: true, image: "ghcr.io/zaproxy/zaproxy:<pinned tag>" }` runs the ZAP baseline in Docker within the same scope file; alerts become findings with ZAP plugin, CWE and WASC IDs.
- Active (opt-in): a benign marker in query strings must not be reflected unencoded; database error signatures must not appear.

Every finding carries an OWASP Top 10 (2021) category and an ASVS requirement, with request and response evidence (credentials removed). `scopes.security.failOn` sets the severity that fails the scope. This is a baseline, not a penetration test.
