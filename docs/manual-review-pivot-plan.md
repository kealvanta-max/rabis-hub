# Manual-review KYC pivot: execution plan

Written 2026-11-08. Measurements taken from this branch and the Vercel account.
No code written yet. Sections 1–3 are the brutal part; 4–6 are the plan.

---

## 1. The legal argument is backwards, and I have to say so first

The premise is "AI + third-party storage creates liability, so remove it and we
are safe." Measured against this repo, that is not true, and acting on it could
increase your exposure rather than reduce it.

### 1a. Removing AI does not remove the third parties. It removes the human check.

KYC evidence still has to be stored somewhere. Today that is Cloudinary; under
this pivot it becomes Firebase Storage. Both are US-based. Still international
transfer. Still a processor. **Zero liability removed by this pivot.**

What the pivot actually changes is who evaluates the data. Right now a vision
model pre-screens and *Rabi reviews every application anyway* — the code says so
(`/admin/page.tsx:144`). Under manual review, Rabi does the same review with fewer
aids.

So the risk profile is nearly identical, while the average time a member's
identity document sits on the platform goes **up**, because every application now
waits for one human. Under Ghana's Data Protection Act 2012 (Act 843), the
obligations are: lawful basis, purpose limitation, retention limits, security
safeguards, and a **registered data controller with the Data Protection
Commission**. Removing a vision model touches none of those.

### 1b. The liability you actually have is documentation, not Gemini

I read the privacy policy. It is abnormally honest for a small product — it
already discloses Cloudinary, Gemini, Groq and OpenRouter, international transfer,
and that image URLs are guessable. Someone did that work properly.

But it also admits this, in writing, in production:

> "Their media URLs may be accessible to anyone who obtains the URL, so treat them
> as sensitive."

And the deeper problem: **`fetchRgbGrid()` proves the app was built expecting
publicly-fetchable evidence URLs**, and the submit route re-downloads evidence
over plain `fetch` with only a hostname check (`kyc-deterministic.ts:1517`). Those
URLs are unguessable but they are **bearer tokens**. Anyone holding one — a leaked
link, a forwarded WhatsApp message, a browser history — can fetch a stranger's
Ghana Card. There is no access check at the storage layer at all.

**That is the real legal exposure, and it survives this pivot untouched.** If you
move the same public URLs to Firebase Storage, the exposure moves with them.

The single highest-value privacy work available is making evidence **private and
access-controlled**, so that holding a URL is not enough. That is more valuable to
a member than removing Gemini, and it is Phase 4 below.

### 1c. Accuracy: a human reviewer cannot see a deepfake. A model sometimes can.

Manual review of a Ghana Card cannot distinguish a real card from a
high-quality reproduction. The model, whatever its flaws, is the only component
that even attempts that. Removing it is a **deliberate trade**: fewer false
positives, more false negatives. For a savings platform where the risk is a stolen
identity opening an account, that trade deserves to be made consciously, not as a
side effect of a legal argument that does not hold.

---

## 2. Uncomfortable truth: the thing you want to delete is your only bot defence

Requirement 1 is "block bots, spammers, scammers, hackers." Requirement 5 is
"delete the AI and heavy libraries."

Those pull in opposite directions, because the AI **is** the bot defence. The face
detector's real job is not verifying humans — it is refusing to accept a
screenshot, a stock photo, or a bot that uploaded a blank frame. A bot does not
care that a human will review it later; it only cares whether the upload succeeds.

What is left after removing the models:

| Control | Status today | After removal |
|---|---|---|
| Rate limiting (per device + per IP) | exists, 60/min + 600/min | keeps working |
| Math challenge at signup | exists (`mathObj`) | keeps working |
| Duplicate account detection | Firestore, exists | keeps working |
| "Is this photo of a person" | `detectFaces()` | **gone** |
| "Is this a photo of a screen/copy" | vision model | **gone** |
| "Is the same face on card and selfie" | `kyc-face-server.ts` | **gone** |

Rate limits stop volume. They do not stop quality — a slow bot sending one
plausible application per hour passes every limit and lands in Rabi's queue.

