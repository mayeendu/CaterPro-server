import { z } from "zod";

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_HISTORY = 12;

export const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().trim().min(1, "Message can't be empty").max(4000),
      })
    )
    .min(1, "Send a message")
    .max(40)
    .refine((m) => m.at(-1)?.role === "user", "The last message must be from you")
    .refine((m) => (m.at(-1)?.text.length ?? 0) <= MAX_MESSAGE_LENGTH, `Keep your message under ${MAX_MESSAGE_LENGTH} characters`),
});
