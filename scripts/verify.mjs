import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_TWILIO_TOKEN = "unit_test_secret_token_only";

function signTwilio(authToken, fullUrl, params) {
  const keys = Object.keys(params).sort();
  let payload = fullUrl;
  for (const k of keys) payload += k + params[k];
  return crypto.createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for Next.js production server");
}

async function main() {
  const nextBin = path.resolve("node_modules", "next", "dist", "bin", "next");
  const srv = spawn(process.execPath, [nextBin, "start", "-p", String(PORT), "-H", "127.0.0.1"], {
    shell: false,
    env: {
      ...process.env,
      NEXT_PUBLIC_COMPANY_NAME: "Athens Plumbing & Well Service",
      NEXT_PUBLIC_CITY_LABEL: "Athens, GA",
      NEXT_PUBLIC_OFFICE_PHONE: "(706) 555-0194",
      PUBLIC_BASE_URL: BASE,
      DISPATCH_DRY_RUN: "true",
      TECH_PHONES: "+17065550101,+17065550102",
      DISPATCH_EMAILS: "dispatch@athens.example,owner@athens.example",
      RESEND_TO_EMAILS: "",
      SMTP_BACKUP_EMAILS: "",
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      RESEND_API_KEY: "",
      RESEND_FROM_EMAIL: "",
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_CHAT_ID: "",
      ADMIN_TELEGRAM_CHAT_ID: "",
      TWILIO_ACCOUNT_SID: "",
      TWILIO_FROM_NUMBER: "",
      TWILIO_PHONE_NUMBER: "",
      NTFY_TOPIC: "",
      TWILIO_AUTH_TOKEN: TEST_TWILIO_TOKEN,
      VERIFY_TWILIO_SIGNATURE: "true",
      DIRECT_MISSED_CALL_MODE: "true",
      DISPATCH_CHANNEL_MODE: "both",
      TELEGRAM_MODE: "always",
      CLIENTS_CONFIG_JSON: JSON.stringify({
        "next-plumber": {
          companyName: "Next Plumber Co",
          cityLabel: "Atlanta, GA",
          officePhone: "(404) 555-0199",
          logoUrl: "javascript:alert(1)",
          techPhones: "+14045550111",
          dispatchEmails: "team@nextplumber.example",
        },
        "sms-only-client": {
          companyName: "SMS Plumbers LLC",
          cityLabel: "Macon, GA",
          officePhone: "(478) 555-0100",
          dispatchMode: "sms",
          telegramMode: "backup",
          techPhones: "+14785550111",
          dispatchEmails: "ignored@smsplumbers.example",
        },
        "email-only-client": {
          companyName: "Email Plumbers LLC",
          cityLabel: "Savannah, GA",
          officePhone: "(912) 555-0100",
          dispatchMode: "email",
          telegramMode: "off",
          techPhones: "+19125550111",
          dispatchEmails: "dispatch@emailplumbers.example",
        },
      }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForServer(`${BASE}/api/health`);

    // 1. Pages & Security Headers
    const rHome = await fetch(`${BASE}/?phone=(706)555-1234`);
    assert.equal(rHome.status, 200);
    assert.equal(rHome.headers.get("x-frame-options"), "DENY");
    assert.equal(rHome.headers.get("x-content-type-options"), "nosniff");
    const homeHtml = await rHome.text();
    assert.match(homeHtml, /Athens Plumbing/);

    const rPriv = await fetch(`${BASE}/privacy`);
    assert.equal(rPriv.status, 200);
    assert.match(await rPriv.text(), /No mobile information will be shared/);

    const rTerms = await fetch(`${BASE}/terms`);
    assert.equal(rTerms.status, 200);
    assert.match(await rTerms.text(), /STOP/);

    const rHealth = await fetch(`${BASE}/api/health`);
    assert.equal(rHealth.status, 200);
    const healthJson = await rHealth.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.dryRun, true);
    assert.equal(healthJson.emailConfigured, false);
    assert.equal(healthJson.smsConfigured, false);
    assert.equal(healthJson.techRecipientsCount, 2);
    assert.equal(healthJson.emailRecipientsCount, 2);
    assert.equal("twilioAuthToken" in healthJson, false);

    // 2. Forged image header must fail magic-byte check with 400
    const forgedB64 = Buffer.from("<script>alert(1)</script>not-a-jpeg", "utf8").toString("base64");
    const rForged = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1" },
      body: JSON.stringify({
        phone: "(706) 555-0148",
        address: "100 College Ave, Athens, GA",
        waterSource: "Burst Pipe / Plumbing Leak",
        photoDataUrl: `data:image/jpeg;base64,${forgedB64}`,
      }),
    });
    assert.equal(rForged.status, 400);

    // 3. Invalid phone rejected
    const rBadPhone = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.2" },
      body: JSON.stringify({
        phone: "123",
        address: "100 College Ave, Athens, GA",
        waterSource: "Burst Pipe / Plumbing Leak",
      }),
    });
    assert.equal(rBadPhone.status, 400);

    // 4. Honeypot returns silent 200 without hitting dispatch counters
    const rBot = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.3" },
      body: JSON.stringify({
        phone: "(706) 555-0148",
        address: "100 College Ave, Athens, GA",
        websiteUrl: "https://spam-bot.invalid",
      }),
    });
    assert.equal(rBot.status, 200);
    assert.equal((await rBot.json()).dispatchId, "ACCEPTED");

    // 5. Valid submission with MULTIPLE photos (JPEG + PNG magic-bytes) succeeds
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString(
      "base64"
    );
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]).toString(
      "base64"
    );
    const rGood = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.4" },
      body: JSON.stringify({
        phone: "(706) 555-0188",
        address: "245 Lumpkin St, Athens, GA",
        waterSource: "Water Heater Failure",
        notes: "Leaking into garage",
        photos: [
          `data:image/jpeg;base64,${validJpeg}`,
          `data:image/png;base64,${validPng}`,
        ],
      }),
    });
    assert.equal(rGood.status, 200);
    const goodJson = await rGood.json();
    assert.equal(goodJson.ok, true);
    assert.match(goodJson.dispatchId, /^DSP-/);
    assert.equal(goodJson.delivery.photosCount, 2);
    assert.equal(goodJson.delivery.smsAttempted, 2);
    assert.equal(goodJson.delivery.smsDelivered, 0);
    assert.equal(goodJson.delivery.emailsAttempted, 2);
    assert.equal(goodJson.delivery.emailsDelivered, 0);
    assert.equal(goodJson.delivery.telegramDelivered, false);

    // 5b. Exceeding maximum 4 photos is rejected with 400
    const rTooMany = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.5" },
      body: JSON.stringify({
        phone: "(706) 555-0188",
        address: "245 Lumpkin St, Athens, GA",
        photos: Array.from({ length: 5 }, () => `data:image/jpeg;base64,${validJpeg}`),
      }),
    });
    assert.equal(rTooMany.status, 400);

    // 6. Rate limiter blocks flood beyond 8/min per IP
    let got429 = false;
    for (let i = 0; i < 10; i += 1) {
      const rr = await fetch(`${BASE}/api/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.99" },
        body: JSON.stringify({
          phone: "(706) 555-0199",
          address: "500 Broad St, Athens, GA",
        }),
      });
      if (rr.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true);

    // 7. Twilio signature verification blocks spoofed call webhook and accepts authentic HMAC-SHA1 webhook (with ForwardedFrom tracking)
    const hookPath = "/api/twilio/missed-call?mode=missed";
    const hookParams = { From: "+17065550177", ForwardedFrom: "+17065550101", CallStatus: "no-answer" };
    const rSpoof = await fetch(`${BASE}${hookPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-twilio-signature": "invalid-signature",
      },
      body: new URLSearchParams(hookParams).toString(),
    });
    assert.equal(rSpoof.status, 403);

    const validSig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${hookPath}`, hookParams);
    const rAuthHook = await fetch(`${BASE}${hookPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-twilio-signature": validSig,
      },
      body: new URLSearchParams(hookParams).toString(),
    });
    assert.equal(rAuthHook.status, 200);
    const xml = await rAuthHook.text();
    assert.match(xml, /<Response>/);
    assert.match(xml, /Athens Plumbing &amp; Well Service/);

    // 8. Multi-client dynamic route /intake/next-plumber and ?client= webhook routing
    const rSlugPage = await fetch(`${BASE}/intake/next-plumber?phone=(404)555-0188`);
    assert.equal(rSlugPage.status, 200);
    const slugHtml = await rSlugPage.text();
    assert.match(slugHtml, /Next Plumber Co/);
    assert.match(slugHtml, /Take Live Photo/);
    assert.match(slugHtml, /Upload Photos/);
    assert.match(slugHtml, /Describe Your Problem/);
    assert.doesNotMatch(slugHtml, /javascript:alert/);

    const rSlugPriv = await fetch(`${BASE}/privacy?client=next-plumber`);
    assert.equal(rSlugPriv.status, 200);
    assert.match(await rSlugPriv.text(), /Next Plumber Co/);
    const rSlugTerms = await fetch(`${BASE}/terms?client=next-plumber`);
    assert.equal(rSlugTerms.status, 200);
    assert.match(await rSlugTerms.text(), /\(404\) 555-0199/);

    const slugHookPath = "/api/twilio/missed-call?mode=missed&client=next-plumber";
    const slugHookParams = { From: "Anonymous", CallStatus: "no-answer" };
    const slugSig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${slugHookPath}`, slugHookParams);
    const rAnonHook = await fetch(`${BASE}${slugHookPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-twilio-signature": slugSig,
      },
      body: new URLSearchParams(slugHookParams).toString(),
    });
    assert.equal(rAnonHook.status, 200);
    const anonXml = await rAnonHook.text();
    assert.match(anonXml, /Next Plumber Co/);
    assert.doesNotMatch(anonXml, /just texted a quick link/);

    // 9. Inbound SMS webhook handles STOP, HELP, and forwards direct text replies safely
    const smsPath = "/api/twilio/inbound-sms";
    const smsStopParams = { From: "+17065550199", Body: "STOP" };
    const smsStopSig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${smsPath}`, smsStopParams);
    const rStop = await fetch(`${BASE}${smsPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-twilio-signature": smsStopSig,
      },
      body: new URLSearchParams(smsStopParams).toString(),
    });
    assert.equal(rStop.status, 200);
    assert.match(await rStop.text(), /<Response><\/Response>/);

    const smsReplyParams = { From: "+17065550199", Body: "Burst pipe at 440 Baxter St Athens" };
    const smsReplySig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${smsPath}`, smsReplyParams);
    const rReply = await fetch(`${BASE}${smsPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "x-twilio-signature": smsReplySig,
      },
      body: new URLSearchParams(smsReplyParams).toString(),
    });
    assert.equal(rReply.status, 200);
    assert.match(await rReply.text(), /our on-call tech has been alerted/);

    // 10. Delicate repeat-call protection: pre-submit 20m SMS cooldown + post-submit urgent callback bypass
    const repeatPath = "/api/twilio/missed-call?mode=missed";
    const repeatParams1 = { From: "+17065550166", CallStatus: "no-answer" };
    const repeatSig1 = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${repeatPath}`, repeatParams1);
    const rFirstMissed = await fetch(`${BASE}${repeatPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": repeatSig1 },
      body: new URLSearchParams(repeatParams1).toString(),
    });
    assert.equal(rFirstMissed.status, 200);
    assert.match(await rFirstMissed.text(), /just texted a quick link/);

    const rSecondMissed = await fetch(`${BASE}${repeatPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": repeatSig1 },
      body: new URLSearchParams(repeatParams1).toString(),
    });
    assert.equal(rSecondMissed.status, 200);
    const secondXml = await rSecondMissed.text();
    assert.match(secondXml, /texted your mobile a moment ago/);
    assert.doesNotMatch(secondXml, /just texted a quick link/);

    const rSub = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.55" },
      body: JSON.stringify({
        phone: "(706) 555-0155",
        address: "880 Prince Ave, Athens, GA",
        waterSource: "Other Urgent Repair",
        notes: "Main valve leak under sink",
      }),
    });
    assert.equal(rSub.status, 200);
    const subJson = await rSub.json();
    assert.equal(subJson.ok, true);

    const postSubParams = { From: "+17065550155", CallStatus: "no-answer" };
    const postSubSig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${repeatPath}`, postSubParams);
    const rPostSubCall = await fetch(`${BASE}${repeatPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": postSubSig },
      body: new URLSearchParams(postSubParams).toString(),
    });
    assert.equal(rPostSubCall.status, 200);
    const postSubXml = await rPostSubCall.text();
    assert.match(postSubXml, /already received your address and details/);
    assert.match(postSubXml, /escalated an urgent callback/);
    assert.doesNotMatch(postSubXml, /just texted a quick link/);

    // 11. Channel modes (Full SMS / Full Email / Both + Telegram Always / Backup / Off) & Simul-Ring completed guard
    const rSmsHealth = await fetch(`${BASE}/api/health?client=sms-only-client`);
    assert.equal(rSmsHealth.status, 200);
    const smsHealth = await rSmsHealth.json();
    assert.equal(smsHealth.dispatchMode, "sms");
    assert.equal(smsHealth.telegramMode, "backup");

    const rSmsDispatch = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.56" },
      body: JSON.stringify({
        clientSlug: "sms-only-client",
        phone: "(478) 555-0144",
        address: "100 Cherry St, Macon, GA",
        waterSource: "Burst Pipe / Plumbing Leak",
      }),
    });
    assert.equal(rSmsDispatch.status, 200);
    const smsDispatchJson = await rSmsDispatch.json();
    assert.equal(smsDispatchJson.delivery.dispatchMode, "sms");
    assert.equal(smsDispatchJson.delivery.telegramMode, "backup");
    assert.equal(smsDispatchJson.delivery.smsAttempted, 1);
    assert.equal(smsDispatchJson.delivery.emailsAttempted, 0);
    assert.equal(smsDispatchJson.delivery.emailMode, "disabled");

    const rEmailDispatch = await fetch(`${BASE}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.57" },
      body: JSON.stringify({
        clientSlug: "email-only-client",
        phone: "(912) 555-0144",
        address: "200 Bay St, Savannah, GA",
        waterSource: "Water Heater Failure",
      }),
    });
    assert.equal(rEmailDispatch.status, 200);
    const emailDispatchJson = await rEmailDispatch.json();
    assert.equal(emailDispatchJson.delivery.dispatchMode, "email");
    assert.equal(emailDispatchJson.delivery.telegramMode, "off");
    assert.equal(emailDispatchJson.delivery.smsAttempted, 0);
    assert.equal(emailDispatchJson.delivery.smsMode, "disabled");
    assert.equal(emailDispatchJson.delivery.emailsAttempted, 1);

    const answeredParams = { From: "+17065550133", DialCallStatus: "completed" };
    const answeredSig = signTwilio(TEST_TWILIO_TOKEN, `${BASE}${repeatPath}`, answeredParams);
    const rAnswered = await fetch(`${BASE}${repeatPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "x-twilio-signature": answeredSig },
      body: new URLSearchParams(answeredParams).toString(),
    });
    assert.equal(rAnswered.status, 200);
    const answeredXml = await rAnswered.text();
    assert.match(answeredXml, /<Response\/>/);
    assert.doesNotMatch(answeredXml, /just texted a quick link/);

    console.log("ALL VERIFICATION CHECKS PASSED (24/24)");
  } finally {
    if (process.platform === "win32" && srv.pid) {
      spawnSync("taskkill", ["/pid", String(srv.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      srv.kill("SIGKILL");
    }
    srv.stdout?.destroy();
    srv.stderr?.destroy();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("VERIFICATION FAILED:", err);
    process.exit(1);
  });