**My recommendation: keep the deterministic checks that run on our own server and
send nothing to a third party.** `detectFaces()` runs locally (MediaPipe, on our
infrastructure), never calls an API, costs nothing, and is what forces a bot to
submit an actual photograph of an actual face. That directly serves Rabi's stated
requirement.

**Delete instead:** `kyc-vision.ts` (603), `kyc-vision-policy.ts` (248) — the
Gemini/OpenRouter path. That removes the third-party AI while keeping the cheap
local check.

Note the irony: `detectFaces()` is what refused the dark-skinned member in the
skin-ratio bug. Removing the *vision model* is low risk. Removing the *local
detector* removes the only thing standing between Rabi and a queue full of
garbage.

---

## 3. The actual bugs, and the one that will bite during this pivot

Your question 5 asked what is broken. Four real ones, plus a fifth created by the
pivot itself.

**Bug A — the app raises false alarms on its own blind spots.**
`screenKycImages` treats "no vision provider configured" the same as "evidence
looked wrong" (`kyc-vision.ts:506` → `verification_unavailable` →
`manual-review-required`). So when the Gemini key expires, every application is
queued for review with a reason that reads like a warning about the member. Rabi
cannot tell "this person is suspicious" from "our key expired." Under manual
review this becomes the dominant failure mode, because the whole system now
depends on her queue being *accurate*. Fixing this is not optional.

**Bug B — the privacy policy already describes a system that no longer exists.**
It promises manual review of every application. The code sends data to Gemini. If
the policy is enforced and the code is not, that is the exact "AI slop" you are
right to distrust — except this version has legal consequences.

**Bug C — consent does not name the parties.** `termsAccepted` is a boolean
(`auth/page.tsx:258`). There is no record of *which* policy version a member
accepted. If you ever have to prove consent in a dispute, a boolean proves
nothing.

**Bug D — evidence URLs are bearer tokens** (see 1b).

**Bug E — created by this pivot.** If Rabi blocks a device by IP, she blocks an
entire carrier-grade NAT in Ghana. The code already documents this
(`device-id.ts`): hundreds of strangers share one address. A blunt IP ban will
lock out a whole tower of legitimate members. Blocking must be **device-first,
IP-second**, and "block" must default to "require re-verification," not "locked
out." This needs deciding before it is built, not after.

**Worth keeping, currently unappreciated:** `device-id.ts` is well designed for
Ghana specifically — random per-browser ID, not a fingerprint. It is the right
primitive for device blocking and it already exists.

---

## 4. SQLite: this will not work on Vercel, and here is why

The request is "add SQLite to our current database." On Vercel that is not a
configuration choice, it is a physical impossibility:

- Vercel functions are **ephemeral serverless**. There is no persistent disk.
- Every cold start would get a **fresh, empty database**. Data vanishes on every
  deploy and every idle timeout.
- Multiple function instances each get **their own copy**. There is no shared file
  to share.
- `/tmp` is writable but per-instance and non-durable.
- `/var/task` is read-only at runtime.

So SQLite + Vercel means: users created now, gone in an hour. This would look like
an even worse KYC bug than the one we just fixed.

What you can have instead, in the spirit of the request:

| Option | Reality | Recommendation |
|---|---|---|
| **Firestore** (already in use, 31 files) | scales, already paid for, already wired | **keep it** |
| SQLite **locally only** for dev/tests | works, no prod value | optional, low priority |
| Supabase / Postgres | real SQL, real persistence, **a new provider and a migration** | only if you want SQL specifically |
| Turso / libSQL | SQLite-compatible, remote, works on serverless | the honest "SQLite on Vercel" answer |

**Do not add a second database during a cleanup.** Running Firestore and SQLite
side by side is strictly more complexity, more failure modes, and more places for
data to disagree — the opposite of requirement 5.

My read on *why* the request exists: Firestore is slow to query and hard to
inspect by hand, and Rabi wants to look at her data. The real need is probably
**an admin view**, not a second database. Phase 5 addresses that directly.

---

