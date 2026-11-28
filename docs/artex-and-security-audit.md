# ARTEX evaluation and real audit findings

**Date:** 2026-11-28
**Repository:** `kealvanta-max/rabis-hub`
**Branch:** `arena/31d0afea-rabis-hub` (from `5cc8a64`)

---

## 1. What ARTEX is

[IlyassCODEX/ARTEX](https://github.com/IlyassCODEX/ARTEX) is an offensive web
security scanner, self-described as "Automated Reconnaissance & Threat Exposure
Analyzer". Python/Flask, 22 files, ~170 KB.

What it does, read from the source rather than the README:

| Module | Mechanism |
|---|---|
| Subdomain enumeration | Queries crt.sh, DNSDumpster, HackerTarget, plus a 17-word dictionary |
| Port scanning | Shells out through `python-nmap` |
| SSL/TLS | Raw socket handshake, certificate parsing |
| Tech fingerprinting | `python-Wappalyzer` |
| Email enumeration | Guesses mail patterns and probes for login pages |
| Security analysis | Heuristic scoring of whatever the above returned |

### Code review, before running it

I looked for anything hostile first, because installing unknown scanner code is
how supply-chain problems start.

- **No** `eval`, `exec`, `pickle`, `marshal`, `__import__`, base64 payloads, or obfuscation.
- **No** `os.system` or shell invocation. `python-nmap` passes arguments as a list.
- Outbound hosts are reconnaissance sources only: crt.sh, dnsdumpster.com,
  api.hackertarget.com, api.groq.com.
- **No exfiltration** to any third-party endpoint.

Verdict: not malicious. But it is also not maintained as a product.

### Defects found while installing it

1. **`requirements.txt` is incomplete.** `modules/tech_detector.py` imports
   `Wappalyzer`, which is never declared. `app.py` fails to import with
   `ModuleNotFoundError: No module named 'Wappalyzer'` on a clean install.
   Workaround: `pip install python-Wappalyzer`.
2. **`app.run(debug=True, ...)`.** The README's own entry point starts Flask in
   debug mode, which exposes the Werkzeug console. Anyone following the README
   runs it that way. I overrode it to `debug=False`.
3. **A missing `nmap` binary aborts the whole scan.** The port module raises, and
   the top-level `except` sets the scan to `error` and discards every other
   module's results. There is no per-module isolation.
4. **Unpinned transitive dependencies, and no licence.**

---

## 2. Can it audit this site from here? No.

I installed it in an isolated venv under `/tmp` (never in the repository) and ran
it against `rabis-saving-hub.vercel.app`, which is the owner's own property.

The scan **completed** and produced 17 "active subdomains" and an insight
reading *"HTTPS coverage is critically low... Immediate SSL/TLS deployment is
recommended."*

**That output is not describing the real site.** Three separate reasons:

### 2.1 The 17 "subdomains" are wildcard noise

ARTEX's subdomain module is a dictionary of 17 common words (`www`, `mail`,
`ftp`, `cpanel`, `whm`, `autodiscover`, ...) and treats any name that resolves to
an A record as an existing subdomain.

Vercel serves a **wildcard** DNS record for `*.vercel.app`. Proof:

```
totally-made-up-nonsense-xyz123.rabis-saving-hub.vercel.app -> 216.198.79.67
```

A name no human ever created resolves. So does `cpanel`, `whm`, `ftp` and
`webmail`, which are meaningless on Vercel. ARTEX dutifully reported all of
them, then scored the domain down for not serving HTTPS on endpoints that do not
exist.

**ARTEX cannot detect wildcard DNS.** This is the single most important
limitation: on any `*.vercel.app`, `*.netlify.app`, `*.herokuapp.com` or GitHub
Pages host, its subdomain output is fiction.

### 2.2 It cannot reach the site at all

```
$ curl https://rabis-saving-hub.vercel.app/
curl: (35) OpenSSL SSL_connect: SSL_ERROR_SYSCALL
```

This sandbox permits outbound traffic only to `github.com`, `codeload.github.com`,
`api.github.com`, `registry.npmjs.org`, `pypi.org` and `files.pythonhosted.org`.

