import * as React from "react";
import {
  Html,
  Head,
  Body,
  Container,
  Heading,
  Text,
  Section,
  Hr,
} from "@react-email/components";

export interface PasswordResetEmailProps {
  otp: string;
  expiresInMinutes?: number;
}

export function PasswordResetEmail({
  otp,
  expiresInMinutes = 15,
}: PasswordResetEmailProps) {
  return (
    <Html>
      <Head />
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Heading style={headingStyle}>ShortForge Password Reset</Heading>
          <Text style={paragraphStyle}>
            We received a request to reset the password for your ShortForge account.
            Enter the 6-digit verification code below to continue.
          </Text>
          <Section style={codeBoxStyle}>
            <Text style={codeLabelStyle}>VERIFICATION CODE</Text>
            <Text style={codeValueStyle}>{otp}</Text>
            <Text style={expiryStyle}>Expires in {expiresInMinutes} minutes</Text>
          </Section>
          <Text style={mutedStyle}>
            If you did not request a password reset, you can safely ignore this email.
            Your password will remain unchanged.
          </Text>
          <Hr style={hrStyle} />
          <Text style={footerStyle}>
            ShortForge Security — Do not share this code with anyone.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const bodyStyle: React.CSSProperties = {
  backgroundColor: "#0a0d14",
  color: "#f8fafc",
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  margin: "0",
  padding: "24px 0",
};

const containerStyle: React.CSSProperties = {
  backgroundColor: "#111726",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: "12px",
  margin: "0 auto",
  maxWidth: "480px",
  padding: "32px",
};

const headingStyle: React.CSSProperties = {
  color: "#f8fafc",
  fontSize: "20px",
  fontWeight: 600,
  letterSpacing: "-0.02em",
  margin: "0 0 16px",
};

const paragraphStyle: React.CSSProperties = {
  color: "#cbd5e1",
  fontSize: "14px",
  lineHeight: "1.6",
  margin: "0 0 20px",
};

const codeBoxStyle: React.CSSProperties = {
  backgroundColor: "#192237",
  border: "1px solid rgba(245,158,11,0.35)",
  borderRadius: "8px",
  margin: "24px 0",
  padding: "20px",
  textAlign: "center",
};

const codeLabelStyle: React.CSSProperties = {
  color: "#94a3b8",
  fontSize: "11px",
  fontWeight: 600,
  letterSpacing: "0.08em",
  margin: "0 0 8px",
};

const codeValueStyle: React.CSSProperties = {
  color: "#f59e0b",
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  fontSize: "34px",
  fontWeight: 700,
  letterSpacing: "0.24em",
  margin: "0",
};

const expiryStyle: React.CSSProperties = {
  color: "#94a3b8",
  fontSize: "12px",
  margin: "10px 0 0",
};

const mutedStyle: React.CSSProperties = {
  color: "#94a3b8",
  fontSize: "13px",
  lineHeight: "1.5",
  margin: "0 0 16px",
};

const hrStyle: React.CSSProperties = {
  border: "none",
  borderTop: "1px solid rgba(255,255,255,0.08)",
  margin: "20px 0",
};

const footerStyle: React.CSSProperties = {
  color: "#64748b",
  fontSize: "12px",
  margin: "0",
  textAlign: "center",
};

export default PasswordResetEmail;
