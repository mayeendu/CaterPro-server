import nodemailer, { type Transporter } from "nodemailer";
import { clientUrl, env } from "../config/env.js";

export interface EmailContent {
  to: string;
  subject: string;
  greeting: string;
  lines: string[];
  action?: { label: string; path: string };
}

let transporter: Transporter | null | undefined;

function getTransporter(): Transporter | null {
  if (transporter !== undefined) return transporter;
  if (!env.smtpHost) {
    console.info("Email notifications are off: SMTP_HOST is not set");
    transporter = null;
    return null;
  }
  transporter = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
  });
  return transporter;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// A plain, table-based layout that renders in common mail apps. Every value is escaped.
function renderHtml({ greeting, lines, action }: EmailContent) {
  const button = action
    ? `<p style="margin:28px 0 8px"><a href="${escapeHtml(clientUrl + action.path)}" style="background:#1f4d3a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;font-weight:600">${escapeHtml(action.label)}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#fafaf7;font-family:Arial,Helvetica,sans-serif;color:#18231f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5ece7;border-radius:12px">
<tr><td style="padding:24px 28px;border-bottom:1px solid #e5ece7;font-family:Georgia,serif;font-size:22px;color:#1f4d3a">CaterPro</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.6">
<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>
${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l)}</p>`).join("\n")}
${button}
</td></tr>
<tr><td style="padding:18px 28px;border-top:1px solid #e5ece7;font-size:12px;color:#5d6b65">You're receiving this because you have a CaterPro account. Updates also appear in your dashboard.</td></tr>
</table></td></tr></table></body></html>`;
}

function renderText({ greeting, lines, action }: EmailContent) {
  return [greeting, "", ...lines, ...(action ? ["", `${action.label}: ${clientUrl}${action.path}`] : []), "", "CaterPro"].join("\n");
}

// Sends one email. Failures are logged, never thrown: the action that triggered it has already succeeded.
export async function sendEmail(content: EmailContent): Promise<boolean> {
  const t = getTransporter();
  if (!t) return false;
  try {
    await t.sendMail({ from: env.mailFrom, to: content.to, subject: content.subject, text: renderText(content), html: renderHtml(content) });
    return true;
  } catch (err) {
    console.error(`Failed to send "${content.subject}" email`, err);
    return false;
  }
}
