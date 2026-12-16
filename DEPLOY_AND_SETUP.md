# 24/7 Emergency Dispatch Portal — Deploy & Setup Guide ($0 Vercel)

Standalone Next.js app built for **Athens Plumbing & Well Service** (and reusable for future referrals via Vercel env vars).

---

## 1. Deploy Free Forever on Vercel ($0 Before Client Pays)

### Option A: Drag-and-Drop / Vercel CLI (2 Minutes)
1. Open terminal inside `client-dispatch-portal/`:
   ```powershell
   npm install
   npx vercel login
   npx vercel --prod
   ```
2. Or push this `client-dispatch-portal/` folder to a private GitHub repo and import it at [vercel.com/new](https://vercel.com/new).

### Step 2: Set Your $0 Demo Email Alerts (Before Thursday's Call)
In **Vercel Dashboard -> Settings -> Environment Variables**, add:
- `NEXT_PUBLIC_COMPANY_NAME` = `Athens Plumbing & Well Service`
- `NEXT_PUBLIC_CITY_LABEL` = `Athens, GA`
- `NEXT_PUBLIC_OFFICE_PHONE` = `(706) 555-0194` *(replace with Liam's real office number once confirmed)*
- `PUBLIC_BASE_URL` = `https://your-app.vercel.app`
- `DISPATCH_EMAILS` = `your-email@gmail.com` *(for your call demo — add Liam's email after onboarding!)*
- `SMTP_HOST` = `smtp.gmail.com`
- `SMTP_PORT` = `465`
- `SMTP_USER` = `your-sender-gmail@gmail.com`
- `SMTP_PASS` = `your-16-char-google-app-password`

Click **Redeploy**. Now open `https://your-app.vercel.app` on any iPhone, take a photo, submit, and watch the alert + compressed photo hit your email in ~2 seconds!

---

## 2. Go Live After Liam Pays ($497 Setup + $99/mo)

1. **Twilio Account (~$20 out of his payment):**
   - Buy 1 US number (`706` Georgia area code or US Toll-Free).
   - Submit **A2P 10DLC** (or **Toll-Free Verification**) using Liam's legal name/EIN plus your live **`/privacy`** and **`/terms`** URLs already hosted on Vercel!
2. **Add Crew SMS + Twilio Keys in Vercel Environment Variables & Redeploy:**
   - `TECH_PHONES` = `+1706...,+1706...` *(all tech iPhones receiving emergency SMS leads)*
   - `DISPATCH_EMAILS` = `quotes@...,liammorrison@...`
   - Optional `$0` Telegram ROI + Crew Group Bot (`@BotFather`):
     - `TELEGRAM_BOT_TOKEN` = bot token from `@BotFather`
     - `TELEGRAM_CHAT_ID` = Liam's team dispatch group ID (both Liam & techs can join)
     - `ADMIN_TELEGRAM_CHAT_ID` = **your** personal Telegram chat ID (logs every missed call & saved photo lead across all clients privately for your ROI proof!)
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`
   - `VERIFY_TWILIO_SIGNATURE` = `true`
3. **Wire Missed Calls (Choose One):**
   - **Twilio Studio (Zero-crash option):** Create a Studio Flow (`Incoming Call` -> `Say greeting` -> `Send Message` linking to `https://your-app.vercel.app/?phone={{trigger.call.From}}`).
   - **Built-in Webhook:** Point Twilio Phone Number Voice Webhook (`HTTP POST`) directly to `https://your-app.vercel.app/api/twilio/missed-call?mode=missed`.
   - **Cloud VoIP (if he uses OpenPhone/RingCentral):** Paste `https://your-app.vercel.app` straight into his VoIP missed-call auto-reply setting.
4. **On Liam's Company iPhones (If Standard Carrier Lines):**
   - **Verizon:** Dial `*71<Twilio10Digit>` + Call (`*73` to disable)
   - **T-Mobile:** Dial `**61*1<Twilio10Digit>**15#` + `**67*1<Twilio10Digit>#` + `**62*1<Twilio10Digit>#` (`##004#` to disable)
   - **AT&T:** Dial `**61*<Twilio10Digit>#` + `**67*<Twilio10Digit>#` + `**62*<Twilio10Digit>#` (`##61#` / `##67#` / `##62#` to disable)

---

## Security & Reliability Features Built In
- Client-side HTML5 `<canvas>` photo compression (`<= 780 KB` JPEG) so iPhone photos never exceed Vercel's 4.5 MB limit or drop on slow rural 4G.
- Server-side JPEG/PNG/WEBP/GIF **magic-byte verification** + `1.2 MB` cap + email `CR/LF` header injection stripping + HTML escaping.
- Silent bot honeypot + per-IP sliding-window rate limiter (`8/min`).
- Official `X-Twilio-Signature` HMAC-SHA1 webhook validation + 60-second duplicate call dedup guard.
- Redundant concurrent fan-out: Twilio SMS to every phone in `TECH_PHONES`, Gmail SMTP / Resend email with photo attached, and optional `ntfy.sh` push alerts.
