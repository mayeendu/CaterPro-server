import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { sendEmail } from "./email.js";

export type NotificationType =
  | "booking_requested"
  | "booking_submitted"
  | "booking_confirmed"
  | "booking_rejected"
  | "booking_cancelled"
  | "booking_progress"
  | "booking_completed"
  | "payment_success"
  | "payment_received"
  | "payment_refunded"
  | "role_changed"
  | "review_received"
  | "contact_message"
  | "booking_issue_reported"
  | "booking_issue_resolved";

export interface NewNotification {
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

// Also send the notification by email: subject, extra lines under the message, and the button label.
export interface EmailOptions {
  subject: string;
  lines?: string[];
  actionLabel?: string;
}

const toId = (id: ObjectId | string) => (typeof id === "string" ? new ObjectId(id) : id);

// Saves in-app notifications. A failure here must never undo the action that caused it.
export async function notify(userIds: (ObjectId | string)[], notification: NewNotification, email?: EmailOptions) {
  if (userIds.length === 0) return;
  const now = new Date();
  try {
    await getDB()
      .collection("notifications")
      .insertMany(
        userIds.map((id) => ({
          userId: toId(id),
          ...notification,
          link: notification.link ?? null,
          read: false,
          createdAt: now,
        }))
      );
  } catch (err) {
    console.error("Failed to save notification", err);
  }
  if (!email) return;
  // Locally and on long-running hosts, emails go out in the background so a slow mail server never delays the
  // response. Serverless functions may be paused once they answer, so there the email is sent first.
  const sending = emailUsers(userIds.map(toId), notification, email);
  if (process.env.VERCEL) await sending;
}

export async function emailUsers(userIds: ObjectId[], notification: NewNotification, email: EmailOptions) {
  try {
    const users = await getDB()
      .collection("user")
      .find({ _id: { $in: userIds }, status: { $ne: "inactive" } }, { projection: { name: 1, email: 1 } })
      .toArray();
    await Promise.all(
      users.map((u) =>
        sendEmail({
          to: u.email,
          subject: email.subject,
          greeting: `Hi ${String(u.name ?? "").split(" ")[0] || "there"},`,
          lines: [notification.message, ...(email.lines ?? [])],
          action: notification.link ? { label: email.actionLabel ?? "Open in CaterPro", path: notification.link } : undefined,
        })
      )
    );
  } catch (err) {
    console.error("Failed to send notification emails", err);
  }
}
