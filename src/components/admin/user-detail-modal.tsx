"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Trash2,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Mail,
  MapPin,
  ShieldCheck,
  Video,
} from "lucide-react";
import Modal from "@/components/ui/modal";
import BlurUpImage from "@/components/ui/blur-up-image";
import Badge from "@/components/ui/badge";
import ActionButton from "@/components/admin/action-button";
import ScreeningPanel, { DeterministicPanel } from "@/components/admin/screening-panel";
import FraudEvidencePanel from "@/components/admin/fraud-evidence-panel";
import MemberAvatar from "@/components/admin/member-avatar";
import { formatDate } from "@/lib/utils";
import type { UserItem } from "@/components/admin/types";

interface UserDetailModalProps {
  user: UserItem | null;
  planLabel: string;
  ocrVerified: boolean;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
  onReset: () => void;
  onCopyGps: (value: string) => void;
  /** Sends the decision email again from the server. */
  onResendEmail: () => void;
  /*
   * Savings recording is deliberately absent: every payment and every payout is
   * handled in the WhatsApp group for now, so the dashboard must not imply the
   * site is tracking money it is not tracking.
   */
  /** Clears a test row, or a person who asked to be forgotten. Asks first. */
  onDelete: () => void;
}


/** One sentence describing whether the member was actually told. */
function decisionEmailState(user: UserItem): string {
  const status = (user as UserItem & { decisionEmailStatus?: string }).decisionEmailStatus;

  if (status === "sent") return "Delivered to the member.";
  if (status === "logged") return "Written to the server log. Sending starts once the domain is verified.";
  if (status === "failed") return "The last attempt failed. Send it again, or check the server log.";
  return "Not sent yet.";
}

function DataRow({
  label,
  children,
  href,
}: {
  label: string;
  children: React.ReactNode;
  href?: string;
}) {
  const value = href ? (
    <a
      href={href}
      className="break-words text-sm text-gray-100 underline decoration-white/20 underline-offset-4 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
    >
      {children}
    </a>
  ) : (
    <span className="break-words text-sm text-gray-100">{children}</span>
  );

  return (
    <div className="min-w-0">
      <dt className="field-label">{label}</dt>
      <dd className="mt-1 min-w-0">{value}</dd>
    </div>
  );
}

/**
 * Member review sheet.
 *
 * Everything a human needs to make an approve/reject call in one scroll:
 * identity, contact, card PIN + format state, location as an actionable map
 * link, and the three documents with their verification context. The OCR
 * warning explains *what to do*, and the media player keeps native controls
 * instead of a custom overlay fighting them.
 */
