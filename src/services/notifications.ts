import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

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
  | "contact_message";

export interface NewNotification {
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

// Saves in-app notifications. A failure here must never undo the action that caused it.
export async function notify(userIds: (ObjectId | string)[], notification: NewNotification) {
  if (userIds.length === 0) return;
  const now = new Date();
  try {
    await getDB()
      .collection("notifications")
      .insertMany(
        userIds.map((id) => ({
          userId: typeof id === "string" ? new ObjectId(id) : id,
          ...notification,
          link: notification.link ?? null,
          read: false,
          createdAt: now,
        }))
      );
  } catch (err) {
    console.error("Failed to save notification", err);
  }
}
