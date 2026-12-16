import { NextResponse } from "next/server";
import { getPortalConfig } from "@/lib/config";

export async function GET() {
  const cfg = getPortalConfig();
  return NextResponse.json(
    {
      ok: true,
      dryRun: cfg.dryRun,
      company: cfg.companyName,
      city: cfg.cityLabel,
      emailConfigured: !cfg.dryRun && Boolean((cfg.smtpUser && cfg.smtpPass) || cfg.resendApiKey),
      smsConfigured: !cfg.dryRun && Boolean(cfg.twilioSid && cfg.twilioAuthToken && cfg.twilioFromNumber),
      techRecipientsCount: cfg.techPhones.length,
      emailRecipientsCount: cfg.dispatchEmails.length,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
