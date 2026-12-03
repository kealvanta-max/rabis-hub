# KYC architecture: what is actually wrong, and what to do

Written 2026-11-08. Everything below is measured from the code and the Vercel
account, not assumed. Where I am guessing, I say so.

---

## 1. The short answer to "is Cloudinary causing the KYC failures?"

**No.** I traced the data path end to end.

```
phone camera
  -> POST /api/upload          (our Vercel function)
       detectFaces()            server-side face detector
       screenSelfie()           Gemini vision
     -> Cloudinary /upload      <- a blob store, decides nothing
     -> returns secure_url

  -> POST /api/signup/submit    (our Vercel function)
       re-downloads the SAME bytes from Cloudinary
       screenDeterministically()  colour/geometry maths
       screenKycImages()          Gemini vision AGAIN
```

Cloudinary receives bytes and returns a URL. It has no opinion about whether a
photo shows a face. Every refusal in this system is produced by code we wrote or
by a vision model we chose.

Supporting facts:

- The browser never contacts Cloudinary. `cloudinary.ts:161` posts to `/api/upload`.
- `fetchRgbGrid()` was the only consumer of Cloudinary *transformations*. It has
  **zero callers**. Dead code.
- No video transforms, no eager transforms, no upload-time transformation
  (`upload/route.ts:441` says so explicitly).
- So Cloudinary is doing one job: storing a blob and serving a URL.

The three KYC bugs found so far were all in our own logic, none in storage:

| Bug | Cause | Storage's fault? |
|---|---|---|
| Real member refused | skin floor 10%, she measures 9.52% | no |
| Selfie passed, then rejected | submit screened colour-only | no |
| Every signup photo 503'd | limiter denial in `/api/upload` | no |

## 2. The real KYC defect: two verdicts on one image

This is the finding that matters, and it is architectural rather than a bug in
one line.

The same three photos are screened **twice**, by **two different systems**:

| Stage | Functions | Provider |
|---|---|---|
| `/api/upload` | `detectFaces()`, `screenSelfie()` | local detector + Gemini |
| `/api/signup/submit` | `screenDeterministically()`, `screenKycImages()` | maths + Gemini again |

Consequences:

1. **They can disagree.** Upload accepts, submit refuses — two separate AI
   opinions on identical bytes. PR #45 fixed one such disagreement by making
   submit ask the detector first. That was a patch over the architecture, not a
   cure. There will be more of these.
2. **Double the Gemini spend.** One selfie consumes vision quota twice. The
   Gemini and OpenRouter keys in the Vercel account were edited repeatedly on
   the same day, which is what people do when a quota runs out.
3. **When quota runs out, nobody is rejected — everyone is queued.** With no
   vision provider available, `screenKycImages` returns
   `verification_unavailable` / `manual-review-required` (`kyc-vision.ts:506`).
   It does not fail the member; it silently makes *every* application need Rabi.
   From the member's side that looks identical to "KYC is broken." This is a
   hypothesis, but it fits every symptom and every credential edit.

**One verdict per image, stored with the image, is the fix.** Decide once, at
upload. Submit records the decision; it does not re-litigate it.

## 3. Why moving to Supabase would make this worse

Supabase is used **zero** times in this codebase today. Firebase is used in 31
files, with `firebase-admin` already a server dependency and
`NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` already set to `rabis-hub.firebasestorage.app`.

Migrating KYC storage to Supabase would mean:

- a **fourth** provider, not a consolidation
- rewriting the host-trust checks that hardcode `res.cloudinary.com` in 4 places
  (`kyc-deterministic.ts:788`, `:1517`, `signup/submit:25`, `admin/decision:67`)
- a new bucket, new row-level policies, new CSP origins (none are allowed now)
- migrating evidence URLs for applicants already in Firestore
- and fixing **none** of the three defects in section 2

That is more moving parts, more surface, more ways to fail — the opposite of
"simple, secure, easy."

## 4. What "local and secure" should actually mean

Your instinct is right, but it points at the **device**, not the storage.

The app already ships MediaPipe's `FaceLandmarker` and a frozen face model to the
browser (`public/kyc/face`, `public/kyc/mediapipe`). The browser is therefore
already capable of answering "is there a real person in this frame" up front,
before a byte leaves the phone.

The current flow does the opposite: it uploads full-resolution photos first, then
decides server-side, then downloads them again to decide a second time.

**Target shape:**

```
phone: capture -> MediaPipe verdict + downscale to ~800px
     -> one upload, one server screening, verdict stored alongside the image
     -> submit reads the stored verdict, does not re-screen
```

This removes a round trip, halves the vision spend, eliminates the
"upload said yes, submit said no" class of bug entirely, and is far gentler on a
3G connection in Accra.

## 5. The honest provider count

There are **twelve** third parties in the signup path, not three:

```
Vercel  Firebase  Cloudinary  Upstash  Gemini  OpenRouter
Resend  PostHog   Sentry      jsDelivr  projectnaptha  OSM/Carto
```

