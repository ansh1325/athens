import { parseEmailList, parsePhoneList, sanitizeImageUrl, stripHeaderInjection } from "./security";

export type DispatchChannelMode = "both" | "sms" | "email";
export type TelegramMode = "always" | "backup" | "off";

export interface PortalConfig {
  clientSlug: string;
  dryRun: boolean;
  dispatchChannelMode: DispatchChannelMode;
  telegramMode: TelegramMode;
  companyName: string;
  cityLabel: string;
  officePhone: string;
  logoUrl: string;
  publicBaseUrl: string;
  techPhones: string[];
  dispatchEmails: string[];
  resendToEmails: string[];
  smtpBackupEmails: string[];
  simulRingPhones: string[];
  directMissedCallMode: boolean;
  twilioSid: string;
  twilioAuthToken: string;
  twilioFromNumber: string;
  verifyTwilioSignature: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  resendApiKey: string;
  resendFromEmail: string;
  telegramBotToken: string;
  telegramChatIds: string[];
  adminTelegramChatId: string;
  logMissedCallsToAdmin: boolean;
  ntfyTopic: string;
}

interface RawClientOverride {
  dispatchMode?: string;
  telegramMode?: string;
  companyName?: string;
  cityLabel?: string;
  officePhone?: string;
  logoUrl?: string;
  techPhones?: string | string[];
  dispatchEmails?: string | string[];
  resendToEmails?: string | string[];
  smtpBackupEmails?: string | string[];
  simulRingPhones?: string | string[];
  directMissedCallMode?: boolean;
  twilioFromNumber?: string;
  resendApiKey?: string;
  resendFromEmail?: string;
  telegramChatId?: string;
  telegramChatIds?: string | string[];
  ntfyTopic?: string;
}

function parseDispatchMode(raw: unknown, fallback: DispatchChannelMode = "both"): DispatchChannelMode {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "sms" || v === "email" || v === "both") return v;
  return fallback;
}

function parseTelegramMode(raw: unknown, fallback: TelegramMode = "always"): TelegramMode {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "always" || v === "backup" || v === "off") return v;
  return fallback;
}

