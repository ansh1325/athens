import { NextResponse } from "next/server";
import { getPortalConfig } from "@/lib/config";

export async function GET() {
  const cfg = getPortalConfig();
  const uniqueEmailCount = new Set([
    ...cfg.dispatchEmails,
    ...cfg.resendToEmails,
    ...cfg.smtpBackupEmails,
  ]).size;
  return NextResponse.json(
    {
      ok: true,
      dryRun: cfg.dryRun,
      company: cfg.companyName,
      city: cfg.cityLabel,
      emailConfigured: !cfg.dryRun && Boolean((cfg.smtpUser && cfg.smtpPass) || cfg.resendApiKey),
      smsConfigured: !cfg.dryRun && Boolean(cfg.twilioSid && cfg.twilioAuthToken && cfg.twilioFromNumber),
      techRecipientsCount: cfg.techPhones.length,
      emailRecipientsCount: uniqueEmailCount,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
