import { NextRequest, NextResponse } from "next/server";
import { getPortalConfig } from "@/lib/config";
import { dispatchToTeam } from "@/lib/notify";
import { escapeXml, normalizeUsE164, stripHeaderInjection, verifyTwilioSignature } from "@/lib/security";

/**
 * Handles inbound SMS replies from homeowners (e.g., if a caller texts back directly
 * instead of tapping the intake link, or sends STOP / HELP). Guarantees zero missed text leads.
 */
export async function POST(req: NextRequest) {
  const clientParam = req.nextUrl.searchParams.get("client") || "";
  const cfg = getPortalConfig(clientParam);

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

  const fromRaw = (formMap.From || "").trim();
  const bodyRaw = stripHeaderInjection(formMap.Body || "", 500);
  const wordUpper = bodyRaw.trim().toUpperCase();

  // Carrier standard STOP/HELP handling (Twilio handles STOP automatically too)
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"].includes(wordUpper)) {
    return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response></Response>`, {
      status: 200,
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (wordUpper === "HELP" || wordUpper === "INFO") {
    const helpTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Message>${escapeXml(cfg.companyName)}: For emergency dispatch help call ${escapeXml(cfg.officePhone)} or reply STOP to opt out.</Message>
</Response>`;
    return new NextResponse(helpTwiml, {
      status: 200,
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const fromE164 = normalizeUsE164(fromRaw) || fromRaw;
  if (fromE164 && bodyRaw) {
    await dispatchToTeam(cfg, {
      dispatchId: "SMS-REPLY",
      companyName: cfg.companyName,
      callerPhone: fromE164,
      address: "Replied directly via SMS (check message note)",
      waterSource: "Direct SMS Reply from Missed Caller",
      notes: bodyRaw,
      photos: [],
    });
  }

  const baseUrl = cfg.publicBaseUrl || (host ? `${proto}://${host}` : "");
  const pagePath = cfg.clientSlug !== "default" ? `/intake/${encodeURIComponent(cfg.clientSlug)}` : "/";
  const formUrl = `${baseUrl}${pagePath}?phone=${encodeURIComponent(fromRaw)}`;

  const ackTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Message>Got your message for ${escapeXml(cfg.companyName)} - our on-call tech has been alerted. You can also attach photos here: ${escapeXml(formUrl)}</Message>
</Response>`;
  return new NextResponse(ackTwiml, {
    status: 200,
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}