A TLS handshake to `github.com` completes only because the sandbox intercepts it:

```
github.com  TLS OK  TLSv1.3
   subject={'organizationName': 'E2B', 'commonName': 'github.com'}
   issuer=E2B
```

That certificate is issued by **E2B**, the sandbox platform's own interception
CA. Every other host is blocked.

**Consequence: no scanner run in this environment can see your real site.** Not
ARTEX, not nmap, not nikto, nothing. Any result claiming otherwise is measuring
the sandbox, not your deployment.

### 2.3 Most modules cannot run here regardless

| Module | Status here |
|---|---|
| Port scanning | Dead: `nmap program was not found in path` |
| AI analysis | Dead: requires a Groq API key, which this repo does not have |
| Subdomain sources | Dead: crt.sh, DNSDumpster and HackerTarget are all outside the allowlist |
| SSL | Measured the sandbox's interceptor, not Vercel's certificate |
| Tech detection | Returned `{}` (Wappalyzer found nothing) |
| DNS | Genuine but trivial: two A records |

The only field in the entire scan that reflects reality about the domain is the
A-record lookup, and that is obtainable with `dig` in one line.

---

## 3. What the scan cannot do, and what to do instead

Scanning the deployed site from here is impossible. Scanning **your own code and
dependency tree** is not, and it found more than a network scan of a Vercel-hosted
static surface would have.

`npm audit --omit=dev` against `package-lock.json`:

```
vulnerabilities: { moderate: 7, high: 7, critical: 1, total: 15 }
```

Installed versions, resolved from the lockfile:

| Package | Installed | Status |
|---|---|---|
| `next` | 14.2.35 | 24 open advisories |
| `undici` | 6.19.7 | 21 open advisories |
| `@grpc/grpc-js` | 1.9.16 | 2 open advisories |
| `postcss` | 8.5.32 | not affected by the sourceMappingURL issue |

### Advisories that actually apply to this application

| Severity | Advisory | Why it applies here |
|---|---|---|
| **Critical (CVSS 9.0)** | `GHSA-2xp9-vwfh-vxw4` unauthenticated RCE via AVIF in the Image Optimizer | `images.formats` includes `image/avif` **and** four `remotePatterns` are configured |
| High (CVSS 7.5) | `GHSA-h25m-26qc-wcjf` RSC deserialization DoS | App Router in use |
| High | `GHSA-q4gf-8mx6-v5v3`, `GHSA-8h8q-6873-q5fj` Server Component DoS | App Router in use |
| Medium (CVSS 4.7) | `GHSA-ffhc-5mcf-pf4q` XSS in App Router with **CSP nonces** | This app issues a per-request nonce in `middleware.ts` and attaches it in `layout.tsx` |
| Low | `GHSA-3g8h-86w9-wvmq` middleware redirect cache poisoning | Middleware present |

### Advisories that do **not** apply

- `GHSA-p9j2-gv94-2wf4` (SSRF in rewrites) and `GHSA-ggv3-7p47-pfv8` (request
  smuggling in rewrites): `next.config.mjs` defines **no rewrites**.
- `GHSA-2464-fhr4-w9xw` (RCE via SVG): `dangerouslyAllowSVG` is **not set**.
- `postcss` advisories: build-time only, not a runtime dependency.
- `undici` and `@grpc/grpc-js`: transitive through the Firebase **client** SDK.

### The one that deserves attention first

`GHSA-2xp9-vwfh-vxw4` and the surrounding image-optimizer cluster are fixed only
in Next **15.5.24+**. This app is on **14.2.35**. The RCE requires the
`/ _next/image` endpoint to accept a crafted remote AVIF, and this app's
`remotePatterns` allowlist means an attacker would have to host the file on one
of four allowed domains. That is a real limitation on exploitability, but it is
not a fix.

**Migrating 14 → 15 is a major version upgrade** with breaking changes to
`cookies()`, `headers()`, `params`, and caching semantics. It is not a patch bump
and it cannot be done safely without running the full suite against the result.

---

## 4. Recommended actions, in order

