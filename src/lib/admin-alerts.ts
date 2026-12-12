/**
 * The alert that reaches Rabi when an application arrives.
 *
 * Reliability model: an `alerts` document is created INSIDE the same
 * transaction that creates the application. Whatever happens to email, WhatsApp
 * or the network afterwards, the alert exists and the admin queue can show it
 * as "not yet delivered". Delivery is then attempted immediately and stamped
 * on the alert row; anything unsent is swept up by the admin's missed-alert
 * control. No application can exist without an alert row beside it.
 */
import "server-only";
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";

export interface AlertPayload {
  uid: string;
  name: string;
  phone: string;
  plan: string;
  submittedAtIso: string;
}

export function createAlertInTransaction(
  transaction: Transaction,
  db: Firestore,
  alertId: string,
  payload: AlertPayload
) {
  transaction.create(db.collection("alerts").doc(alertId), {
    type: "new-member",
    uid: payload.uid,
    name: payload.name,
    phone: payload.phone,
    plan: payload.plan,
    status: "pending",
    createdAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Best-effort delivery to the owner mailboxes. It never throws: the caller has
 * already saved the application, and a delivery failure must not undo that.
 * The outcome is written to the alert row either way.
 */
export async function deliverAlert(db: Firestore, alertId: string, payload: AlertPayload): Promise<void> {
  const ref = db.collection("alerts").doc(alertId);
  try {
    const { sendMail } = await import("@/lib/mailer");
    const recipients = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.includes("@"))
      .slice(0, 8);
    const subject = `New application: ${payload.name} (${payload.plan})`;
    const body = [
      `${payload.name} just applied for ${payload.plan}.`,
      `Phone: ${payload.phone}`,
      `Submitted: ${payload.submittedAtIso}`,
      "",
      "Open the admin console to review the documents and approve or reject:",
      process.env.NEXT_PUBLIC_SITE_URL ? `${process.env.NEXT_PUBLIC_SITE_URL}/admin` : "/admin",
    ].join("\n");
    if (recipients.length === 0) {
      await ref.update({ status: "pending", warning: "no-admin-emails-configured", deliveredAt: FieldValue.serverTimestamp() });
      return;
    }
    const result = await sendMail({
      to: recipients,
      subject,
      text: body,
      html: `<p>${body.split("\n").join("</p><p>")}</p>`,
      tag: "new-member",
    });
    await ref.update({
      status: result.ok ? "delivered" : "pending",
      ...(result.ok ? {} : { warning: result.error ? "delivery-failed" : "delivery-unconfirmed" }),
      deliveredAt: FieldValue.serverTimestamp(),
    });
  } catch {
    try {
      await ref.update({ status: "pending", warning: "delivery-failed" });
    } catch {
      /* the sweep will pick it up; never throw from an alert */
    }
  }
}
