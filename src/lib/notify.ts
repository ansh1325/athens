import nodemailer from "nodemailer";
import { PortalConfig } from "./config";
import {
  escapeHtml,
  isReservedTestEmail,
  isReservedTestPhone,
  normalizeUsE164,
  stripHeaderInjection,
  ValidatedPhoto,
} from "./security";

export interface DispatchSubmission {
  dispatchId: string;
  companyName: string;
  callerPhone: string;
  address: string;
  waterSource: string;
  notes: string;
  photos: ValidatedPhoto[];
}

export interface DispatchDeliveryReport {
  hasLiveChannel: boolean;
  totalDelivered: number;
  smsAttempted: number;
  smsDelivered: number;
  smsMode: "live" | "dry_run" | "unconfigured";
  emailsAttempted: number;
  emailsDelivered: number;
  resendAttempted: number;
  resendDelivered: number;
  smtpAttempted: number;
  smtpDelivered: number;
  emailMode: "smtp" | "resend" | "smtp+resend" | "dry_run";
  telegramDelivered: boolean;
  pushDelivered: boolean;
}

export async function sendTwilioSms(
  cfg: PortalConfig,
  toNumber: string,
  bodyText: string
): Promise<{ ok: boolean; mode: "live" | "dry_run" | "error"; detail?: string }> {
  const toE164 = normalizeUsE164(toNumber);
  const fromE164 = normalizeUsE164(cfg.twilioFromNumber);
  if (!toE164) {
    return { ok: false, mode: "error", detail: "Invalid destination phone number" };
  }
  if (cfg.dryRun || isReservedTestPhone(toE164) || !cfg.twilioSid || !cfg.twilioAuthToken || !fromE164) {
    console.info(`[DISPATCH][SMS][DRY_RUN] to=${toE164} body=${JSON.stringify(bodyText.slice(0, 140))}`);
    return { ok: false, mode: "dry_run", detail: "Twilio dry-run / test recipient or unconfigured" };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 7500);
  try {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Messages.json`;
    const auth = Buffer.from(`${cfg.twilioSid}:${cfg.twilioAuthToken}`, "utf8").toString("base64");
    const form = new URLSearchParams({
      To: toE164,
      From: fromE164,
      Body: bodyText.slice(0, 1500),
    });
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: ac.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      console.error(`[DISPATCH][SMS][ERR] status=${resp.status} to=${toE164} msg=${txt.slice(0, 200)}`);
      return { ok: false, mode: "error", detail: `HTTP ${resp.status}` };
    }
    return { ok: true, mode: "live" };
  } catch (err) {
    console.error(`[DISPATCH][SMS][EX] to=${toE164} err=${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, mode: "error", detail: "Network timeout or error" };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaResend(
  cfg: PortalConfig,
  toEmail: string,
  subject: string,
  textBody: string,
  htmlBody: string,
  sub: DispatchSubmission
): Promise<{ ok: boolean; errorDetail?: string }> {
  if (cfg.dryRun || isReservedTestEmail(toEmail) || !cfg.resendApiKey) return { ok: false };
  const fromAddr = cfg.resendFromEmail || "Dispatch Alerts <onboarding@resend.dev>";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 7500);
  try {
    const payload: Record<string, unknown> = {
      from: fromAddr,
      to: [toEmail],
      subject,
      text: textBody,
      html: htmlBody,
    };
    if (sub.photos.length > 0) {
      payload.attachments = sub.photos.map((p, idx) => ({
        filename: `damage-${sub.dispatchId}-${idx + 1}.${p.ext || "jpg"}`,
        content: p.buffer.toString("base64"),
      }));
    }
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      let msg = txt.slice(0, 220);
      try {
        const parsed = JSON.parse(txt) as { message?: string };
        if (parsed?.message) msg = String(parsed.message).slice(0, 220);
      } catch {
        // plain text error response
      }
      const errorDetail = `Resend -> ${toEmail} HTTP ${resp.status}: ${msg}`;
      console.error(`[DISPATCH][RESEND][ERR] ${errorDetail}`);
      return { ok: false, errorDetail };
    }
    return { ok: true };
  } catch (err) {
    const errorDetail = `Resend -> ${toEmail}: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`[DISPATCH][RESEND][EX] ${errorDetail}`);
    return { ok: false, errorDetail };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaSmtp(
  cfg: PortalConfig,
  recipients: string[],
  subject: string,
  textBody: string,
  htmlBody: string,
  sub: DispatchSubmission
): Promise<{ sent: number; errors: string[] }> {
  const safeRecipients = recipients.filter((rcpt) => !isReservedTestEmail(rcpt));
  if (cfg.dryRun || !cfg.smtpUser || !cfg.smtpPass || safeRecipients.length === 0) {
    return { sent: 0, errors: [] };
  }
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpPort === 465,
    auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
    connectionTimeout: 5500,
    greetingTimeout: 5500,
    socketTimeout: 6500,
  });

  const attachments =
    sub.photos.length > 0
      ? sub.photos.map((p, idx) => ({
          filename: `damage-${sub.dispatchId}-${idx + 1}.${p.ext || "jpg"}`,
          content: p.buffer,
          contentType: p.mime || "image/jpeg",
          cid: `damagephoto${idx + 1}@dispatch`,
        }))
      : undefined;

  const sends = await Promise.allSettled(
    safeRecipients.map((rcpt) =>
      transporter.sendMail({
        from: `"${stripHeaderInjection(cfg.companyName, 60)} Dispatch" <${cfg.smtpUser}>`,
        to: rcpt,
        subject,
        text: textBody,
        html: htmlBody,
        attachments,
      })
    )
  );
  let sent = 0;
  const errors: string[] = [];
  for (let i = 0; i < sends.length; i += 1) {
    const res = sends[i];
    if (res.status === "fulfilled") {
      sent += 1;
    } else {
      const errMsg = res.reason instanceof Error ? res.reason.message : String(res.reason);
      const detail = `SMTP -> ${safeRecipients[i]}: ${errMsg.slice(0, 180)}`;
      console.error(`[DISPATCH][SMTP][ERR] ${detail}`);
      errors.push(detail);
    }
  }
  return { sent, errors };
}

export async function sendViaTelegramText(
  cfg: PortalConfig,
  text: string,
  targetChatIds?: string[]
): Promise<boolean> {
  const chats = targetChatIds ?? Array.from(new Set([...cfg.telegramChatIds, ...(cfg.adminTelegramChatId ? [cfg.adminTelegramChatId] : [])]));
  if (cfg.dryRun || !cfg.telegramBotToken || chats.length === 0) return false;
  const base = `https://api.telegram.org/bot${encodeURIComponent(cfg.telegramBotToken)}`;
  const results = await Promise.allSettled(
    chats.map(async (chatId) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 7000);
      try {
        const postMsg = (cid: string) =>
          fetch(`${base}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: cid, text: text.slice(0, 4000) }),
            signal: ac.signal,
          });
        let resp = await postMsg(chatId);
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => null)) as {
            parameters?: { migrate_to_chat_id?: number };
          } | null;
          const migratedId = errJson?.parameters?.migrate_to_chat_id;
          if (migratedId) {
            resp = await postMsg(String(migratedId));
          }
        }
        return resp.ok;
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return results.some((r) => r.status === "fulfilled" && r.value);
}

async function sendViaTelegram(
  cfg: PortalConfig,
  sub: DispatchSubmission,
  captionText: string
): Promise<boolean> {
  const chats = Array.from(new Set([...cfg.telegramChatIds, ...(cfg.adminTelegramChatId ? [cfg.adminTelegramChatId] : [])]));
  if (cfg.dryRun || !cfg.telegramBotToken || chats.length === 0) return false;
  if (sub.photos.length === 0) {
    return sendViaTelegramText(cfg, captionText, chats);
  }
  const base = `https://api.telegram.org/bot${encodeURIComponent(cfg.telegramBotToken)}`;

  const postToChat = async (cid: string, signal: AbortSignal): Promise<{ ok: boolean; migratedId?: string; errText?: string; status?: number }> => {
    const fd = new FormData();
    fd.append("chat_id", cid);
    if (sub.photos.length === 1) {
      const p = sub.photos[0];
      fd.append("caption", captionText.slice(0, 1000));
      fd.append(
        "photo",
        new Blob([new Uint8Array(p.buffer)], { type: p.mime || "image/jpeg" }),
        `damage-${sub.dispatchId}-1.${p.ext || "jpg"}`
      );
      const resp = await fetch(`${base}/sendPhoto`, { method: "POST", body: fd, signal });
      if (resp.ok) return { ok: true };
      const txt = await resp.text().catch(() => "");
      let migratedId: string | undefined;
      try {
        const parsed = JSON.parse(txt) as { parameters?: { migrate_to_chat_id?: number } };
        if (parsed?.parameters?.migrate_to_chat_id) migratedId = String(parsed.parameters.migrate_to_chat_id);
      } catch {
        // ignore JSON parse errors
      }
      return { ok: false, migratedId, errText: txt, status: resp.status };
    }

    const media = sub.photos.slice(0, 4).map((p, idx) => {
      const fieldName = `photo${idx}`;
      fd.append(
        fieldName,
        new Blob([new Uint8Array(p.buffer)], { type: p.mime || "image/jpeg" }),
        `damage-${sub.dispatchId}-${idx + 1}.${p.ext || "jpg"}`
      );
      return idx === 0
        ? { type: "photo", media: `attach://${fieldName}`, caption: captionText.slice(0, 1000) }
        : { type: "photo", media: `attach://${fieldName}` };
    });
    fd.append("media", JSON.stringify(media));
    const resp = await fetch(`${base}/sendMediaGroup`, { method: "POST", body: fd, signal });
    if (resp.ok) return { ok: true };
    const txt = await resp.text().catch(() => "");
    let migratedId: string | undefined;
    try {
      const parsed = JSON.parse(txt) as { parameters?: { migrate_to_chat_id?: number } };
      if (parsed?.parameters?.migrate_to_chat_id) migratedId = String(parsed.parameters.migrate_to_chat_id);
    } catch {
      // ignore JSON parse errors
    }
    return { ok: false, migratedId, errText: txt, status: resp.status };
  };

  const results = await Promise.allSettled(
    chats.map(async (chatId) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      try {
        let res = await postToChat(chatId, ac.signal);
        if (!res.ok && res.migratedId) {
          res = await postToChat(res.migratedId, ac.signal);
        }
        if (!res.ok) {
          console.error(`[DISPATCH][TELEGRAM][ERR] chat=${chatId} status=${res.status} err=${(res.errText || "").slice(0, 200)}`);
          return false;
        }
        return true;
      } catch (err) {
        console.error(`[DISPATCH][TELEGRAM][EX] chat=${chatId} err=${err instanceof Error ? err.message : String(err)}`);
        return false;
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return results.some((r) => r.status === "fulfilled" && r.value);
}

export async function dispatchToTeam(
  cfg: PortalConfig,
  sub: DispatchSubmission
): Promise<DispatchDeliveryReport> {
  const safeCaller = stripHeaderInjection(sub.callerPhone, 40);
  const safeAddr = stripHeaderInjection(sub.address, 200);
  const safeSource = stripHeaderInjection(sub.waterSource, 100);
  const safeCompany = stripHeaderInjection(sub.companyName || cfg.companyName, 100);
  const safeNotes = stripHeaderInjection(sub.notes, 400);

  const photoCount = sub.photos.length;
  const e164Phone = normalizeUsE164(safeCaller) || safeCaller;
  const mapsUrl = `https://maps.google.com/?q=${encodeURIComponent(safeAddr)}`;
  // Strict GSM-7 ASCII (no emojis / smart dashes / URLs) keeps Twilio crew SMS inside minimal segments & zero spam filtering
  // Using E.164 (+1...) makes phone numbers one-tap dialable in iOS Messages & Telegram
  const smsText = [
    `[${sub.dispatchId}] EMERGENCY LEAD - ${safeCompany}`,
    `Issue: ${safeSource}`,
    `Addr: ${safeAddr}`,
    `Call: ${e164Phone}`,
    safeNotes ? `Note: ${safeNotes}` : null,
    photoCount > 0 ? `${photoCount} photo(s) attached.` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const telegramText = `${smsText}\nMap: ${mapsUrl}`;

  const emailSubject = stripHeaderInjection(
    `NEW EMERGENCY LEAD: ${safeSource} - ${safeAddr} (${safeCaller})`,
    160
  );

  const textBody = [
    `ID: ${sub.dispatchId}`,
    `Company: ${safeCompany}`,
    `Emergency Type: ${safeSource}`,
    `Address: ${safeAddr}`,
    `Directions: ${mapsUrl}`,
    `Caller Phone: ${safeCaller}`,
    safeNotes ? `Details: ${safeNotes}` : "",
    `Photos: ${photoCount > 0 ? `${photoCount} attached below` : "None"}`,
    "",
    `Tap to call back: tel:${normalizeUsE164(safeCaller) || safeCaller}`,
  ]
    .filter((l) => l !== "")
    .join("\n");

  const telClean = normalizeUsE164(safeCaller) || safeCaller.replace(/[^\d+]/g, "");
  const htmlBody = `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;background:#0f172a;color:#f8fafc;padding:24px;border-radius:14px;">
    <div style="display:inline-block;background:#ef4444;color:#fff;font-weight:700;font-size:12px;padding:4px 10px;border-radius:999px;letter-spacing:0.5px;">NEW EMERGENCY DISPATCH • ${escapeHtml(sub.dispatchId)}</div>
    <h2 style="margin:12px 0 4px;color:#ffffff;">${escapeHtml(safeSource)}</h2>
    <p style="margin:0 0 18px;color:#94a3b8;font-size:13px;">${escapeHtml(safeCompany)}</p>
    <table style="width:100%;border-collapse:collapse;background:#1e293b;border-radius:10px;overflow:hidden;font-size:14px;">
      <tr><td style="padding:10px 14px;color:#94a3b8;border-bottom:1px solid #334155;">Address</td><td style="padding:10px 14px;font-weight:700;border-bottom:1px solid #334155;"><a href="${escapeHtml(mapsUrl)}" style="color:#93c5fd;text-decoration:underline;">${escapeHtml(safeAddr)}</a></td></tr>
      <tr><td style="padding:10px 14px;color:#94a3b8;border-bottom:1px solid #334155;">Caller Cell</td><td style="padding:10px 14px;font-weight:700;color:#34d399;border-bottom:1px solid #334155;">${escapeHtml(safeCaller)}</td></tr>
      ${safeNotes ? `<tr><td style="padding:10px 14px;color:#94a3b8;border-bottom:1px solid #334155;">Caller Note</td><td style="padding:10px 14px;border-bottom:1px solid #334155;">${escapeHtml(safeNotes)}</td></tr>` : ""}
      <tr><td style="padding:10px 14px;color:#94a3b8;">Photos</td><td style="padding:10px 14px;">${photoCount > 0 ? `${photoCount} photo(s) attached` : "Not provided"}</td></tr>
    </table>
    <div style="margin-top:18px;display:flex;gap:10px;">
      <a href="tel:${escapeHtml(telClean)}" style="display:block;flex:1;text-align:center;background:#10b981;color:#022c22;font-weight:800;padding:14px 18px;border-radius:10px;text-decoration:none;">Call Homeowner: ${escapeHtml(safeCaller)}</a>
    </div>
    <div style="margin-top:10px;">
      <a href="${escapeHtml(mapsUrl)}" style="display:block;text-align:center;background:#1e293b;color:#cbd5e1;font-weight:700;padding:11px 16px;border-radius:10px;text-decoration:none;border:1px solid #334155;">Open Address in Google Maps</a>
    </div>
  </div>`;

  // Email Routing & Failover:
  // 1. If RESEND_TO_EMAILS / SMTP_BACKUP_EMAILS are explicitly set (split routing/testing),
  //    route each transport directly to its dedicated target list.
  // 2. Otherwise use DISPATCH_EMAILS with automatic failover (Resend primary when RESEND_FROM_EMAIL is set -> Gmail SMTP backup).
  const liveTechPhones = cfg.techPhones.filter((p) => !isReservedTestPhone(p));
  const liveDispatchEmails = cfg.dispatchEmails.filter((e) => !isReservedTestEmail(e));
  const liveResendOverrides = cfg.resendToEmails.filter((e) => !isReservedTestEmail(e));
  const liveSmtpOverrides = cfg.smtpBackupEmails.filter((e) => !isReservedTestEmail(e));

  const configuredEmailTargets = Array.from(
    new Set([...cfg.dispatchEmails, ...cfg.resendToEmails, ...cfg.smtpBackupEmails])
  );
  const hasExplicitSplit = liveResendOverrides.length > 0 || liveSmtpOverrides.length > 0;
  const smtpCredsReady = Boolean(!cfg.dryRun && cfg.smtpUser && cfg.smtpPass);
  const resendCredsReady = Boolean(!cfg.dryRun && cfg.resendApiKey);

  const hasSmtp = smtpCredsReady && (liveSmtpOverrides.length > 0 || liveDispatchEmails.length > 0 || liveResendOverrides.length > 0);
  const hasResend = resendCredsReady && (liveResendOverrides.length > 0 || liveDispatchEmails.length > 0);

  const emailJob = (async () => {
    let emailsDelivered = 0;
    let resendAttempted = 0;
    let resendDelivered = 0;
    let smtpAttempted = 0;
    let smtpDelivered = 0;
    let usedSmtp = false;
    let usedResend = false;
    const errors: string[] = [];

    if (hasExplicitSplit) {
      const resendTargets = Array.from(
        new Set([
          ...liveResendOverrides,
          ...(cfg.resendFromEmail ? liveDispatchEmails : []),
        ])
      );
      const smtpTargets = Array.from(
        new Set([
          ...liveSmtpOverrides,
          ...(!cfg.resendFromEmail ? liveDispatchEmails : []),
        ])
      );

      const failedResendTargets = new Set<string>();
      const jobs: Promise<void>[] = [];
      if (resendCredsReady && resendTargets.length > 0) {
        usedResend = true;
        resendAttempted = resendTargets.length;
        jobs.push(
          Promise.allSettled(
            resendTargets.map((em) => sendViaResend(cfg, em, emailSubject, textBody, htmlBody, sub))
          ).then((resArr) => {
            resArr.forEach((r, idx) => {
              if (r.status === "fulfilled" && r.value.ok) {
                resendDelivered += 1;
              } else {
                failedResendTargets.add(resendTargets[idx]);
                if (r.status === "fulfilled" && r.value.errorDetail) {
                  errors.push(r.value.errorDetail);
                }
              }
            });
          })
        );
      }
      if (smtpCredsReady && smtpTargets.length > 0) {
        usedSmtp = true;
        smtpAttempted += smtpTargets.length;
        jobs.push(
          sendViaSmtp(cfg, smtpTargets, emailSubject, textBody, htmlBody, sub).then((r) => {
            smtpDelivered += r.sent;
            errors.push(...r.errors);
          })
        );
      }
      await Promise.all(jobs);

      // Failover production DISPATCH_EMAILS (or single RESEND_TO_EMAILS when no SMTP_BACKUP_EMAILS exists)
      const failoverTargets = [
        ...liveDispatchEmails.filter((em) => failedResendTargets.has(em)),
        ...(smtpTargets.length === 0 && resendDelivered === 0 ? liveResendOverrides.filter((em) => failedResendTargets.has(em)) : []),
      ].filter((em) => !smtpTargets.includes(em));

      if (smtpCredsReady && failoverTargets.length > 0) {
        usedSmtp = true;
        smtpAttempted += failoverTargets.length;
        const rFailover = await sendViaSmtp(cfg, failoverTargets, emailSubject, textBody, htmlBody, sub);
        smtpDelivered += rFailover.sent;
        errors.push(...rFailover.errors);
      }
      emailsDelivered = resendDelivered + smtpDelivered;
    } else {
      if (resendCredsReady && liveDispatchEmails.length > 0 && (cfg.resendFromEmail || !smtpCredsReady)) {
        usedResend = true;
        resendAttempted = liveDispatchEmails.length;
        const resArr = await Promise.allSettled(
          liveDispatchEmails.map((em) => sendViaResend(cfg, em, emailSubject, textBody, htmlBody, sub))
        );
        for (const r of resArr) {
          if (r.status === "fulfilled" && r.value.ok) {
            resendDelivered += 1;
          } else if (r.status === "fulfilled" && r.value.errorDetail) {
            errors.push(r.value.errorDetail);
          }
        }
      }

      if (resendDelivered === 0 && smtpCredsReady && liveDispatchEmails.length > 0) {
        usedSmtp = true;
        smtpAttempted = liveDispatchEmails.length;
        const rSmtp = await sendViaSmtp(cfg, liveDispatchEmails, emailSubject, textBody, htmlBody, sub);
        smtpDelivered = rSmtp.sent;
        errors.push(...rSmtp.errors);
      }

      if (resendDelivered === 0 && smtpDelivered === 0 && resendCredsReady && liveDispatchEmails.length > 0 && !usedResend) {
        usedResend = true;
        resendAttempted = liveDispatchEmails.length;
        const resArr = await Promise.allSettled(
          liveDispatchEmails.map((em) => sendViaResend(cfg, em, emailSubject, textBody, htmlBody, sub))
        );
        for (const r of resArr) {
          if (r.status === "fulfilled" && r.value.ok) {
            resendDelivered += 1;
          } else if (r.status === "fulfilled" && r.value.errorDetail) {
            errors.push(r.value.errorDetail);
          }
        }
      }
      emailsDelivered = resendDelivered + smtpDelivered;
    }

    if (configuredEmailTargets.length > 0 && !usedSmtp && !usedResend) {
      console.info(
        `[DISPATCH][EMAIL][DRY_RUN] to=${configuredEmailTargets.join(",")} subject=${JSON.stringify(emailSubject)}`
      );
    }
    return { emailsDelivered, resendAttempted, resendDelivered, smtpAttempted, smtpDelivered, usedSmtp, usedResend, errors };
  })();

  const smsJob = Promise.allSettled(cfg.techPhones.map((ph) => sendTwilioSms(cfg, ph, smsText)));
  const telegramJob = sendViaTelegram(cfg, sub, telegramText);
  const pushJob = (async () => {
    if (cfg.dryRun || !cfg.ntfyTopic) return false;
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 5000);
    try {
      const rPush = await fetch(`https://ntfy.sh/${encodeURIComponent(cfg.ntfyTopic)}`, {
        method: "POST",
        headers: {
          Title: `NEW LEAD: ${safeSource}`,
          Priority: "urgent",
          Tags: "rotating_light,droplet",
        },
        body: smsText,
        signal: ac.signal,
      });
      return rPush.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  })();

  // Run all notification transports in parallel to stay well under Vercel 10s serverless limits
  const [smsResults, emailRes, telegramDelivered, pushDelivered] = await Promise.all([
    smsJob,
    emailJob,
    telegramJob,
    pushJob,
  ]);

  if (!cfg.dryRun && emailRes.errors.length > 0 && cfg.adminTelegramChatId) {
    await sendViaTelegramText(
      cfg,
      `[EMAIL DELIVERY WARNING] ${safeCompany} (${sub.dispatchId})\n${emailRes.errors.join("\n")}`,
      [cfg.adminTelegramChatId]
    ).catch(() => false);
  }

  let smsDelivered = 0;
  for (const r of smsResults) {
    if (r.status === "fulfilled" && r.value.ok) smsDelivered += 1;
  }

  const smsLiveConfigured = Boolean(
    !cfg.dryRun && liveTechPhones.length > 0 && cfg.twilioSid && cfg.twilioAuthToken && normalizeUsE164(cfg.twilioFromNumber)
  );
  const emailLiveConfigured =
    (!cfg.dryRun && resendCredsReady && liveResendOverrides.length > 0) ||
    (!cfg.dryRun && smtpCredsReady && liveSmtpOverrides.length > 0) ||
    (!cfg.dryRun && liveDispatchEmails.length > 0 && (smtpCredsReady || resendCredsReady));
  const telegramLiveConfigured = Boolean(
    !cfg.dryRun && cfg.telegramBotToken && (cfg.telegramChatIds.length > 0 || cfg.adminTelegramChatId)
  );
  const pushLiveConfigured = Boolean(!cfg.dryRun && cfg.ntfyTopic);

  const hasLiveChannel =
    smsLiveConfigured || emailLiveConfigured || telegramLiveConfigured || pushLiveConfigured;
  const totalDelivered =
    smsDelivered + emailRes.emailsDelivered + (telegramDelivered ? 1 : 0) + (pushDelivered ? 1 : 0);

  const smsMode: DispatchDeliveryReport["smsMode"] =
    cfg.techPhones.length === 0 ? "unconfigured" : smsLiveConfigured ? "live" : "dry_run";
  const emailMode: DispatchDeliveryReport["emailMode"] =
    emailRes.usedSmtp && emailRes.usedResend
      ? "smtp+resend"
      : emailRes.usedSmtp
      ? "smtp"
      : emailRes.usedResend
      ? "resend"
      : "dry_run";

  const effectiveEmailAttempts =
    emailRes.resendAttempted + emailRes.smtpAttempted || configuredEmailTargets.length;

  return {
    hasLiveChannel,
    totalDelivered,
    smsAttempted: cfg.techPhones.length,
    smsDelivered,
    smsMode,
    emailsAttempted: effectiveEmailAttempts,
    emailsDelivered: emailRes.emailsDelivered,
    resendAttempted: emailRes.resendAttempted,
    resendDelivered: emailRes.resendDelivered,
    smtpAttempted: emailRes.smtpAttempted,
    smtpDelivered: emailRes.smtpDelivered,
    emailMode,
    telegramDelivered,
    pushDelivered,
  };
}
