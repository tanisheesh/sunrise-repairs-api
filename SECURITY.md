# Security Policy

> [!IMPORTANT]
> **Never open a public GitHub issue, discussion, or pull request for a suspected security vulnerability.** Always report vulnerabilities privately through GitHub Security Advisories or email below.

---

## Supported Versions

Only the latest code on `main` receives security updates. This API is not currently deployed at a public URL, so the source code in this repository is the only supported surface.

| Branch / Release | Security Updates |
|---|---|
| Latest (`main`) | ✅ Supported |
| Older commits / tags | ❌ Not supported — upgrade to latest |

---

## Reporting a Vulnerability

Report suspected vulnerabilities through either private channel:

1. **GitHub Security Advisories (preferred):** [Security → Report a vulnerability](../../security/advisories/new)
2. **Email:** [hi@tanisheesh.in](mailto:hi@tanisheesh.in) with subject `Security: Sunrise Repairs API`

Include enough detail to reproduce and verify the issue quickly:

- Affected endpoint, file path, or URL
- Clear step-by-step reproduction instructions or minimal proof of concept
- Assessed impact (data exposed, booking invariant bypassed, crash, or execution achieved)
- Suggested remediation or patch, if you have one (optional)

---

## Response SLAs by Severity

| Severity | Examples | Initial Acknowledgement | Triage & Severity Confirmation | Target Remediation |
|---|---|---|---|---|
| **Critical** | RCE, secret exposure, double-booking enforced by the database bypassed, cross-customer data access | Within **24 hours** | Within **48 hours** | Expedited patch & redeploy |
| **High** | Stored XSS, SSRF, IDOR, broken webhook verification | Within **72 hours** | Within **5 days** | Priority patch release |
| **Medium** | Rate-limit bypass, information leak, input-validation bypass | Within **72 hours** | Within **7 days** | Scheduled fix release |
| **Low** | Hardening improvements, minor header/config gaps | Within **7 days** | Within **14 days** | Included in next routine update |

---

## Automated Security Controls

This repository runs continuous automated checks to reduce attack surface before code ships:

| Layer | Control |
|---|---|
| **Static Analysis (SAST)** | GitHub CodeQL scans on pull requests, pushes to `main`, and weekly schedule |
| **Secret Prevention** | Gitleaks workflow + GitHub Secret Scanning & Push Protection |
| **Supply Chain** | Dependency Review PR gate (blocking high/critical CVEs & incompatible licenses) + Renovate config; the project has **zero runtime dependencies** |
| **Runtime Hardening** | Hand-written validation at the HTTP boundary (types, formats, field-level 400 errors), parameterized SQL only, a 64 KB request body cap, JSON-only `POST /bookings`, database-enforced single active booking per slot, and generic `500 INTERNAL` responses that never leak stack traces |

---

## Known Hardening Gaps

These are deliberate scope cuts for the demo, documented in the README's "What is missing" list — not surprises to discover in a report:

- **No authentication or ownership check on cancels.** Anyone who knows a booking id can cancel it.
- **No rate limiting** or abuse protection.
- **No TLS, CORS, or HTTP security headers in the Node process.** It binds `127.0.0.1` by default and expects a TLS-terminating proxy in front if deployed.
- **Phone numbers are stored unencrypted** in the SQLite file and are not verified with OTP.

---

## Scope

### In Scope

- Source code and GitHub/workflow configuration in this repository
- The HTTP API as implemented in `src/` (local runs and any future deployment)
- The booking invariant: at most one active booking per slot, and idempotent retry behavior

### Out of Scope

- Vulnerabilities solely in upstream third-party infrastructure (GitHub, hosting providers, the jsDelivr CDN used by `/api-docs`) — report those directly to the vendor
- Denial-of-service, volumetric load testing, or resource exhaustion against local or free-tier deployments
- Social engineering, phishing, or physical attacks
- Unverified scanner output without a concrete, demonstrated exploit or impact

---

## Coordinated Disclosure & Safe Harbor

- **Coordinated Disclosure:** Once a report is confirmed, we coordinate a fix in a private GitHub Security Advisory branch before public disclosure (targeting disclosure within **90 days** or upon patch release, whichever comes first). Reporters are credited in the advisory and release notes unless they prefer anonymity.
- **Safe Harbor:** Security research conducted in good faith under this policy — avoiding access to, modification of, or destruction of other users' data and avoiding service degradation — is considered authorized. We will not pursue legal action against researchers who follow these guidelines.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
