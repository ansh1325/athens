import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { recordSubmission } from "@/lib/callState";
import { getPortalConfig } from "@/lib/config";
import { dispatchToTeam } from "@/lib/notify";
import {
  checkRateLimit,
  normalizeUsE164,
  parseValidatedPhotoList,
  sanitizeMultiline,
  stripHeaderInjection,
} from "@/lib/security";

const ALLOWED_ISSUES = new Set([
  "Burst Pipe / Plumbing Leak",
  "Water Heater Failure",
  "Sewage / Drain Backup",
  "Well Pump / No Water",
  "Flooding / Standing Water",
  "Other Urgent Repair",
]);

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "local";

  if (!checkRateLimit(`dispatch:${ip}`, 8, 60_000)) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please wait a minute or call us directly." },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  const contentLen = Number.parseInt(req.headers.get("content-length") || "0", 10);
  if (Number.isFinite(contentLen) && contentLen > 4_200_000) {
    return NextResponse.json(
      { ok: false, error: "Uploaded photos are too large combined. Please remove 1 photo or snap closer shots." },
      { status: 413, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request payload." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  // Silent honeypot check for automated spambots
  if (String(body.websiteUrl ?? "").trim().length > 0) {
    return NextResponse.json(
      { ok: true, dispatchId: "ACCEPTED" },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawPhone = stripHeaderInjection(body.phone, 40);
  const e164 = normalizeUsE164(rawPhone);
  if (!e164) {
    return NextResponse.json(
      { ok: false, error: "Please enter a valid 10-digit callback phone number." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const address = stripHeaderInjection(body.address, 200);
  if (address.length < 4) {
    return NextResponse.json(
      { ok: false, error: "Please enter the property street address or city." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const rawSource = stripHeaderInjection(body.waterSource, 100);
  const waterSource = ALLOWED_ISSUES.has(rawSource)
    ? rawSource
    : rawSource || "Burst Pipe / Plumbing Leak";
  const notes = sanitizeMultiline(body.notes, 400);

  const parsedPhotos = parseValidatedPhotoList(body.photos, body.photoDataUrl);
  if (parsedPhotos.error) {
    return NextResponse.json(
      { ok: false, error: parsedPhotos.error },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const slugParam = body.clientSlug || req.nextUrl.searchParams.get("client") || "";
  const cfg = getPortalConfig(slugParam);
  const companyOverride = stripHeaderInjection(body.companyName, 100);
  const dispatchId = `DSP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const delivery = await dispatchToTeam(cfg, {
    dispatchId,
    companyName: companyOverride || cfg.companyName,
    callerPhone: rawPhone,
    address,
    waterSource,
    notes,
    photos: parsedPhotos.photos,
  });

  const totalPhotoBytes = parsedPhotos.photos.reduce((acc, p) => acc + p.buffer.length, 0);
  console.info(
    JSON.stringify({
      event: "DISPATCH_SUBMITTED",
      dispatchId,
      clientSlug: cfg.clientSlug,
      issue: waterSource,
      photosCount: parsedPhotos.photos.length,
      photoBytes: totalPhotoBytes,
      delivery,
    })
  );

  // Never falsely confirm to homeowner if live channels ARE configured and ALL of them failed
  if (delivery.hasLiveChannel && delivery.totalDelivered === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "Could not alert the on-call phone system right now. Please tap Call Line above immediately.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  recordSubmission(cfg.clientSlug, e164, dispatchId, address);

  return NextResponse.json(
    {
      ok: true,
      dispatchId,
      delivery: {
        photosCount: parsedPhotos.photos.length,
        dispatchMode: delivery.dispatchMode,
        telegramMode: delivery.telegramMode,
        smsMode: delivery.smsMode,
        emailMode: delivery.emailMode,
        smsAttempted: delivery.smsAttempted,
        smsDelivered: delivery.smsDelivered,
        emailsAttempted: delivery.emailsAttempted,
        emailsDelivered: delivery.emailsDelivered,
        resendDelivered: delivery.resendDelivered,
        smtpDelivered: delivery.smtpDelivered,
        telegramDelivered: delivery.telegramDelivered,
        pushDelivered: delivery.pushDelivered,
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