## 5. Speed: the cleanup and the speed goal fight each other

Requirement 6 is "speed is critical, ship it." Requirement 5 is "read the entire
system, remove everything useless, fix what is broken."

A full-system rewrite of 5,858 lines of KYC code, a new admin panel, a new
notification system, and a storage migration is not a fast project. It is the
largest piece of work attempted on this codebase.

This is also exactly how the current situation happened: scope grew, the site
slipped, pressure mounted. Repeating the pattern with a bigger scope will produce
the same result, slower and with more to unwind.

The only version of "ship it fast" that holds up:

**Ship the pivot narrowly, ship it in days, then clean up.** Specifically: delete
the vision path, route everything to manual review, notify Rabi, add block tools.
That is a genuine reduction in surface. Ship that. The design pass and the dead
code can follow without blocking anyone.

Ordering matters here. Doing "spring cleaning" first delays the fix. Doing the
pivot first removes a third of the code, and the cleanup then has less to clean.

---

## 6. Proposed execution order

Ordered by member impact and risk, not by effort.

**Phase 1 — Stop sending identity documents to AI (1 deploy)**
Delete `kyc-vision.ts`, `kyc-vision-policy.ts` and the vision calls in
`upload/route.ts` and `signup/submit/route.ts`. Every application goes to manual
review by design, not by accident. Remove `GEMINI_API_KEY` and
`OPENROUTER_API_KEY` from Vercel. Update the privacy policy in the same commit, or
the policy and the code disagree on purpose.

*This is the legal ask, and it is the smallest change with the biggest risk
reduction.*

**Phase 2 — Notify Rabi the second an application lands**
`mailer.ts` (253 lines) already exists and works; this is wiring, not building.
Email is a few hours. SMS costs money per message and needs a Ghana-capable
provider. Includes a "a new application arrived" deep link straight into the
admin drawer.

**Phase 3 — Make the queue trustworthy (Bug A)**
Separate "this member looks wrong" from "our system is blind." Rabi must never be
told a member is suspicious when the truth is that a check is missing.

**Phase 4 — Private evidence (the real legal win, Bug D)**
Evidence moves to Firebase Storage with access-controlled rules and signed,
short-lived read URLs. Stop relying on unguessable URLs. Keep the access path so
admin and the member can see their own documents, and nobody else can. **This is
the change that actually reduces liability** — more than deleting Gemini did.

**Phase 5 — Admin panel**
Blocking (device-first, with an IP-ban warning), full user detail, one-click
approve/reject, the queue. Reuse judge's existing 3,860 lines of admin UI rather
than rewriting: `user-detail-modal.tsx`, `user-row.tsx`, `screening-panel.tsx`
become the review surface, with the vision bits removed.

**Phase 6 — Cleanup and design pass**
Now the deletion is large and safe: TFJS, Tesseract, face-api, `jpeg-js`, the
`public/kyc` generated assets (45MB of model files no longer needed once the
browser stops detecting), `i.pravatar.cc` from the production CSP, the duplicate
`NEXT_PUBLIC_SITE_URL`/`NEXT_PUBLIC_APP_URL`, the three competing display fonts,
25 gradients, 22 backdrop-blurs.

**Phase 7 — Only if still wanted: SQLite.** See section 4. I would expect this
requirement to dissolve once Rabi can see her data in the admin panel.

---

## 7. What I will not do without you deciding

These change product behaviour and are your call, not mine: whether to keep the
local face detector, whether members may submit documents by WhatsApp instead of
upload, whether a rejected member can re-apply, and what happens to people
already in the queue when the pivot lands.

---

## 8. Questions

Detailed list is in the accompanying message. The ones that change the plan:

1. Keep the local (non-AI, on-our-server) face check? **My recommendation: yes.**
2. Email first, SMS later? Email is nearly free and already wired.
3. Is "block" a lockout or a re-verification? Recommended: re-verification.
4. Do we migrate evidence to Firebase now (needed for private URLs) or keep
   Cloudinary and accept public URLs?
5. What is the acceptable wait for a new member to be approved?