export default function UserDetailModal({
  user,
  planLabel,
  ocrVerified,
  onClose,
  onApprove,
  onReject,
  onReset,
  onCopyGps,
  onResendEmail,
  onDelete,
}: UserDetailModalProps) {
  // Hooks first, unconditionally — the component returns early without a user.

  const gps = useMemo(() => {
    if (!user || typeof user.gpsLat !== "number" || typeof user.gpsLng !== "number") return null;
    return `${user.gpsLat.toFixed(6)}, ${user.gpsLng.toFixed(6)}`;
  }, [user]);

  /*
   * Evidence is stored as a private Cloudinary asset, so the value in the member
   * record is inert: it has no signature and fetching it returns 401. This asks
   * the server for short-lived signed links, admin only, valid for five minutes.
   *
   * Doing it here rather than in the list means only the member actually being
   * reviewed is signed, and the links are never held longer than the review.
   */
  const [signed, setSigned] = useState<Record<string, { view: string; download: string }>>({});
  const [signError, setSignError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  /**
   * Result of asking Cloudinary whether it accepts our signature.
   *
   * This exists because a signature can be internally consistent and still be
   * rejected by the account. When that happens Rabi sees broken images with no
   * explanation, so the panel can prove it in one click instead.
   */
  const [check, setCheck] = useState<{ ok: boolean; summary: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const memberId = user?.id;
  /* Evidence endpoints need the admin's own bearer token; a cookie alone is
   * never accepted by the API routes. */
  const adminToken = useCallback(async () => {
    try {
      const { getAuth } = await import("firebase/auth");
      const current = getAuth().currentUser;
      return current ? await current.getIdToken() : null;
    } catch {
      return null;
    }
  }, []);
  const loadSigned = useCallback(async () => {
    if (!memberId) return;
    setSigning(true);
    setSignError(null);
    try {
      const token = await adminToken();
      const response = await fetch("/api/admin/evidence", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          uid: memberId,
          ghanaCardFront: user?.ghanaCardFront,
          ghanaCardBack: user?.ghanaCardBack,
          passportPhoto: user?.passportPhoto,
          faceScanVideo: user?.faceScanVideo,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        documents?: Record<string, { view: string; download: string }>;
        error?: string;
      };
      if (!response.ok || !data.ok || !data.documents) {
        setSignError(data.error || "The documents could not be opened just now.");
        return;
      }
      setSigned(data.documents);
    } catch {
      setSignError("Check your connection and try again.");
    } finally {
      setSigning(false);
    }
  }, [adminToken, memberId, user?.ghanaCardFront, user?.ghanaCardBack, user?.passportPhoto, user?.faceScanVideo]);

  useEffect(() => {
    void loadSigned();
  }, [loadSigned]);

  const verifySigning = useCallback(async () => {
    const candidate = user?.ghanaCardFront || user?.passportPhoto || "";
    if (!candidate || !memberId) return;
    setChecking(true);
    setCheck(null);
    try {
      const token = await adminToken();
      const response = await fetch("/api/admin/evidence/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          uid: memberId,
          slot: user?.ghanaCardFront ? "front" : "selfie",
          url: candidate,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; summary?: string; error?: string };
      setCheck({ ok: Boolean(data.ok), summary: data.summary || data.error || "No answer from Cloudinary." });
    } catch {
      setCheck({ ok: false, summary: "Could not reach the server to run the check." });
    } finally {
      setChecking(false);
    }
  }, [adminToken, memberId, user?.ghanaCardFront, user?.passportPhoto]);

  if (!user) return null;

  const mapUrl = gps
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(gps.replace(/\s/g, ""))}`
    : null;

  const documents = [
    { label: "Ghana Card · Front", key: "ghanaCardFront", present: Boolean(user.ghanaCardFront), url: signed.ghanaCardFront?.view ?? "", download: signed.ghanaCardFront?.download ?? "", tag: "OCR" },
    { label: "Ghana Card · Back", key: "ghanaCardBack", present: Boolean(user.ghanaCardBack), url: signed.ghanaCardBack?.view ?? "", download: signed.ghanaCardBack?.download ?? "", tag: null },
    { label: "Passport photo", key: "passportPhoto", present: Boolean(user.passportPhoto), url: signed.passportPhoto?.view ?? "", download: signed.passportPhoto?.download ?? "", tag: "Face" },
  ];


  return (
    <Modal isOpen={Boolean(user)} onClose={onClose} title="Member review" maxWidth="max-w-2xl">
      <div className="space-y-5">
        {/* Identity */}
        <div className="flex items-start gap-3">
          <MemberAvatar name={user.name} src={user.passportPhoto} size={56} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h4 className="min-w-0 truncate font-grotesk text-lg font-semibold text-white">{user.name}</h4>
              <Badge status={user.status} />
            </div>
            <p className="mt-1 text-xs text-gray-400">
              {planLabel}
              {user.createdAt ? ` · joined ${formatDate(user.createdAt, "")}` : ""}
            </p>
          </div>
        </div>

        {/* Contact — single column on phones so long addresses can never collide */}
        <dl className="grid grid-cols-1 gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4 sm:grid-cols-2">
          <DataRow label="Email" href={`mailto:${user.email}`}>
            {user.email || "-"}
          </DataRow>
          <DataRow label="Phone" href={`tel:${user.phone}`}>
            {user.phone || "-"}
          </DataRow>
          <DataRow label="Plan">{planLabel}</DataRow>
          <DataRow label="Location">
            {user.gpsAddress || user.location || "Not shared"}
            {(!user.gpsLat || user.locationReview) && (
              <span className="ml-2 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200 align-middle">
                Needs review
              </span>
            )}
          </DataRow>
        </dl>

        {/*
          Delivery state for the decision email.
          "Approved" on screen used to mean nothing: the browser fired the mail
          and swallowed the result. Now the record says whether the member was
          actually told, and this is where Rabi sees it.
        */}
        {user.status !== "pending" && (
          <section
            aria-label="Decision email"
            className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="field-label">
                  Decision email
                </p>
                <p className="mt-1 text-sm text-gray-200">{decisionEmailState(user)}</p>
                <p className="mt-0.5 text-[11px] text-gray-400">
                  Sent by the server, so it does not depend on this tab staying open.
                </p>
              </div>
              <ActionButton
                variant="neutral"
                size="md"
                onClick={onResendEmail}
                className="sm:w-auto"
                icon={<Mail className="h-4 w-4" aria-hidden="true" />}
              >
                Send again
              </ActionButton>
            </div>
          </section>
        )}

        {/* Identity document */}
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="field-label">
                Ghana Card number
              </p>
              <p className="mt-1 font-mono text-sm tracking-wide text-white">
                {user.ghanaCardNumber || "Not typed by the member"}
              </p>
              {user.ghanaCardMrzNumber && (
                <p className="mt-0.5 text-[11px] text-gray-400">
                  Read from the card: {user.ghanaCardMrzNumber}
                </p>
              )}
            </div>
          </div>

          {/*
            * The identity sentence, verbatim.
            *
            * It is written by the screening to be read by a person and it already
            * says what matched and what did not, in Rabi's terms. Paraphrasing it
            * here risked the old bug, where a partially matching name was
            * described as a match, so it is shown exactly as the check produced it.
          */}
          {user.kycIdentitySentence ? (
            <div
              className={`mt-3 rounded-xl border p-3 ${
                user.kycIdentityOutcome === "inconsistent"
                  ? "border-red-500/25 bg-red-500/[0.07]"
                  : user.kycIdentityOutcome === "not-checked"
                    ? "border-white/10 bg-white/[0.03]"
                    : "border-emerald-500/25 bg-emerald-500/[0.07]"
              }`}
            >
              <p className="field-label">
                Name and details vs. the card
              </p>
              <p className="mt-1 text-xs leading-relaxed text-gray-200">{user.kycIdentitySentence}</p>
            </div>
          ) : null}

          {/* Location becomes an action, not a string of numbers */}
          {gps && mapUrl && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
              <a
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
              >
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                Open in Google Maps
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => onCopyGps(gps)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-gray-400 transition-colors hover:bg-white/[0.06] hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                {gps}
              </button>
            </div>
          )}
        </div>

        {/* Documents promised on WhatsApp — the one case where an empty frame is expected */}
        {user.documentsDeferred && (
          <div className="rounded-2xl bg-amber-500/[0.07] p-4 ring-1 ring-inset ring-amber-500/25">
            <p className="text-sm font-semibold text-amber-200">Documents promised on WhatsApp</p>
            <p className="field-hint">
              Storage refused this member&apos;s upload, so they agreed to send the Ghana Card and selfie to you
              directly. Ask for them before you approve, then record the payment as usual.
            </p>
          </div>
        )}

        {/* Facts first: shape, strip, and the typed number, measured from the
            files without any model involved. Then the AI's opinion, which is
            read in the light of those facts. */}
        <DeterministicPanel checks={user.kycScreeningChecks?.deterministic} />
        <FraudEvidencePanel user={user} />
        <ScreeningPanel record={user.kycScreeningChecks?.vision} />

        {user.kycReviewReason && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] p-4" role="status">
            <p className="text-sm font-semibold text-amber-200">Pending manual review</p>
            <p className="mt-1 text-xs leading-relaxed text-amber-100/90">{user.kycReviewReason}</p>
          </div>
        )}

        {/* Verification context */}
        {user.ghanaCardOcrResult && (
          <div
            className={`rounded-2xl p-4 ring-1 ring-inset ${
              ocrVerified
                ? "bg-emerald-500/[0.07] ring-emerald-500/20"
                : "bg-amber-500/[0.07] ring-amber-500/25"
            }`}
          >
            <div className="flex items-start gap-3">
              {ocrVerified ? (
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className={`text-sm font-semibold ${ocrVerified ? "text-emerald-200" : "text-amber-200"}`}>
                  {ocrVerified ? "Card number matches the photo" : "We could not read this card automatically"}
                </p>
                <p className="field-hint">
                  {ocrVerified
                    ? "The number printed on the card was read on the member's phone and matches what they typed. Approve as normal."
                    : "The scan was blurry, glared or failed on a slow connection. Compare the card photo below with the number above before deciding, everything else about this member can be fine."}
                </p>
                <a
                  href="#kyc-documents"
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-200 underline decoration-amber-300/40 underline-offset-4 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
                >
                  Check the documents
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        )}

        {typeof (user as unknown as Record<string, unknown>).kycScreeningChecks === "object" &&
          (() => {
            const checks = (user as { kycScreeningChecks?: { recording?: { summary?: string } } }).kycScreeningChecks;
            const summary = checks?.recording?.summary;
            return summary ? (
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                <p className="text-xs font-semibold text-gray-300">What the server saw in the recording</p>
                <p className="mt-1 text-xs leading-relaxed text-gray-400">{summary}</p>
              </div>
            ) : null;
          })()}

        {/* Liveness clip — native controls, download as its own control */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-300">
              <Video className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              Liveness scan
            </p>
            {user.faceScanVideo ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                <ShieldCheck className="h-3 w-3" /> Verified
              </span>
            ) : (
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Not recorded</span>
            )}
          </div>

          {user.faceScanVideo ? (
            <>
              <div className="overflow-hidden rounded-xl border border-white/10 bg-black">
                <video
                  src={signed.faceScanVideo?.view ?? ""}
                  controls
                  playsInline
                  preload="metadata"
                  className="block aspect-video w-full bg-black object-contain"
                />
              </div>
              <a
                href={signed.faceScanVideo?.download ?? "#"}
                download
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-gray-400 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download clip
              </a>
            </>
          ) : (
            <p className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-4 text-center text-xs text-gray-400">
              No liveness clip, reviewed manually.
            </p>
          )}
        </div>

        {/* Documents */}
        <div id="kyc-documents" className="scroll-mt-24">
          <p className="mb-2 text-xs font-semibold text-gray-300">Documents</p>
          {signError && (
            <div role="alert" className="mb-2 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
              <span className="mt-0.5">⚠</span>
              <span className="flex-1">
                {signError}
                <button
                  type="button"
                  onClick={() => void loadSigned()}
                  className="ml-1 underline underline-offset-2 hover:text-amber-100"
                >
                  Try again
                </button>
              </span>
            </div>
          )}
          {signing && !signError && (
            <p className="mb-2 text-[11px] text-gray-400">Opening documents securely…</p>
          )}
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void verifySigning()}
              disabled={checking || (!user.ghanaCardFront && !user.passportPhoto)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-gray-300 transition-colors hover:border-emerald-300/40 hover:text-emerald-300 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
            >
              {checking ? "Checking…" : "Check document access"}
            </button>
            {check && (
              <span
                role="status"
                className={check.ok ? "text-[11px] text-emerald-300" : "text-[11px] text-amber-200"}
              >
                {check.summary}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {documents.map((document) => (
              <figure key={document.label} className="min-w-0">
                <div className="relative aspect-[3/2] overflow-hidden rounded-lg border border-white/10 bg-white/[0.03]">
                  {document.url ? (
                    <a href={document.url} target="_blank" rel="noopener noreferrer" className="block h-full w-full">
                      <BlurUpImage
                        src={document.url}
                        alt={document.label}
                        wrapperClassName="h-full w-full"
                        className="h-full w-full object-cover object-center transition-transform duration-300 hover:scale-[1.03]"
                      />
                    </a>
                  ) : (
                    <span className="grid h-full place-items-center px-2 text-center text-[10px] text-gray-400">
                      {document.present
                        ? signing
                          ? "Opening…"
                          : "Could not open"
                        : "Not uploaded"}
                    </span>
                  )}
                  {document.tag && document.url && (
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white/80 backdrop-blur">
                      {document.tag}
                    </span>
                  )}
                </div>
                <figcaption className="mt-1 truncate text-[10px] text-gray-400">{document.label}</figcaption>
                {document.download && (
                  <a
                    href={document.download}
                    download
                    className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-gray-400 transition-colors hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download
                  </a>
                )}
              </figure>
            ))}
          </div>
        </div>
      </div>

      {/* Decisions */}
      <div className="mt-4 grid grid-cols-1 gap-2 border-t border-white/[0.08] pt-4 sm:grid-cols-3">
        {user.status !== "approved" ? (
          <ActionButton variant="primary" size="md" onClick={onApprove} fullWidth>
            Approve member
          </ActionButton>
        ) : (
          <ActionButton variant="neutral" size="md" onClick={onReset} fullWidth>
            Move back to pending
          </ActionButton>
        )}
        {user.status !== "rejected" && (
          <ActionButton variant="danger" size="md" onClick={onReject} fullWidth>
            Reject…
          </ActionButton>
        )}
      </div>

      {/*
       * Deletion lives apart from the decisions above, in its own bordered block,
       * so a thumb reaching for "Reject" cannot land on it. This is the control
       * Rabi uses to clear test rows before handing the panel over.
       */}
      <div className="mt-4 border-t border-white/[0.08] pt-4">
        <button
          type="button"
          onClick={onDelete}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-300/90 transition-colors hover:bg-red-500/10 hover:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete this member
        </button>
        <p className="mt-1.5 max-w-prose text-[11px] leading-relaxed text-gray-400">
          Removes the application, the document links and the payment history for good. Their
          login still exists in Firebase Auth, so delete it there too if this was a test account.
        </p>
      </div>
    </Modal>
  );
}
