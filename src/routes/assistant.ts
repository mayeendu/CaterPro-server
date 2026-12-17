import { Router } from "express";
import { ApiError as GeminiError } from "@google/genai";
import { ApiError } from "../middleware/errorHandler.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { askAssistant, getGenAI } from "../services/assistant.js";
import { parse } from "../utils/validate.js";
import { chatSchema, MAX_HISTORY } from "../validation/assistant.js";

const router = Router();

// Open to everyone, so visitors can ask before signing up. The Gemini key never leaves the server.
router.post(
  "/chat",
  rateLimit({ windowMs: 10 * 60_000, max: 30, message: "You've sent a lot of messages. Please wait a few minutes and try again." }),
  async (req, res) => {
    const ai = getGenAI();
    if (!ai) throw new ApiError(503, "The assistant isn't available right now. You can still browse packages and book.");
    const { messages } = parse(chatSchema, req.body);
    const history = messages.slice(-MAX_HISTORY);
    // Gemini expects the conversation to start with the user.
    while (history.length && history[0].role !== "user") history.shift();

    try {
      const answer = await askAssistant(ai, history);
      if (!answer.text) throw new ApiError(502, "The assistant didn't have an answer. Try asking in a different way.");
      res.json({ success: true, data: answer });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const status = err instanceof GeminiError ? err.status : 0;
      console.error("Assistant error:", status, err instanceof Error ? err.message.slice(0, 300) : err);
      if (status === 429) throw new ApiError(503, "The assistant is busy. Please try again in a minute.");
      throw new ApiError(502, "The assistant couldn't answer right now. Please try again.");
    }
  }
);

export default router;
