# HITL Handoff: Forgot-Password OTP Flow

These steps are **strictly operator-only** and were intentionally NOT performed by the agent.

---

## Step A — DNS Records (`auth.<custom-domain>`)
In your DNS provider, configure the records provided by your transactional email relay (Resend / Brevo / SES), with **open tracking and click tracking disabled** in the relay dashboard:

| Type | Name / Host | Value / Target | Purpose |
| :--- | :--- | :--- | :--- |
| `TXT` | `auth.<custom-domain>` | `v=spf1 include:<relay-spf> ~all` | SPF authorization |
| `TXT` / `CNAME` | `<selector>._domainkey.auth.<custom-domain>` | `<relay-dkim-value>` | DKIM signing |
| `MX` | `bounces.auth.<custom-domain>` | `<relay-bounce-host>` (priority `10`) | Return-path / bounces |
| `TXT` | `_dmarc.auth.<custom-domain>` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@<custom-domain>; pct=100` | DMARC policy |

---

## Step B — Relay Credentials & `box1` `.env.local`
1. Generate a strong pepper on `box1`:
   ```bash
   openssl rand -hex 32
   ```
2. Add or update these variables in `/data/workspace/ShortForge/apps/web/.env.local` (do NOT overwrite existing secrets):
   ```dotenv
   APP_BASE_URL="https://<your-production-domain>"
   MAIL_FROM='"ShortForge" <noreply@auth.<custom-domain>>'
   MAIL_REPLY_TO="support@<custom-domain>"

   # Production STARTTLS (587) or implicit TLS (465)
   SMTP_HOST="<relay-smtp-host>"
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER="<relay-smtp-user>"
   SMTP_PASS="<relay-smtp-pass>"

   PASSWORD_RESET_TOKEN_PEPPER="<paste-output-of-openssl-rand-hex-32>"
   PASSWORD_RESET_OTP_TTL_MINUTES=15
   PASSWORD_RESET_GRANT_TTL_MINUTES=10
   ```
3. Verify canonical Firebase Admin credentials are present (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) so Firestore is used with no mock fallback.

---

## Step C — Firestore Composite Index
The `password_resets` collection queries `normalizedEmail == <value>` ordered by `createdAt desc`.
Create this composite index in Firebase Console (or `firestore.indexes.json`):

```json
{
  "indexes": [
    {
      "collectionGroup": "password_resets",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "normalizedEmail", "order": "ASCENDING" },
        { "fieldPath": "createdAt", "order": "DESCENDING" }
      ]
    }
  ]
}
```

---

## Step D — Restart Service & Live Smoke Test
1. Restart the control plane service on `box1`:
   ```bash
   sudo systemctl restart shortforge-controlplane.service
   sudo systemctl status shortforge-controlplane.service --no-pager
   ```
2. Open `https://<your-production-domain>/forgot-password` and complete a real 3-step reset with a test account.
3. In Gmail, open the received email → **Show original** and confirm:
   - `SPF: PASS`
   - `DKIM: PASS`
   - `DMARC: PASS`
4. Verify your old session is rejected after the reset and that signing in with the new password succeeds.
