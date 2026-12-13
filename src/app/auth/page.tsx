"use client";

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  deleteUser,
  signOut,
} from "firebase/auth";

import { auth, db, isFirebaseConfigured } from "@/lib/firebase";
import { useToastContext } from "@/components/layout/toast-provider";
import { useAuth } from "@/context/auth-context";
import { useGeolocation } from "@/hooks/use-geolocation";
import { getPlanLabel } from "@/lib/plans-data";
import { Check, ShieldCheck, TriangleAlert, XCircle } from "lucide-react";
import { useCustomPlans } from "@/hooks/use-custom-plans";
import { track } from "@/lib/analytics";
import Button from "@/components/ui/button";
import Input from "@/components/ui/input";
import ErrorBoundary from "@/components/ui/error-boundary";
import ImageUpload from "@/components/ui/image-upload";
import SelfieCapture, { type CaptureMode } from "@/components/ui/selfie-capture";
import PlanPicker from "@/components/ui/plan-picker";
import SignupProgress, { ChapterChecklist } from "@/components/auth/signup-progress";
import SignupSuccess from "@/components/auth/signup-success";
import { Skeleton } from "@/components/ui/skeleton";
import { planFacts } from "@/lib/plan-facts";
import type { DocVerdict } from "@/lib/kyc-verification";
/*
 * FaceScan used to be a separate lazy chunk. On a phone that is holding a cached
 * page from a previous deploy, that chunk name no longer exists, the import
 * rejects, and step three dies before the member can tap. The component itself is
 * small; its heavy parts (three.js and MediaPipe) load lazily from inside it. So it
 * ships with the page and there is no second chance to 404.
 */
import FaceScan from "@/components/ui/face-scan";
import Navigation from "@/components/layout/navigation";
import Select from "@/components/ui/select";
import { GHANA_REGIONS, SEX_OPTIONS, dateOfBirthProblem, normalizeDateOfBirth } from "@/lib/identity-fields";
import { isValidGhanaPhone, normalizeGhanaPhone } from "@/lib/phone";
import { requestNewMemberAlert } from "@/lib/notify-client";
import type { RegistrationData } from "@/lib/types";

export default function AuthPage() {
  return (
    <>
      <Navigation />
      <main className="min-h-screen flex items-center justify-center pt-24 pb-16 px-4">
        {/*
          The heading lives outside Suspense on purpose.

          `AuthContent` reads `useSearchParams`, which Next requires to sit in a
          Suspense boundary, so the prerendered HTML for this route was the
          spinner and nothing else: no heading, no form, no text. A visitor
          without JavaScript, a crawler, and the text-to-HTML measure all saw an
          empty page with a loading icon.

          A screen-reader-only h1 here gives every version of the page, including
          the suspended one, a single top level heading. The visible titles that
          AuthContent renders are h2, so the page still has exactly one h1 after
          hydration replaces the fallback.
        */}
        <h1 className="sr-only">Sign in or join Rabi&apos;s Saving Hub</h1>
        <Suspense
          fallback={
            /*
             * The shape of the form, not a spinner.
             *
             * A wheel turns for as long as the JavaScript takes to arrive, and it
             * tells the member nothing about what is coming. Holding the layout
             * costs the same and stops the page jumping when the real form
             * replaces it, which is the difference between a slow page and a
             * broken one.
             */
            <div className="w-full max-w-md" aria-hidden="true">
              <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-5 sm:p-8">
                <Skeleton className="mx-auto h-7 w-56" />
                <Skeleton className="mx-auto mt-3 h-3.5 w-40" />
                <div className="mt-6 flex gap-1.5">
                  <Skeleton className="h-1.5 flex-1" />
                  <Skeleton className="h-1.5 flex-1" />
                  <Skeleton className="h-1.5 flex-1" />
                </div>
                <div className="mt-6 space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
                <Skeleton className="mt-6 h-12 w-full" />
              </div>
              <p role="status" className="sr-only">
                Loading the form.
              </p>
            </div>
          }
        >
          <AuthContent />
        </Suspense>
      </main>
    </>
  );
}

function AuthContent() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const params = useSearchParams();
  const mode = params.get("mode") || "signup";
  const [isSignup, setIsSignup] = useState(mode === "signup");
  /*
   * Whether the member has just sent her application.
   *
   * It lives up here, not inside the form, because of what it stops: signing up
   * creates a Firebase user, `useAuth` notices, and the "already signed in" effect
   * below pushes to the dashboard. That redirect exists so a member who opens
   * /auth with a live session is not asked to sign in again, and it fires on the
   * exact tick that would otherwise reveal the success screen. So it is held
   * here, where both of them can see it.
   */
  const [justSubmitted, setJustSubmitted] = useState(false);

  useEffect(() => {
    setIsSignup(mode === "signup");
  }, [mode]);

  useEffect(() => {
    if (!loading && user && !justSubmitted) {
      router.push("/dashboard");
    }
  }, [user, loading, router, justSubmitted]);

  if (loading) return null;

  return (
    <div className="w-full max-w-md">
      {!isFirebaseConfigured && (
        <div className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          <p className="font-bold mb-1">Firebase is not configured</p>
          <p className="text-amber-200/80">
            Sign-up and sign-in cannot work until the <code>NEXT_PUBLIC_FIREBASE_*</code> environment
            variables are set (see <code>.env.example</code>). You can still browse the site.
          </p>
        </div>
      )}
      {isSignup ? (
        <SignupForm
          onSwitch={() => router.push("/auth?mode=signin")}
          onSubmitted={() => setJustSubmitted(true)}
        />
      ) : (
        <SigninForm onSwitch={() => router.push("/auth?mode=signup")} />
      )}
    </div>
  );
}

