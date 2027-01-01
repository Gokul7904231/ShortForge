/**
 * Password Reset Email Service — ShortForge v1
 *
 * Renders PasswordResetEmail via @react-email/render (HTML + plain text)
 * and sends via the server-side Nodemailer transport with zero tracking.
 */

import { render } from "@react-email/render";
import { PasswordResetEmail } from "@/emails/PasswordResetEmail";
import { sendTransactionalEmail } from "@/lib/mail/transporter";

export interface PasswordResetEmailOptions {
  to: string;
  otp: string;
  expiresInMinutes?: number;
}

export class BrevoEmailService {
  static async sendPasswordResetOtp(options: PasswordResetEmailOptions): Promise<boolean> {
    const { to, otp, expiresInMinutes = 15 } = options;
    const subject = "ShortForge password reset code";

    try {
      const element = PasswordResetEmail({ otp, expiresInMinutes });
      const htmlContent = await render(element);
      const textContent = await render(element, { plainText: true });

      const delivered = await sendTransactionalEmail(to, subject, htmlContent, textContent);
      if (!delivered) {
        console.warn("[BrevoEmailService] SMTP delivery returned false");
      }
      return delivered;
    } catch (err: any) {
      console.error("[BrevoEmailService] Failed to send password reset email:", err?.message || "unknown error");
      return false;
    }
  }
}
