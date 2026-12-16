# 24/7 Emergency Dispatch Portal

Mobile-first emergency photo and address intake portal built with Next.js App Router, Tailwind CSS, and serverless dispatch fan-out (Twilio SMS + Resend / SMTP Email + Telegram Group Dispatch).

## Features
- **Instant Mobile Intake (`/` & `/intake/[slug]`):** Pre-fills `?phone=` from missed-call SMS links, quick-select emergency issue chips, and live `Take Live Photo` + batch `Upload Photos` (`1–4` photos).
- **Client-Side Photo Compression:** HTML5 `<canvas>` optimizes large smartphone photos (`<= 480 KB` JPEG) prior to upload for reliable cellular submission well under serverless payload limits.
- **Redundant Multi-Channel Delivery:** Parallel dispatch via Twilio REST SMS (`TECH_PHONES`), automatic failover Resend + SMTP Email (`DISPATCH_EMAILS`) with all photos attached, and optional Telegram photo album (`sendMediaGroup`) + admin tracking (`ADMIN_TELEGRAM_CHAT_ID`).
- **Twilio Missed-Call Webhook (`/api/twilio/missed-call`):** Supports carrier conditional forwarding (`?mode=missed`), multi-line `ForwardedFrom` tracking, `60s` duplicate-call cooldown, and constant-time HMAC-SHA1 `X-Twilio-Signature` validation.
- **Carrier Compliance & Security:** Built-in `/privacy` and `/terms` consent pages, `X-Frame-Options: DENY`, `CSP`, silent honeypot, per-IP rate limiting, magic-byte file verification, and `CR/LF` header stripping.

## Setup
1. Copy `.env.example` to `.env.local` (never commit real secrets).
2. Configure environment variables in Vercel Project Settings -> Environment Variables.
3. Deploy with Vercel (`next build`). Run `npm run typecheck && npm run build && npm run verify` to execute the 14-check verification suite.
