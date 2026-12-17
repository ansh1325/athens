import { NextRequest, NextResponse } from "next/server";
import { getPortalConfig } from "@/lib/config";

export async function GET(req: NextRequest) {
  const clientParam = req.nextUrl.searchParams.get("client") || "";
  const cfg = getPortalConfig(clientParam);
  const uniqueEmailCount = new Set([
    ...cfg.dispatchEmails,
    ...cfg.resendToEmails,
    ...cfg.smtpBackupEmails,
  ]).size;
  const allowEmail = cfg.dispatchChannelMode !== "sms";
  const allowSms = cfg.dispatchChannelMode !== "email";
  const resendConfigured = !cfg.dryRun && allowEmail && Boolean(cfg.resendApiKey);
  const smtpConfigured = !cfg.dryRun && allowEmail && Boolean(cfg.smtpUser && cfg.smtpPass);
  return NextResponse.json(
    {
      ok: true,
      client: cfg.clientSlug,
      dryRun: cfg.dryRun,
      company: cfg.companyName,
      city: cfg.cityLabel,
      dispatchMode: cfg.dispatchChannelMode,
      telegramMode: cfg.telegramMode,
      emailConfigured: resendConfigured || smtpConfigured,
      resendConfigured,
      resendDomainVerifiedSender: Boolean(cfg.resendFromEmail),
      smtpConfigured,
      smsConfigured: !cfg.dryRun && allowSms && Boolean(cfg.twilioSid && cfg.twilioAuthToken && cfg.twilioFromNumber),
      telegramConfigured:
        !cfg.dryRun &&
        cfg.telegramMode !== "off" &&
        Boolean(cfg.telegramBotToken && (cfg.telegramChatIds.length > 0 || cfg.adminTelegramChatId)),
      techRecipientsCount: cfg.techPhones.length,
      emailRecipientsCount: uniqueEmailCount,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
