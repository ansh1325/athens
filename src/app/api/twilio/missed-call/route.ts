import { NextRequest, NextResponse } from "next/server";
import { claimMissedCallSmsSlot, getRecentSubmission } from "@/lib/callState";
import { getPortalConfig } from "@/lib/config";
import { dispatchToTeam, sendTwilioSms, sendViaTelegramText } from "@/lib/notify";
import { escapeXml, normalizeUsE164, verifyTwilioSignature } from "@/lib/security";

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

  // When Simul-Ring finishes an answered call, Twilio posts DialCallStatus=completed to action URL: exit silently.
  if (callStatus === "completed" || callStatus === "answered") {
    return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response/>`, {
      status: 200,
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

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
      const lineTag = forwardedFrom || req.nextUrl.searchParams.get("line") || "";
      const recentSub = getRecentSubmission(cfg.clientSlug, callerE164, true);

      if (recentSub) {
        // Homeowner already submitted the intake form recently — DO NOT re-send the form link.
        // Instead reassure them by voice and escalate an immediate callback alert to the crew.
        const urgentAlert =
          `[URGENT REPEAT CALL AFTER SUBMIT] ${cfg.companyName}${lineTag ? ` (Line: ${lineTag})` : ""} | ` +
          `Caller: ${callerE164} | Address: ${recentSub.address} | ` +
          `Repeat Call #${recentSub.repeatCallsAfterSubmit} — CALL BACK NOW.`;

        const urgentTasks: Promise<unknown>[] = [];
        if (cfg.dispatchChannelMode !== "sms") {
          // Email-mode or both: ensure email dispatch (and backup Telegram if primary fails) gets urgent callback
          urgentTasks.push(
            dispatchToTeam(cfg, {
              dispatchId: recentSub.dispatchId,
              companyName: cfg.companyName,
              callerPhone: callerE164,
              address: recentSub.address,
              waterSource: "URGENT REPEAT CALL — CALLBACK NEEDED NOW",
              notes: `Caller called again (#${recentSub.repeatCallsAfterSubmit} after form submit). Prioritize immediate callback.`,
              photos: [],
            })
          );
        } else {
          // SMS-only mode: text techPhones directly and fall back to Telegram only if SMS did not deliver
          const smsPromises = cfg.techPhones.map((techPhone) => sendTwilioSms(cfg, techPhone, urgentAlert));
          const smsResults = await Promise.allSettled(smsPromises);
          const anySmsSent = smsResults.some((r) => r.status === "fulfilled" && r.value.ok);
          if (
            cfg.telegramMode === "always" ||
            (cfg.telegramMode === "backup" && !anySmsSent)
          ) {
            if (cfg.telegramChatIds.length > 0) {
              urgentTasks.push(sendViaTelegramText(cfg, urgentAlert, cfg.telegramChatIds));
            }
          }
          if (cfg.logMissedCallsToAdmin && cfg.adminTelegramChatId && cfg.telegramMode !== "off") {
            urgentTasks.push(sendViaTelegramText(cfg, urgentAlert, [cfg.adminTelegramChatId]));
          }
        }
        await Promise.allSettled(urgentTasks);

        const safeAddr = escapeXml(recentSub.address);
        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Thanks for calling ${safeCompany}. We already received your address and details for ${safeAddr} and passed them to our on-call technician. We just escalated an urgent callback alert so someone reaches out to you immediately.</Say>
</Response>`;
        return new NextResponse(twiml, {
          status: 200,
          headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
        });
      }

      const smsSlot = claimMissedCallSmsSlot(cfg.clientSlug, callerE164);
      if (!smsSlot.allowed) {
        // Caller redialed within the 20-minute window before submitting — avoid texting duplicate link
        const repeatAlert =
          `[REPEAT MISSED CALL] ${cfg.companyName}${lineTag ? ` (Line: ${lineTag})` : ""} | ` +
          `Caller: ${callerE164} | Attempt #${smsSlot.callCount} in 20m (intake link already sent; no duplicate SMS).`;
        const repeatTasks: Promise<unknown>[] = [];
        if (cfg.telegramMode === "always" && cfg.telegramChatIds.length > 0) {
          repeatTasks.push(sendViaTelegramText(cfg, repeatAlert, cfg.telegramChatIds));
        }
        if (cfg.logMissedCallsToAdmin && cfg.adminTelegramChatId && cfg.telegramMode !== "off") {
          repeatTasks.push(sendViaTelegramText(cfg, repeatAlert, [cfg.adminTelegramChatId]));
        }
        await Promise.allSettled(repeatTasks);

        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Thanks for calling ${safeCompany} again. We texted your mobile a moment ago with a quick link for your address and photos. Please tap that link in your text messages, once you hit send, our on-call crew gets alerted immediately.</Say>
</Response>`;
        return new NextResponse(twiml, {
          status: 200,
          headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
        });
      }

      const intakeLink = `${baseUrl}${pagePath}?phone=${encodeURIComponent(callerRaw)}`;
      // Strict GSM-7 ASCII (no smart dashes/emojis) for reliable 1-2 segment Twilio delivery + STOP compliance
      const smsBody =
        `Hi, this is ${cfg.companyName} Dispatch. ` +
        `Sorry we missed your call - tap here to send your address and photo(s) so our on-call tech can respond fast: ${intakeLink} Reply STOP to opt out.`;
      const smsRes = await sendTwilioSms(cfg, callerE164, smsBody);
      if (cfg.logMissedCallsToAdmin && cfg.adminTelegramChatId && cfg.telegramMode !== "off") {
        await sendViaTelegramText(
          cfg,
          `[MISSED CALL CAUGHT] ${cfg.companyName}${lineTag ? ` (Line: ${lineTag})` : ""} | Caller: ${callerE164} | Auto-SMS: ${smsRes.ok ? "SENT" : smsRes.mode}`,
          [cfg.adminTelegramChatId]
        );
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
    if (cfg.telegramMode !== "off") {
      const anonTargets = Array.from(
        new Set([
          ...(cfg.telegramMode === "always" ? cfg.telegramChatIds : []),
          ...(cfg.adminTelegramChatId ? [cfg.adminTelegramChatId] : []),
        ])
      );
      if (anonTargets.length > 0) {
        await sendViaTelegramText(
          cfg,
          `Missed call from blocked/unknown caller ID for ${cfg.companyName} (SMS could not auto-send without caller number).`,
          anonTargets
        );
      }
    }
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