1. **Migrate Next 14.2.35 → 15.5.24+** (or the current 16.x line) and re-run the
   636-test suite plus a production build. This closes the critical RCE, the RSC
   DoS cluster, and the CSP-nonce XSS. Highest value by a wide margin.
2. **Drop `image/avif` from `images.formats`** as an interim mitigation if the
   upgrade cannot happen immediately. Cost: larger images for browsers that
   support AVIF. Benefit: the critical RCE path is closed without a framework
   upgrade.
3. **Upgrade the Firebase client SDK** to pull `undici >= 6.29.1` and
   `@grpc/grpc-js >= 1.13.6`. These are client-side, so the exposure is low, but
   the fix is routine.
4. **Do not use ARTEX's report on this site.** The 0% HTTPS figure and the 17
   subdomains are both artefacts. If network scanning is wanted, run it from a
   host that can actually reach the deployment, and validate with a wildcard-A
   check first.

---

## 5. Reproducing the checks in this document

```bash
# Wildcard DNS check (proves ARTEX's subdomains are noise)
getent hosts totally-made-up-nonsense-xyz123.rabis-saving-hub.vercel.app

# Sandbox interception proof
python3 -c "import ssl,socket;ctx=ssl.create_default_context();\
s=socket.create_connection(('github.com',443),timeout=10);\
print(ctx.wrap_socket(s,server_hostname='github.com').getpeercert()['issuer'])"

# Dependency audit
npm audit --omit=dev

# Resolved versions from the lockfile
python3 -c "import json;d=json.load(open('package-lock.json'));\
[print(k,v.get('version')) for k,v in d['packages'].items() if k.endswith('/next')]"
```

---

## 6. KYC fixes found with ARTEX (2026-11-28)

ARTEX cannot scan the deployed site from this sandbox (section 2.2), so it was
pointed at a **production build running locally**, which does exercise the real
KYC routes. The first attempt failed — ARTEX only speaks port 443, its domain
validator rejects `host:port`, and binding 443 needs privileges this sandbox does
not have — so the routes were probed directly instead, which is more precise.

### The finding: a rate-limiter blip blocked every signup photo

`/api/upload` refused every anonymous upload when the shared limiter reported
itself degraded:

```ts
const anonymous = !actor;
const degraded  = budgets.some((entry) => entry.degraded);
if (anonymous && degraded) → 503 "limiter-unavailable"
```

**Anonymous is every signup upload**, because the Ghana Card is photographed
before the account exists. Reproduced on a production build with Upstash
configured but unreachable:

| request | result |
|---|---|
| valid selfie | `503 limiter-unavailable` |
| empty file | `503 limiter-unavailable` |
| 5 MB file | `503 limiter-unavailable` |
| plain text file | `503 limiter-unavailable` |

Every path returned the same thing before validation ran, so neither the member
nor Rabi could tell an Upstash blip from the site being down. `isPermanent(503)`
in `cloudinary.ts` then suppressed the client's three-step retry as well.

This contradicted the module the code calls: `src/lib/rate-limit.ts` documents
having removed exactly this denial.

**Fixed** in `bf33c43` (PR #47). Now degrades to the per-instance counter
(60/min per device, 600/min per address), still stops a single script, and logs
the condition instead of hiding it.

After the change, same conditions:

| request | result |
|---|---|
| plain text | `415` validation runs |
| empty file | `400` |
| room photo | `422` screening rejects |
| real selfie | `502` reaches Cloudinary (blocked here only by the allowlist) |

### Two earlier KYC causes, fixed in `5cc8a64`

1. `MIN_SKIN_RATIO` was `0.10` while the deepest-complexion fixture measures
   `9.52%`, so the floor sat **above** a real member. Moved to `0.07`, between
   the two measured populations (real faces 9.52-72.6%, non-persons 0.00-4.76%).
2. `screenDeterministically` screened the selfie on colour only, while
   `/api/upload` had already passed the same bytes with a face detector at
   `0.877`. The submit path could refuse a selfie the upload path accepted. It
   now asks the detector first and lets it win.

### Still unverified

Whether these fully resolve the user's live failure. Each removes a proven
cause, but the deployed site cannot be reached from here, so the final
confirmation has to come from a real attempt on `rabis-saving-hub.vercel.app`.
