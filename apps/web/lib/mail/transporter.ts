import nodemailer from "nodemailer";

export interface MailSender {
  sendMail(options: {
    from: string;
    replyTo?: string;
    to: string;
    subject: string;
    html: string;
    text?: string;
  }): Promise<{ messageId?: string }>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

function createDefaultTransporter(): MailSender {
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true"
      : port === 465;

  const hasAuth = Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "127.0.0.1",
    port,
    secure,
    ...(hasAuth
      ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }
      : {}),
    connectionTimeout: DEFAULT_TIMEOUT_MS,
    greetingTimeout: DEFAULT_TIMEOUT_MS,
    socketTimeout: DEFAULT_TIMEOUT_MS,
  });
}

let customTransporter: MailSender | null = null;

export function setMailTransporterForTesting(sender: MailSender | null): void {
  customTransporter = sender;
}

export async function sendTransactionalEmail(
  to: string,
  subject: string,
  htmlContent: string,
  textContent?: string
): Promise<boolean> {
  const sender = customTransporter || createDefaultTransporter();
  const from = process.env.MAIL_FROM || '"ShortForge" <noreply@gokul.software>';
  const replyTo = process.env.MAIL_REPLY_TO || undefined;

  try {
    await sender.sendMail({
      from,
      ...(replyTo ? { replyTo } : {}),
      to,
      subject,
      html: htmlContent,
      ...(textContent ? { text: textContent } : {}),
    });
    return true;
  } catch (error: any) {
    console.error("[Mailer] Failed to send transactional email:", error?.message || "unknown error");
    return false;
  }
}
