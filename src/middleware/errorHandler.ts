import type { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";

export class ApiError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, _res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let statusCode = 500;
  let message = "Internal server error";

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err instanceof multer.MulterError) {
    statusCode = 400;
    message = err.code === "LIMIT_FILE_SIZE" ? "Image must be 2 MB or smaller" : err.message;
  } else if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
    // Errors from body parsing, such as malformed JSON or a body that is too large.
    statusCode = err.status;
    message = err.type === "entity.parse.failed" ? "Request body is not valid JSON" : "Invalid request";
  }

  if (statusCode === 500) console.error(err);
  res.status(statusCode).json({ success: false, message });
};
