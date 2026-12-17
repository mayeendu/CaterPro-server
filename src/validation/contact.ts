import { z } from "zod";

export const CONTACT_TOPICS = ["general", "booking", "partner", "feedback"] as const;

export const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(60, "Name must be at most 60 characters"),
  email: z.email("Enter a valid email address").trim().toLowerCase().max(120),
  phone: z.union([z.literal(""), z.string().trim().regex(/^\+?[0-9\s-]{7,15}$/, "Enter a valid phone number")]).optional(),
  topic: z.enum(CONTACT_TOPICS, { error: "Pick a topic" }),
  message: z.string().trim().min(10, "Your message should be at least 10 characters").max(2000, "Keep your message under 2000 characters"),
});