function SigninForm({ onSwitch }: { onSwitch: () => void }) {
  const router = useRouter();
  const { addToast } = useToastContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isFirebaseConfigured) {
      addToast("Firebase isn't configured yet, so sign-in is unavailable.", "error");
      return;
    }
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      addToast("Welcome back!", "success");
      router.push("/dashboard");
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const message =
        code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found"
          ? "Incorrect email or password."
          : code === "auth/too-many-requests"
          ? "Too many attempts. Please wait a moment and try again."
          : code === "auth/network-request-failed"
          ? "Network error. Check your internet connection."
          : err instanceof Error
          ? err.message
          : "Login failed";
      addToast(message, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    if (!email.trim()) {
      addToast("Enter your email address first.", "error");
      return;
    }
    setResetting(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      addToast("Password reset link sent. Check your inbox.", "success");
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Could not send reset email", "error");
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-5 sm:p-8">
      <div className="mb-8 text-center">
        <h2 className="mb-2 font-display text-2xl text-white">Welcome back</h2>
        <p className="text-sm text-emerald-50/85">Sign in to your account</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button type="submit" loading={loading} disabled={!isFirebaseConfigured} className="w-full">
          Sign In
        </Button>
        <button
          type="button"
          onClick={handleReset}
          disabled={resetting}
          className="min-h-[44px] w-full cursor-pointer text-center text-sm text-emerald-50/80 transition-colors hover:text-emerald-300 disabled:opacity-50"
        >
          {resetting ? "Sending reset link…" : "Forgot your password?"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-emerald-50/80">
        Don&apos;t have an account?{" "}
        <button onClick={onSwitch} className="cursor-pointer text-emerald-300 underline-offset-4 hover:underline">
          Create one
        </button>
      </p>
    </div>
  );
}

function SignupForm({ onSwitch, onSubmitted }: { onSwitch: () => void; onSubmitted: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const { addToast } = useToastContext();
  const {
    status: gpsStatus,
    gpsData,
    error: gpsError,
    failureCode: gpsFailure,
    attempts: gpsAttempts,
    attemptsRemaining,
    attemptLimit,
    attemptNumber,
    manualEntryUnlocked,
    requestLocation,
  } = useGeolocation();

  /*
   * Manual entry is a fraud surface: it is the only part of the location step a
   * member can invent. It stays hidden until the phone has genuinely failed
   * three consecutive detections, and the counter is shown so the member can
   * see the rule being applied instead of hunting for a box that never appears.
   */
  const showManualArea = manualEntryUnlocked && gpsStatus !== "success";
  const [step, setStep] = useState(1);
  /*
   * True once the server has accepted the application. The member is deliberately
   * not redirected straight away: the success screen is the end of the flow, and
   * a redirect that fires in the same tick never gets read.
   */
  const [submitted, setSubmitted] = useState(false);
  /*
   * Storage can fail for reasons that are nobody's fault on this phone: a
   * misconfigured key, a Cloudinary account over quota, a blocked network. A
   * member must never be trapped at step two because of it, so one failed upload
   * unlocks a WhatsApp handover path that Rabi can finish herself.
   */
  const [uploadFailures, setUploadFailures] = useState(0);
  const [sendDocsOnWhatsApp, setSendDocsOnWhatsApp] = useState(false);

  // Signup funnel — the admin Insights tab and PostHog both read this.
  useEffect(() => {
    track("signup_step_view", { step });
  }, [step]);
  const [loading, setLoading] = useState(false);
  const { customPlans } = useCustomPlans();
  /*
   * The card reader's own number, and what the member typed over it. The reader
   * is the honest witness here: if the field and the card disagree, Rabi has to
   * be told, because that is exactly how a swapped card gets through.
   */

  const [docVerdicts, setDocVerdicts] = useState<
    Partial<Record<"front" | "back" | "selfie", DocVerdict | null>>
  >({});
  const [livenessMode, setLivenessMode] = useState<"video" | "manual_review" | null>(null);

  /*
   * Captcha state.
   *
   * The puzzle is no longer invented here. The server issues it and remembers a
   * signed token, because a challenge created in React was never presented to a
   * script that posted straight to /api/signup/submit.
   */
  const [captchaQuestion, setCaptchaQuestion] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [mathAns, setMathAns] = useState("");
  const [mathError, setMathError] = useState<string | null>(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const mathInputRef = useRef<HTMLInputElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  /*
   * Moving between steps is not a navigation, so nothing tells a keyboard or
   * screen reader user that the form under them changed. Focus is moved to the
   * step heading instead: it names what they are now looking at, and the live
   * region beside it carries the number.
   *
   * Skipped on first render, where the member has just arrived and moving focus
   * would steal the caret from the top of the page.
   */
  const firstStepRender = useRef(true);
  useEffect(() => {
    if (firstStepRender.current) {
      firstStepRender.current = false;
      return;
    }
    stepHeadingRef.current?.focus();
  }, [step]);

  /** Ask the server for a fresh puzzle. Called on mount and after a wrong answer. */
  const newMathQuestion = useCallback(async () => {
    setMathAns("");
    setCaptchaQuestion("");
    setCaptchaToken("");
    try {
      const response = await fetch("/api/captcha/challenge", { cache: "no-store" });
      const data = (await response.json()) as { ok?: boolean; token?: string; question?: string };
      if (!response.ok || !data.ok || !data.token || !data.question) {
        setMathError("The security question could not load. Please reload the page.");
        return;
      }
      setCaptchaToken(data.token);
      setCaptchaQuestion(data.question);
      setMathError(null);
    } catch {
      setMathError("The security question could not load. Please reload the page.");
    }
  }, []);

  useEffect(() => {
    void newMathQuestion();
  }, [newMathQuestion]);

  // Handle planId from URL
  useEffect(() => {
    const planId = params.get("planId");
    if (planId) {
      update("plan", planId);
    }
  }, [params]);

  const [form, setForm] = useState<RegistrationData>({
    firstName: "", lastName: "", previousNames: "", otherNames: "", dateOfBirth: "",
    sex: "", nationality: "Ghanaian", placeOfIssuance: "",
    email: "", phone: "", location: "", password: "",
    plan: "", ghanaCardNumber: "", ghanaCardValid: false, ghanaCardFront: "", ghanaCardBack: "", passportPhoto: "", captureMode: "",
    gpsLat: 0, gpsLng: 0, gpsAddress: "",
  });

  const update = (key: keyof RegistrationData, value: string | number) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim());
  const passwordValid = form.password.length >= 6;
  const phoneValid = isValidGhanaPhone(form.phone);
  /*
   * What step one actually needs.
   *
   * Names, date of birth, sex and place of issue are required because the card
   * check depends on them; `previous names` and `other names` are not, because
   * plenty of people have neither and being asked for a name you do not have is
   * how a form makes someone feel unwelcome. The date problem is computed so the
   * hint under the field is specific rather than "invalid input".
   */
  const dobProblem = dateOfBirthProblem(form.dateOfBirth);
  /*
   * Two gates, because the two screens now ask two different questions.
   *
   * It used to be one: `canStep2` required the plan, so a member who filled in
   * nine fields and could not find a plan she liked was held on the identity
   * screen by a dead Continue button, with no sentence explaining why.
   */
  const identityReady =
    Boolean(
      form.firstName.trim() &&
        form.lastName.trim() &&
        form.phone.trim() &&
        form.sex &&
        form.placeOfIssuance
    ) &&
    !dobProblem &&
    emailValid &&
    passwordValid &&
    phoneValid;
  const frontReady = Boolean(form.ghanaCardFront);
  const backReady = Boolean(form.ghanaCardBack);
  // The uploaded image is only evidence for a human reviewer; browser face
  // detection cannot certify identity or liveness.
  const selfieReady = Boolean(form.passportPhoto);
  const documentsReady = frontReady && backReady && selfieReady;
  const documentsDeferred = uploadFailures > 0 && sendDocsOnWhatsApp;
  /*
   * The card number is no longer typed.
   *
   * There is no field for it on step two any more: the number is read from the
   * machine-readable zone on the back of the card and compared with itself there.
   * Requiring `ghanaCardValid` here was what forced members to copy nine digits
   * by hand and get one wrong, which then looked like fraud.
   */
  const canStep3 = Boolean(documentsReady || documentsDeferred);
  const canScan = Boolean(form.faceScanVideo) || livenessMode === "manual_review";
  /*
   * The answer is not checked here any more: the server holds the hash and
   * verifies it. Locally we only require that something was typed, so the member
   * gets told to answer before a round trip.
   */
  const mathPassed = mathAns.trim().length > 0;

  const handleFaceScanComplete = useCallback(
    (url: string, observations?: { faceFrames: number; smiled: boolean; blinked: boolean }) => {
      setForm((prev) => ({ ...prev, faceScanVideo: url }));
      if (observations) {
        /*
         * The signature has to come from the server: a secret in the browser is
         * not a secret. The server signs the observations against this clip's
         * URL, and submit later checks it. If this call fails the proof is simply
         * absent, which makes submit refuse the clip and tell the member to
         * record again — the safe direction.
         */
        void fetch("/api/kyc/liveness-seal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clip: url, ...observations }),
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((data: { ok?: boolean; proof?: string } | null) => {
            if (data?.ok && data.proof) {
              setForm((prev) => ({ ...prev, livenessProof: data.proof as string }));
            }
          })
          .catch(() => {
            /* No proof means submit refuses the clip; nothing is silently accepted. */
          });
      }
    },
    []
  );

  /*
   * Moving between steps is instant, and it now has to look instant.
   *
   * Each step used to arrive inside a fade, which is 300ms of watching a form
   * appear when the member wanted the next field. A step change is local state,
   * not a request, so on a phone it is already under one frame. The transition is
   * gone; only the scroll reset is animated, and only for members who have not
   * asked for less motion.
   */
  const goTo = useCallback((target: number) => {
    setStep(target);
    const still =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  }, []);


  const handleSubmit = async () => {
    /*
     * The button used to be disabled while the answer was wrong, so a wrong
     * answer looked like a dead button: no message, no reset, nothing. Now the
     * press always produces an answer, and a wrong one says so in red, clears
     * the field and asks a new question.
     */
    if (!mathPassed) {
      setMathError("Please answer the security question.");
      void newMathQuestion();
      requestAnimationFrame(() => mathInputRef.current?.focus());
      return;
    }

    if (!termsAccepted) {
      setMathError(null);
      addToast("Please tick the box to accept the Susu rules before continuing.", "error");
      return;
    }

    setMathError(null);

    if (!isFirebaseConfigured) {
      addToast("Firebase isn't configured yet, so accounts cannot be created.", "error");
      return;
    }
    if (!emailValid || !passwordValid) {
      addToast("Please use a valid email and a password with at least 6 characters.", "error");
      setStep(1);
      return;
    }
    setLoading(true);
    let createdUser: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>["user"] | null = null;
    try {
      const cred = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password);
      createdUser = cred.user;
      const secureSubmission = await fetch("/api/signup/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await cred.user.getIdToken()}`,
        },
        body: JSON.stringify({
          name: [form.firstName, form.lastName].filter(Boolean).join(" "),
          /*
           * The legal identity the member typed on step one, sent so the card
           * on step two can be compared against it. `ghanaCardNumber` is gone:
           * the server reads it from the card's machine-readable zone.
           */
          firstName: form.firstName,
          lastName: form.lastName,
          otherNames: form.otherNames || "",
          previousNames: form.previousNames || "",
          dateOfBirth: form.dateOfBirth || "",
          sex: form.sex || "",
          nationality: form.nationality || "",
          placeOfIssuance: form.placeOfIssuance || "",
          email: form.email.trim(),
          phone: normalizeGhanaPhone(form.phone),
          location: form.location,
          plan: form.plan,
          ghanaCardFront: form.ghanaCardFront || "",
          ghanaCardBack: form.ghanaCardBack || "",
          passportPhoto: form.passportPhoto || "",
          /*
           * How the selfie was obtained. The server treats a fallback capture
           * as evidence that no machine check could vouch for the image, which
           * is one of the corroborating signals in assessCardRisk. Omitting it
           * would make a no-camera application look identical to a live one.
           */
          selfieCaptureMode: form.captureMode || "",
          faceScanVideo: form.faceScanVideo || "",
          /*
           * The server checks the answer. The token names the puzzle it issued,
           * so the answer means nothing without it, and the token has an expiry.
           */
          captchaToken,
          captchaAnswer: mathAns.trim(),
          /* Observations the browser made during the check, signed server-side. */
          livenessProof: form.livenessProof || "",
          documentsDeferred,
          gpsLat: gpsData?.lat ?? 0,
          gpsLng: gpsData?.lng ?? 0,
          gpsAddress: gpsData?.address || (form.location ? `${form.location} (typed by the member)` : "Unknown, pending"),
          locationSource: gpsData ? gpsData.source : form.location ? "manual" : "unknown",
          locationAccuracy: gpsData?.accuracy ?? null,
          locationReview: !gpsData || gpsData.suspicious,
          /*
           * The server cannot see the phone, so it cannot know whether manual
           * entry was actually earned. These two fields let it enforce the same
           * rule on the trusted side: a "manual" location is only accepted when
           * the member reports the three failed detections that unlocked it.
           */
          locationAttempts: gpsAttempts,
          locationFailureCode: gpsFailure,
          termsAccepted: true,
        }),
      });
      if (!secureSubmission.ok) {
        const result = await secureSubmission.json().catch(() => ({}));
        throw new Error(typeof result.error === "string" ? result.error : "Secure application submission failed");
      }

      /*
       * Tell Rabi somebody applied.
       *
       * The request carries the new member's ID token and nothing else: the
       * server reads name, phone and plan from the record it just created, so an
       * alert cannot describe an application that does not exist. `keepalive`
       * keeps it alive across the redirect to the dashboard, and if it is lost
       * anyway the pending queue in /admin still shows this application.
       */
      void requestNewMemberAlert(undefined, { keepalive: true });

      /*
       * No redirect, and no toast.
       *
       * This used to fire a toast and push to the dashboard in the same tick, so
       * the one moment worth remembering went past at the speed of a page load
       * and landed on a pending banner. The screen stays, and the member leaves
       * when she has read it.
       */
      setSubmitted(true);
      onSubmitted();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      // Never leave a half-registered auth account behind: without a users doc
      // the dashboard would be permanently empty for that login.
      if (createdUser) {
        try {
          await deleteUser(createdUser);
        } catch {
          await signOut(auth);
        }
      }
      const message = err instanceof Error ? err.message : "Registration failed";
      addToast(
        message.includes("permission-denied")
          ? "We could not save your profile (Firestore rules blocked the write), so the account was rolled back. Please try again or contact support."
          : message,
        "error"
      );
    } finally {
      setLoading(false);
    }
  };

  /*
   * The success screen replaces the form, it does not sit on top of it.
   *
   * The member's account exists at this point, so every field behind this screen
   * is finished work. Leaving it visible underneath would invite her to edit a
   * name that has already been sent.
   */
  if (submitted) {
    return (
      <div className="rounded-3xl border border-emerald-400/25 bg-white/[0.05] p-6 sm:p-8">
        <SignupSuccess
          firstName={form.firstName.trim()}
          planId={form.plan}
          facts={planFacts(form.plan, customPlans)}
          onContinue={() => router.push("/dashboard")}
        />
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-5 sm:p-8">
      <div className="text-center mb-4">
        <h2
          ref={stepHeadingRef}
          tabIndex={-1}
          className="font-display text-2xl text-white mb-2 outline-none"
        >
          {step === 6 ? "Check it, then send it" : "Join Rabi's Saving Hub"}
        </h2>
        {/*
          The step number below is the only cue that the screen changed, and it is
          announced politely: a reader hears "Step 3 of 5, your documents" rather
          than the whole five screen form being re-read from the top.
        */}
      </div>

      {/*
        Three named chapters over five screens.

        The step number used to live in this header as "Step 3 of 5" beside five
        unlabelled grey segments. It counted for the member but never told her
        what the screen she was on wanted, or what was left after it.
      */}
      <SignupProgress step={step} />

      {/*
        Time to finish, on the screen where the form looks longest.
      */}
      {step === 1 && (
        <p className="mb-4 text-xs leading-relaxed text-emerald-50/75">
          About 5 minutes. Everything after this screen can be done with your phone camera.
        </p>
      )}

      {/*
        Where the plan she tapped on the landing page is restated, in words, above
        the fields rather than inside them.
      */}

      {/* STEP 1 — Legal identity */}
      {step === 1 && (
        <div className="space-y-4">
          {/*
            Tell them before they type, not after they submit.

            The complaint this answers is people finishing a long form and being
            surprised on the last screen. One sentence here, in plain words, and
            the same promise repeated on the card step where the check happens.
          */}
          <div className="flex items-start gap-2 rounded-2xl border border-primary/25 bg-primary/[0.06] p-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p className="text-xs leading-relaxed text-emerald-50/85">
              Write your name exactly as it is on your Ghana Card. We check it against the card you
              photograph next, so a small typo is fine. Rabi confirms anything that does not line up
              instead of turning you away.
            </p>
          </div>

          {/*
            Surname first, because that is the order on the card, the order the
            MRZ prints it in, and the order Ghanaian forms have used for decades.
            First name beside it on one row so the pair reads as a single name.
          */}
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Surname"
              value={form.lastName}
              onChange={(e) => update("lastName", e.target.value)}
              autoComplete="family-name"
              placeholder="Mensah"
              required
            />
            <Input
              label="First name"
              value={form.firstName}
              onChange={(e) => update("firstName", e.target.value)}
              autoComplete="given-name"
              placeholder="Akosua"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Other names (optional)"
              value={form.otherNames ?? ""}
              onChange={(e) => update("otherNames", e.target.value)}
              placeholder="Abena"
            />
            <Input
              label="Previous names (optional)"
              value={form.previousNames ?? ""}
              onChange={(e) => update("previousNames", e.target.value)}
              placeholder="Name before marriage"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Date of birth"
              type="date"
              value={form.dateOfBirth ?? ""}
              onChange={(e) => update("dateOfBirth", normalizeDateOfBirth(e.target.value))}
              autoComplete="bday"
              max={new Date().toISOString().slice(0, 10)}
              error={form.dateOfBirth ? dobProblem ?? undefined : undefined}
              required
            />
            <Select
              label="Sex"
              value={form.sex ?? ""}
              onChange={(e) => update("sex", e.target.value)}
              options={SEX_OPTIONS}
              placeholder="Select"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Nationality"
              value={form.nationality ?? ""}
              onChange={(e) => update("nationality", e.target.value)}
              autoComplete="country-name"
              placeholder="Ghanaian"
              required
            />
            <Select
              label="Region on your card"
              value={form.placeOfIssuance ?? ""}
              onChange={(e) => update("placeOfIssuance", e.target.value)}
              options={GHANA_REGIONS}
              placeholder="Select region"
              required
            />
          </div>

          <Input label="Email" type="email" value={form.email} onChange={(e) => update("email", e.target.value)} required />
          <Input
            label="Phone / MoMo Number"
            type="tel"
            value={form.phone}
            onChange={(e) => update("phone", e.target.value)}
            onBlur={(e) => {
              if (isValidGhanaPhone(e.target.value)) update("phone", normalizeGhanaPhone(e.target.value));
            }}
            placeholder="050 470 1032"
            error={form.phone.length > 3 && !phoneValid ? "Enter a valid Ghana number (e.g. 050 470 1032)." : undefined}
            required
          />
          {/*
            Location is collected on step 4 only, and only through the device's
            location service (with a gated manual fallback after three real
            failures). A free-text "Location" box here is what let anyone type a
            fake area before GPS was ever attempted, so it is gone.
          */}
          <Input
            label="Password (min. 6 characters)"
            type="password"
            value={form.password}
            onChange={(e) => update("password", e.target.value)}
            error={form.password.length > 0 && !passwordValid ? "Password must be at least 6 characters." : undefined}
            required
          />
          <Button onClick={() => goTo(2)} disabled={!identityReady} className="w-full">
            Continue
          </Button>
        </div>
      )}

      {/*
        STEP 2: the plan, on its own screen.

        It used to sit underneath the name, date of birth, sex, region, email,
        phone and password fields, on the same scroll. That mixed two unrelated
        jobs: proving who you are, and choosing what you will pay. A member who
        had just typed nine fields met a grid of amounts with the caret still in
        her password box, and the honest reaction to that is to leave.

        The plan now has a screen. She usually arrives holding one, so it opens
        already answered, already scrolled to her card, one tap from moving on.
      */}
      {step === 2 && (
        <div className="space-y-4">
          <PlanPicker
            value={form.plan}
            onChange={(planId) => update("plan", planId)}
            customPlans={customPlans}
          />

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => goTo(1)} className="flex-1">
              Back
            </Button>
            {/* Disabled until a plan exists, because everything after this point
                is priced from it. The button says why it is waiting. */}
            <Button onClick={() => goTo(3)} disabled={!form.plan} className="flex-[1.4]">
              {form.plan ? "Continue with this plan" : "Pick a plan first"}
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3 — Documents */}
      {step === 3 && (
        <div className="space-y-5">
          {/*
            One note, not three.

            This step used to open with a privacy block and a "your card number is
            read from your photo" block stacked above the uploads, on top of the
            reassurance already given on step one. Three separate grey boxes
            saying similar things is the exact pattern that makes a form feel
            machine-built, and it pushes the first upload below the fold on a
            phone. The fact that matters before uploading is now one sentence.

            No card-number box, either. It used to sit here, formatted as
            GHA-123456789-0, and it was the most-rejected field in the form: nine
            digits copied by eye off a glossy card, and one wrong digit then read
            as fraud. The number comes from the machine-readable zone on the back.
          */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            <p className="text-xs leading-relaxed text-emerald-50/85">
              Nothing to type here. We read your card number from the back of the card and check it
              against your name and date of birth. That check runs on our own servers and your photos
              are never sent to an AI provider. Rabi then reviews every application herself, usually
              within 24 hours.{" "}
              <a href="/privacy" className="text-primary underline">Privacy Policy</a>
            </p>
          </div>

          <ImageUpload
            label="Ghana Card, Front"
            value={form.ghanaCardFront}
            verify="id-front"
            hint="Lay the card flat on a table, all four corners inside the frame, no glare."
            onUpload={(url) => update("ghanaCardFront", url)}
            onFailure={() => setUploadFailures((count) => count + 1)}
            onVerdict={(verdict) => {
              setDocVerdicts((prev) => ({ ...prev, front: verdict }));
              if (verdict) update("ghanaCardOcrResult", JSON.stringify(verdict));
            }}
          />

          <ImageUpload
            label="Ghana Card, Back"
            value={form.ghanaCardBack}
            verify="id-back"
            hint="Flip the card over, the barcode side. Keep the whole card in frame."
            onUpload={(url) => update("ghanaCardBack", url)}
            onFailure={() => setUploadFailures((count) => count + 1)}
            onVerdict={(verdict) => {
              setDocVerdicts((prev) => ({ ...prev, back: verdict }));
            }}
          />

          {/*
            Live camera only. This slot used to be a file picker, and the report
            that started this work used it to upload a photograph of a dog taken
            from a short video. A picker cannot be fixed by screening, because a
            stored file may be anything that has ever existed; a frame from a
            getUserMedia stream at least came from the camera in front of the
            member. A member whose camera will not open is not blocked: Rabi
            reviews them by hand, and the capture mode records why.
          */}
          <SelfieCapture
            label="Passport Photo / Selfie"
            value={form.passportPhoto}
            onUpload={(url, mode: CaptureMode) => {
              update("passportPhoto", url);
              update("captureMode", url ? mode : "");
            }}
            onFailure={() => setUploadFailures((count) => count + 1)}
            onVerdict={(verdict) => {
              setDocVerdicts((prev) => ({ ...prev, selfie: verdict }));
            }}
          />





          {uploadFailures > 0 && !documentsReady && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] p-4">
              <p className="text-sm font-semibold text-amber-200">Photos could not be uploaded</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
                We tried {uploadFailures === 1 ? "once" : `${uploadFailures} times`} and storage refused the file.
                Nothing is wrong with your phone. You can still finish now and send the same photos to Rabi on
                WhatsApp, she will attach them to your application herself.
              </p>
              <label className="mt-3 flex items-start gap-2.5 text-xs text-amber-100">
                <input
                  type="checkbox"
                  checked={sendDocsOnWhatsApp}
                  onChange={(event) => setSendDocsOnWhatsApp(event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/30 bg-black/40 accent-amber-400"
                />
                <span className="min-w-0">
                  I will send my Ghana Card and selfie to Rabi on WhatsApp so she can verify me.
                </span>
              </label>
            </div>
          )}

          <div className="glass-soft rounded-2xl p-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-emerald-50/80">
              Document status
            </p>
            <div className="divide-y divide-white/5">
              {([
                ["Card front", docVerdicts.front, Boolean(form.ghanaCardFront)],
                ["Card back", docVerdicts.back, Boolean(form.ghanaCardBack)],
                ["Selfie", docVerdicts.selfie, Boolean(form.passportPhoto)],
              ] as const).map(([label, verdict, uploaded]) => (
                <div key={label} className="flex items-center justify-between py-1.5">
                  <span className="text-sm text-emerald-50/85">{label}</span>
                  {!uploaded ? (
                    <span className="text-xs text-emerald-50/80">Not uploaded</span>
                  ) : verdict?.status === "verified" ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300">
                      <Check className="h-3 w-3" /> Verified
                    </span>
                  ) : verdict?.status === "rejected" ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-300">
                      <TriangleAlert className="h-3 w-3" /> Rejected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300">
                      <TriangleAlert className="h-3 w-3" /> Admin review
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => goTo(2)} className="flex-1">
              Back
            </Button>
            <Button onClick={() => goTo(4)} disabled={!canStep3} className="flex-1">
              Continue
            </Button>
          </div>
        </div>
      )}

      {/* STEP 4 — Liveness Face Scan */}
      {step === 4 && (
        <div className="space-y-5">
          <div className="text-center">
            <h2 className="font-display text-lg text-white">Optional face scan</h2>
            <p className="mx-auto mt-1 max-w-xs text-sm leading-relaxed text-emerald-50/85">
              This may help Rabi review your application. Browser face checks are not certified liveness or proof of identity; your application stays pending for human review.
            </p>
          </div>

          {/*
            The camera, the WebGL panel and the face model all live inside this
            step, and any of them can fail on a real phone: no camera permission,
            no WebGL2, too many tabs holding a GPU context, a chunk that will not
            download on 3G. Letting that unwind to the app error page threw away a
            form the member had already filled in, so the step degrades to manual
            review instead and the signup keeps moving.
          */}
          <ErrorBoundary
            label="face-scan"
            fallback={(error, reset) => (
              <div className="glass-soft space-y-3 rounded-2xl p-5 text-center">
                <p className="text-sm font-semibold text-white">The camera check could not open on this phone</p>
                <p className="text-xs leading-relaxed text-emerald-50/85">
                  Your documents are safe and nothing is lost. Try again, or let Rabi verify you manually on
                  WhatsApp and finish the rest of the signup right now.
                </p>
                <div className="space-y-2">
                  <Button onClick={reset} variant="secondary" className="w-full">
                    Try the camera again
                  </Button>
                  <Button
                    onClick={() => {
                      setLivenessMode("manual_review");
                      update("faceScanVideo", "");
                      addToast("No problem, Rabi will verify you manually.", "info");
                    }}
                    className="w-full"
                  >
                    Continue with manual review
                  </Button>
                </div>
                <p className="break-words text-xs leading-relaxed text-emerald-50/75">
                  Reason: {error?.message || error?.name || "unknown"}. Send this line to Rabi if it keeps happening.
                </p>
              </div>
            )}
          >
            <FaceScan
              onComplete={handleFaceScanComplete}
              onManualReview={() => {
                setLivenessMode("manual_review");
                update("faceScanVideo", "");
                addToast("No problem, Rabi will verify you manually.", "info");
              }}
            />
          </ErrorBoundary>

          {livenessMode === "manual_review" && (
            <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
              Manual review requested. You can continue, your account stays pending until Rabi confirms
              your identity.
            </p>
          )}

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => goTo(3)} className="flex-1">
              Back
            </Button>
            <Button onClick={() => goTo(5)} disabled={!canScan} className="flex-1">
              Continue
            </Button>
          </div>
        </div>
      )}

      {/* STEP 5 — Location. Never a gate, but never a free text box either. */}
      {step === 5 && (
        <div className="space-y-5">
          <div className="text-center py-6">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 text-primary mb-4">
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </div>
            <h3 className="text-lg font-bold text-white mb-2">Enable Your Location</h3>
            <p className="text-sm text-gray-300 mb-6">
              {showManualArea
                ? "Location could not be read from this phone. You can type your area below."
                : "A GPS pin is how Rabi confirms you are in Ghana. Typing an area only unlocks after three failed attempts."}
            </p>

            {/* No detection has been asked for yet. */}
            {gpsStatus === "idle" && (
              <div className="space-y-3">
                <Button onClick={requestLocation} className="w-full">Detect My Location</Button>
                <p className="text-sm text-emerald-50/85">
                  This asks your phone for a GPS pin. It never types an address for you.
                </p>
              </div>
            )}

            {gpsStatus === "detecting" && (
              <div className="flex flex-col items-center gap-3">
                <svg className="animate-spin h-8 w-8 text-primary" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <p className="text-sm text-gray-300">Finding you. Indoors this can take up to 20 seconds.</p>
                <p className="text-xs font-semibold text-primary">
                  Attempt {attemptNumber} of {attemptLimit}
                </p>
              </div>
            )}

            {gpsStatus === "success" && gpsData && (
              <div
                className={`rounded-xl p-4 text-left border ${
                  gpsData.suspicious
                    ? "bg-amber-500/10 border-amber-400/30"
                    : "bg-emerald-900/20 border-emerald-500/20"
                }`}
              >
                <div className="flex items-center gap-2 mb-2">
                  <svg className={`w-5 h-5 ${gpsData.suspicious ? "text-amber-300" : "text-emerald-400"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={gpsData.suspicious ? "M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" : "M5 13l4 4L19 7"} />
                  </svg>
                  <span className={`text-sm font-semibold ${gpsData.suspicious ? "text-amber-200" : "text-emerald-300"}`}>
                    {gpsData.suspicious ? "Location needs a check" : "Location detected"}
                  </span>
                </div>
                <p className="text-sm text-gray-200">{gpsData.address}</p>
                <p className="mt-1 text-xs text-emerald-50/80">
                  Accurate to about {gpsData.accuracy} m, from {gpsData.source === "gps" ? "GPS" : "your network"}
                </p>
                {gpsData.suspicious && (
                  <p className="text-xs text-amber-200/90 mt-2">
                    We could not confirm this pin is in Ghana. You can continue, and Rabi will check your address.
                  </p>
                )}
                <button
                  type="button"
                  onClick={requestLocation}
                  className="mt-3 text-xs text-gray-300 underline underline-offset-4 hover:text-white"
                >
                  Detect again
                </button>
              </div>
            )}

            {(gpsStatus === "denied" || gpsStatus === "unavailable") && (
              <div className="bg-amber-500/10 border border-amber-400/30 rounded-xl p-4 text-left">
                <p className="text-sm text-amber-100">
                  {gpsError || "We could not get your exact GPS location. You can proceed, but Rabi may ask for your address later."}
                </p>
                {gpsFailure === "denied" && (
                  <p className="text-xs text-amber-200/90 mt-2">
                    Tap the lock icon next to the address bar, set Location to Allow, then try again.
                  </p>
                )}
                <p className="mt-3 text-xs font-semibold text-amber-200">
                  Attempt {gpsAttempts} of {attemptLimit} used
                  {attemptsRemaining > 0
                    ? `, ${attemptsRemaining} ${attemptsRemaining === 1 ? "attempt" : "attempts"} left before you can type your area.`
                    : "."}
                </p>
                <Button variant="secondary" onClick={requestLocation} className="w-full mt-3">
                  {attemptsRemaining > 0 ? `Try Again (Attempt ${attemptNumber + 1} of ${attemptLimit})` : "Try Again"}
                </Button>
              </div>
            )}

            {/* The attempt meter is always visible, so nobody wonders when the box appears. */}
            <div className="mt-5" aria-hidden={gpsStatus === "success" ? true : undefined}>
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-[0.14em] text-emerald-50/80">
                <span>Location attempts</span>
                <span>{Math.min(gpsAttempts, attemptLimit)} of {attemptLimit}</span>
              </div>
              <div className="mt-1.5 flex gap-1.5">
                {Array.from({ length: attemptLimit }).map((_, index) => (
                  <span
                    key={index}
                    className={`h-1 flex-1 rounded-full transition-colors ${
                      gpsStatus === "success"
                        ? "bg-emerald-400"
                        : index < gpsAttempts
                          ? "bg-amber-400"
                          : "bg-white/10"
                    }`}
                  />
                ))}
              </div>
              <p className="mt-1.5 text-xs text-emerald-50/80" role="status" aria-live="polite">
                {gpsStatus === "success"
                  ? "Location confirmed by this device."
                  : showManualArea
                    ? "Manual entry is unlocked."
                    : `Typing your area unlocks after ${attemptLimit} failed attempts.`}
              </p>
            </div>
          </div>

          {showManualArea ? (
            <div className="glass-soft rounded-2xl p-4 text-left">
              <p className="mb-3 text-sm text-amber-100">
                We could not detect your location. Please type your area below.
              </p>
              <label
                htmlFor="signup-area"
                className="block text-xs font-semibold uppercase tracking-widest text-gray-300 mb-2"
              >
                Your area
              </label>
              <input
                id="signup-area"
                value={form.location}
                onChange={(e) => update("location", e.target.value)}
                placeholder="e.g. Kpormetey, Accra"
                autoComplete="address-level2"
                className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white placeholder:text-gray-400 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              />
              <p className="mt-2 text-xs text-emerald-50/80">
                Rabi reads this herself, so spell it the way a neighbour would say it. It is recorded as typed by you, not as a GPS pin.
              </p>
            </div>
          ) : null}

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => goTo(4)} className="flex-1">Back</Button>
            <Button onClick={() => goTo(6)} className="flex-1">Continue</Button>
          </div>
        </div>
      )}

      {/* STEP 6 — Confirmation */}
      {step === 6 && (
        <div className="space-y-5">
          {/*
            What she actually finished, before the summary of what she typed.

            Three named chapters with ticks is the goal-gradient payoff: the end
            of a forty question form should look like a finished list, not like
            another card of small grey labels.
          */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">
              Your progress
            </p>
            <ChapterChecklist step={step} />
          </div>

          <dl className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
            {[
              ["Name", `${form.firstName} ${form.lastName}`.trim()],
              ["Email", form.email],
              ["Phone", form.phone],
              ["Plan", getPlanLabel(form.plan, customPlans)],
              ["Location", gpsData?.address || form.location || "To be confirmed"],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4">
                <dt className="text-emerald-50/75">{label}</dt>
                <dd className="text-right font-medium text-white">{value}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 border-t border-white/10 pt-2">
              <dt className="text-emerald-50/75">Documents</dt>
              <dd className="text-right font-medium text-emerald-300">3 sent for review</dd>
            </div>
          </dl>

          <div className="bg-[#051A10]/60 border border-[#065F46] rounded-xl p-5 mt-4">
            <h3 className="text-white font-bold mb-2">One quick check</h3>
            <p className="mb-3 text-sm text-emerald-50/85">
              This stops automated signups. Answer the sum to send your application.
            </p>
            <div className="flex items-center gap-3">
              <span className="text-xl font-bold font-display text-primary">{captchaQuestion || "…"} = </span>
              <input
                ref={mathInputRef}
                type="number"
                inputMode="numeric"
                value={mathAns}
                aria-label="Answer to the verification question"
                aria-invalid={mathError ? true : undefined}
                aria-describedby={mathError ? "math-error" : undefined}
                onChange={(e) => {
                  setMathAns(e.target.value);
                  if (mathError) setMathError(null);
                }}
                className={`w-24 px-3 py-2 bg-[#020c06] border rounded-lg text-white font-bold focus:outline-none focus-visible:ring-2 transition-colors ${
                  mathError
                    ? "border-red-500/70 focus:border-red-400 focus-visible:ring-red-400/60"
                    : "border-[#065F46] focus:border-primary focus-visible:ring-primary/50"
                }`}
                placeholder="?"
              />
            </div>
            {mathError && (
              <p id="math-error" role="alert" className="mt-2 flex items-start gap-1.5 text-sm font-medium text-red-400">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {mathError}
              </p>
            )}
          </div>

          <label className="flex items-start gap-4 cursor-pointer mt-4 bg-primary/5 p-4 rounded-xl border border-primary/20">
            <input type="checkbox" id="terms" className="mt-1 accent-primary w-5 h-5 flex-shrink-0" required checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} />
            <span className="text-sm text-gray-300 leading-relaxed">
              I, <strong className="text-primary tracking-wide text-base">{form.firstName || "[Name]"} {form.lastName || ""}</strong>, agree to join Rabi&apos;s Saving Hub and abide by the Susu rules. I understand the non-refundable fund policy, and acknowledge that my submitted documents may be processed by screening providers as described in the <a href="/privacy" className="text-primary underline">Privacy Policy</a>.
            </span>
          </label>

          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => goTo(4)} className="flex-1">Back</Button>
            <Button
              onClick={handleSubmit}
              loading={loading}
              disabled={!isFirebaseConfigured}
              className="flex-[1.4]"
            >
              Send to Rabi
            </Button>
          </div>
        </div>
      )}

      <p className="mt-6 text-center text-sm text-emerald-50/80">
        Already have an account?{" "}
        <button onClick={onSwitch} className="cursor-pointer text-emerald-300 underline-offset-4 hover:underline">
          Sign in
        </button>
      </p>
    </div>
  );
}