Plus Supabase, currently unused, which would make thirteen.

"Simple" is a real goal, and it means cutting this list. My proposal:

| Action | Count | Why |
|---|---|---|
| Cloudinary -> Firebase Storage | 12 -> 11 | removes an account, a credential pair, 18 files of coupling |
| Drop `fetchRgbGrid` dead code | 0 files | it is the only thing using Cloudinary transforms |
| OCR: Tesseract runs on-device already; drop `@vladmandic/face-api`, `jpeg-js` if unused | TBD | 3 heavyweight deps to audit |
| PostHog vs Sentry | keep one | both are error/analytics pipes |
| **Do not add Supabase** | stays 11 | see section 3 |

Firebase Storage is the right destination — it is already configured, already in
the CSP, and already has a server SDK. But it is a **simplification project, not a
KYC fix**. Do it second.

### Two real risks in that migration

1. **Storage rules become identity-document security.** A wrong Firebase rule
   exposes people's Ghana Cards. Cloudinary's signed upload was safer by default.
   The rules need writing and testing before any data moves.
2. **Free tiers are a live failure mode, not a theoretical one.** The project is
   Vercel **Hobby**, with Firebase, Cloudinary, Upstash and Gemini all on free
   plans. Firebase Spark gives 1 GB/day egress; KYC evidence plus video will
   approach that. A quota exhaustion looks exactly like the outage you are
   chasing, and nothing in the app surfaces it.

## 6. Things I noticed in the Vercel account

| Finding | Significance |
|---|---|
| `i.pravatar.cc` allowed in the **production CSP** and in `next.config.mjs` images, used **0 times** | a placeholder-avatar service left in from a template. This is a genuine "AI slop" artefact, in production config. |
| Functions pinned to `fra1` (Frankfurt), users in Accra | every upload and every evidence re-download crosses to Europe. Minor on its own; compounds with section 2. |
| `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_APP_URL` hold the identical value | duplicate config, two places to change, will drift |
| Gemini/OpenRouter/Cloudinary/Firebase/Resend credentials re-entered 10 Nov | consistent with quota or key rotation under pressure — supports the section 2 hypothesis |
| No KYC error is persisted anywhere | `/api/errors` forwards to Sentry and discards. Nobody can tell you *why* a signup failed without reproducing it. |

That last one is why you could not answer "what error does she see."

## 7. Design: what "AI slop" means here, concretely

Measured, not asserted:

- **3 display fonts** loaded together: Space Grotesk, DM Serif Display, Inter
- **25** `bg-gradient-to-*` uses
- **22** `backdrop-blur` (glassmorphism) uses
- a placeholder-avatar CDN in production CSP

Individually, Space Grotesk and DM Serif are defensible choices. The tell is the
*combination*: several competing display faces, gradients and frosted glass used
as decoration rather than meaning. That is the visual signature of assembled
output rather than designed output.

A cleanup that actually helps:

1. **One display face, one text face.** Delete the third.
2. **Gradients only where they encode something** (progress, state). Target: from
   25 to under 8.
3. **Glass only where content genuinely sits over content.** Target: 22 to ~5.
4. **Real photography and real numbers** instead of placeholder avatars and
   generic card grids.
5. A **type + spacing scale in `tailwind.config`**, so new screens cannot drift
   back into slop.

This is a system change, not a repaint. It also protects against re-slopping,
which a one-off restyle does not.

---

## 8. Proposed order

**Phase 0 — see the failures (small, do first)**
Persist the screening verdict and reason with each upload, and add one admin view
listing failed and manual-review signups with the machine reason. Without this we
keep guessing, which is exactly what has happened so far.

**Phase 1 — one verdict, one image (the actual KYC fix)**
Screen once at upload; store the verdict; make submit read it instead of
re-screening. Removes the double Gemini call, the disagreement class of bug, and
one full round trip of evidence download.

**Phase 2 — make the failure visible and survivable**
Quota exhaustion becomes an explicit, surfaced state rather than a silent queue.
Degrade to on-device detection + manual review, and *tell the member* what
happened and what to do next.

**Phase 3 — consolidate storage to Firebase**
After 1 and 2. Rules written and tested first. Cloudinary removed, 18 files of
coupling gone, dead transform code deleted.

**Phase 4 — design system pass**
Fonts, gradient and glass budgets, real imagery, locked scales.

Estimated shape: Phase 1 is the one that changes outcomes for members. Phase 3 is
the one you asked for. They are different projects; doing Phase 3 first would
have cost a week and fixed nothing.

## 9. What I still cannot see

- **No live KYC attempt.** This sandbox cannot reach `rabis-saving-hub.vercel.app`
  (egress allowlist), and there is no Firebase connector, so I cannot read real
  failed applications.
- The quota hypothesis in section 2 is the best fit for the evidence but is
  **unconfirmed**. Phase 0 would confirm or kill it in one deploy.

One real failed signup — the screen she saw, or the corresponding Firestore
record — would settle which of these it is without further guessing.