function normalizeSlug(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function parseChatIds(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[,;\s]+/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function loadClientOverrides(): Record<string, RawClientOverride> {
  const raw = (process.env.CLIENTS_CONFIG_JSON || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, RawClientOverride>;
    }
  } catch (err) {
    console.error("[CONFIG] Invalid CLIENTS_CONFIG_JSON:", err instanceof Error ? err.message : String(err));
  }
  return {};
}

function parseListField(val: string | string[] | undefined, parser: (x: unknown) => string[]): string[] {
  if (!val) return [];
  if (Array.isArray(val)) return parser(val.join(","));
  return parser(val);
}

export function getPortalConfig(slugInput?: unknown): PortalConfig {
  const portNum = Number.parseInt(process.env.SMTP_PORT || "465", 10);
  const cleanSlug = normalizeSlug(slugInput);
  const overrides = cleanSlug ? loadClientOverrides() : {};
  const ov = cleanSlug ? overrides[cleanSlug] : undefined;

  const rawPublic = (process.env.PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
  const isLocalPublic = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(rawPublic);
  const vercelHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  const resolvedPublicBase =
    rawPublic && !(process.env.VERCEL === "1" && isLocalPublic)
      ? rawPublic
      : vercelHost
      ? `https://${vercelHost}`
      : "";

  const base: PortalConfig = {
    clientSlug: cleanSlug || "default",
    dryRun: (process.env.DISPATCH_DRY_RUN || "false").toLowerCase() === "true",
    dispatchChannelMode: parseDispatchMode(process.env.DISPATCH_CHANNEL_MODE || process.env.DISPATCH_MODE, "both"),
    telegramMode: parseTelegramMode(process.env.TELEGRAM_MODE, "always"),
    companyName: (process.env.NEXT_PUBLIC_COMPANY_NAME || "Athens Plumbing & Well Service").trim(),
    cityLabel: (process.env.NEXT_PUBLIC_CITY_LABEL || "Athens, GA").trim(),
    officePhone: (process.env.NEXT_PUBLIC_OFFICE_PHONE || "(706) 555-0194").trim(),
    logoUrl: sanitizeImageUrl(process.env.NEXT_PUBLIC_LOGO_URL || ""),
    publicBaseUrl: resolvedPublicBase,
    techPhones: parsePhoneList(process.env.TECH_PHONES || ""),
    dispatchEmails: parseEmailList(process.env.DISPATCH_EMAILS || ""),
    resendToEmails: parseEmailList(process.env.RESEND_TO_EMAILS || ""),
    smtpBackupEmails: parseEmailList(process.env.SMTP_BACKUP_EMAILS || ""),
    simulRingPhones: parsePhoneList(process.env.SIMUL_RING_PHONES || ""),
    directMissedCallMode: (process.env.DIRECT_MISSED_CALL_MODE || "true").toLowerCase() !== "false",
    twilioSid: (process.env.TWILIO_ACCOUNT_SID || "").trim(),
    twilioAuthToken: (process.env.TWILIO_AUTH_TOKEN || "").trim(),
    twilioFromNumber: (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_PHONE_NUMBER || "").trim(),
    verifyTwilioSignature: (process.env.VERIFY_TWILIO_SIGNATURE || "false").toLowerCase() === "true",
    smtpHost: (process.env.SMTP_HOST || "smtp.gmail.com").trim(),
    smtpPort: Number.isFinite(portNum) && portNum > 0 ? portNum : 465,
    smtpUser: (process.env.SMTP_USER || "").trim(),
    smtpPass: (process.env.SMTP_PASS || "").trim(),
    resendApiKey: (process.env.RESEND_API_KEY || "").trim(),
    resendFromEmail: (process.env.RESEND_FROM_EMAIL || "").trim(),
    telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    telegramChatIds: parseChatIds(process.env.TELEGRAM_CHAT_ID || ""),
    adminTelegramChatId: (process.env.ADMIN_TELEGRAM_CHAT_ID || "").trim(),
    logMissedCallsToAdmin: (process.env.LOG_MISSED_CALLS_TO_ADMIN || "true").toLowerCase() !== "false",
    ntfyTopic: (process.env.NTFY_TOPIC || "").trim(),
  };

  if (!ov) return base;

  return {
    ...base,
    dispatchChannelMode: ov.dispatchMode !== undefined ? parseDispatchMode(ov.dispatchMode, base.dispatchChannelMode) : base.dispatchChannelMode,
    telegramMode: ov.telegramMode !== undefined ? parseTelegramMode(ov.telegramMode, base.telegramMode) : base.telegramMode,
    companyName: ov.companyName ? stripHeaderInjection(ov.companyName, 100) : base.companyName,
    cityLabel: ov.cityLabel ? stripHeaderInjection(ov.cityLabel, 80) : base.cityLabel,
    officePhone: ov.officePhone ? stripHeaderInjection(ov.officePhone, 40) : base.officePhone,
    logoUrl: ov.logoUrl !== undefined ? sanitizeImageUrl(ov.logoUrl) : base.logoUrl,
    techPhones: ov.techPhones !== undefined ? parseListField(ov.techPhones, parsePhoneList) : base.techPhones,
    dispatchEmails:
      ov.dispatchEmails !== undefined ? parseListField(ov.dispatchEmails, parseEmailList) : base.dispatchEmails,
    resendToEmails:
      ov.resendToEmails !== undefined ? parseListField(ov.resendToEmails, parseEmailList) : base.resendToEmails,
    smtpBackupEmails:
      ov.smtpBackupEmails !== undefined
        ? parseListField(ov.smtpBackupEmails, parseEmailList)
        : base.smtpBackupEmails,
    simulRingPhones:
      ov.simulRingPhones !== undefined ? parseListField(ov.simulRingPhones, parsePhoneList) : base.simulRingPhones,
    directMissedCallMode:
      typeof ov.directMissedCallMode === "boolean" ? ov.directMissedCallMode : base.directMissedCallMode,
    twilioFromNumber: ov.twilioFromNumber ? ov.twilioFromNumber.trim() : base.twilioFromNumber,
    resendApiKey: ov.resendApiKey !== undefined ? String(ov.resendApiKey).trim() : base.resendApiKey,
    resendFromEmail: ov.resendFromEmail !== undefined ? stripHeaderInjection(ov.resendFromEmail, 160) : base.resendFromEmail,
    telegramChatIds:
      ov.telegramChatIds !== undefined
        ? parseListField(ov.telegramChatIds, parseChatIds)
        : ov.telegramChatId !== undefined
        ? parseChatIds(ov.telegramChatId)
        : base.telegramChatIds,
    ntfyTopic: ov.ntfyTopic ? ov.ntfyTopic.trim() : base.ntfyTopic,
  };
}
