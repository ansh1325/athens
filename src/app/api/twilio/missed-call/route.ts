import { NextRequest, NextResponse } from "next/server";
import { getPortalConfig } from "@/lib/config";
import { sendTwilioSms, sendViaTelegramText } from "@/lib/notify";
import { escapeXml, normalizeUsE164, verifyTwilioSignature } from "@/lib/security";

const RECENT_CALL_SMS = new Map<string, number>();

export async function POST(req: NextRequest) {
  const clientParam = req.nextUrl.searchParams.get("client") || "";
  const cfg = getPortalConfig(clientParam);
  const modeParam = (req.nextUrl.searchParams.get("mode") || "").trim().toLowerCase();

  let formMap: Record<string, string> = {};
  try {
    const fd = await req.formData();
    for (const [k, v] of fd.entries()) {
      formMap[k] = typeof v === "string" ? v : "";
    }
  } catch {
    return new NextResponse("Invalid webhook payload", { status: 400 });
  }

  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(":", "") || "https";
  const host =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host") ||
    req.nextUrl.host;

  if (cfg.verifyTwilioSignature) {
    if (!cfg.twilioAuthToken) {
      return new NextResponse("Server missing Twilio auth token", { status: 500 });
    }
    const sig = req.headers.get("x-twilio-signature") || "";
    const canonicalUrl = cfg.publicBaseUrl
      ? `${cfg.publicBaseUrl}${req.nextUrl.pathname}${req.nextUrl.search}`
      : `${proto}://${host}${req.nextUrl.pathname}${req.nextUrl.search}`;

    if (!verifyTwilioSignature(cfg.twilioAuthToken, canonicalUrl, formMap, sig)) {
      return new NextResponse("Invalid Twilio signature", { status: 403 });
    }
  }

  const callStatus = (formMap.DialCallStatus || formMap.CallStatus || "").trim().toLowerCase();
  const callerRaw = (formMap.From || "").trim();
  const callerE164 = normalizeUsE164(callerRaw);
  const forwardedFrom = (formMap.ForwardedFrom || "").trim();
  const safeCompany = escapeXml(cfg.companyName);
  const fromSelfE164 = normalizeUsE164(cfg.twilioFromNumber);
  const ringTargets = cfg.simulRingPhones.filter((p) => p !== fromSelfE164).slice(0, 10);

  const isMissed =
    ["busy", "no-answer", "failed", "canceled"].includes(callStatus) ||
    ["missed", "direct", "forward"].includes(modeParam) ||
    Boolean(forwardedFrom) ||
    cfg.directMissedCallMode ||
    ringTargets.length === 0;

  if (isMissed) {
    const baseUrl = cfg.publicBaseUrl || (host ? `${proto}://${host}` : "");
    const pagePath = cfg.clientSlug !== "default" ? `/intake/${encodeURIComponent(cfg.clientSlug)}` : "/";

    if (callerE164) {
      const now = Date.now();
      const dedupKey = `${cfg.clientSlug}:${callerE164}`;
      const prevTs = RECENT_CALL_SMS.get(dedupKey) || 0;
      if (now - prevTs >= 60_000) {
        RECENT_CALL_SMS.set(dedupKey, now);
        if (RECENT_CALL_SMS.size > 1000) {
          for (const [k, ts] of RECENT_CALL_SMS.entries()) {
            if (now - ts > 120_000) RECENT_CALL_SMS.delete(k);
          }
        }
        const intakeLink = `${baseUrl}${pagePath}?phone=${encodeURIComponent(callerRaw)}`;
        // Strict GSM-7 ASCII (no smart dashes/emojis) for reliable 1-2 segment Twilio delivery + STOP compliance
        const lineTag = forwardedFrom || req.nextUrl.searchParams.get("line") || "";
        const smsBody =
          `Hi, this is ${cfg.companyName} Dispatch. ` +
          `Sorry we missed your call - tap here to send your address and photo(s) so our on-call tech can respond fast: ${intakeLink} Reply STOP to opt out.`;
        const smsRes = await sendTwilioSms(cfg, callerE164, smsBody);
        if (cfg.logMissedCallsToAdmin && cfg.adminTelegramChatId) {
          await sendViaTelegramText(
            cfg,
            `[MISSED CALL CAUGHT] ${cfg.companyName}${lineTag ? ` (Line: ${lineTag})` : ""} | Caller: ${callerE164} | Auto-SMS: ${smsRes.ok ? "SENT" : smsRes.mode}`,
            [cfg.adminTelegramChatId]
          );
        }
      }

      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Thanks for calling ${safeCompany}. Nobody could get to the phone right now, so we just texted a quick link to your mobile where you can send your address and a photo for fast dispatch.</Say>
</Response>`;
      return new NextResponse(twiml, {
        status: 200,
        headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    // Anonymous / blocked caller ID: cannot SMS back, notify team alert if configured and ask caller to unblock/reach out
    const anonTargets = Array.from(
      new Set([...cfg.telegramChatIds, ...(cfg.adminTelegramChatId ? [cfg.adminTelegramChatId] : [])])
    );
    await sendViaTelegramText(
      cfg,
      `Missed call from blocked/unknown caller ID for ${cfg.companyName} (SMS could not auto-send without caller number).`,
      anonTargets
    );
    const twimlAnon = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Thanks for calling ${safeCompany}. Our crew is currently on another emergency line. Please call back from a non-blocked number or reach us online so we can text you an instant dispatch link.</Say>
</Response>`;
    return new NextResponse(twimlAnon, {
      status: 200,
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // Optional Simul-Ring fallback if DIRECT_MISSED_CALL_MODE=false and valid SIMUL_RING_PHONES provided
  const actionQuery = cfg.clientSlug !== "default" ? `?mode=missed&client=${encodeURIComponent(cfg.clientSlug)}` : "?mode=missed";
  const numbersXml = ringTargets.map((n) => `    <Number>${escapeXml(n)}</Number>`).join("\n");
  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Dial timeout="18" action="/api/twilio/missed-call${escapeXml(actionQuery)}">
${numbersXml}
  </Dial>
</Response>`;
  return new NextResponse(twiml, {
    status: 200,
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}
