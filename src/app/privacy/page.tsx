import Link from "next/link";
import { getPortalConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function PrivacyPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>;
}) {
  const { client } = await searchParams;
  const cfg = getPortalConfig(client);
  const backHref = cfg.clientSlug !== "default" ? `/intake/${encodeURIComponent(cfg.clientSlug)}` : "/";
  return (
    <main className="max-w-2xl mx-auto px-5 py-10 space-y-5 text-sm text-slate-300 leading-relaxed">
      <h1 className="text-2xl font-extrabold text-white">Privacy Policy — {cfg.companyName}</h1>
      <p>
        {cfg.companyName} ({cfg.cityLabel}) respects your privacy. Information submitted through our emergency
        dispatch intake form—including your phone number, service address, issue description, and uploaded photos—is
        used solely to coordinate plumbing and emergency service dispatch.
      </p>
      <p className="font-semibold text-white">
        No mobile information will be shared with third parties/affiliates for marketing/promotional purposes.
        Information sharing with subcontractors only applies to direct support services needed to respond to your
        service request. Text messaging originator opt-in data and consent will not be shared with any third parties.
      </p>
      <p>
        You may reply <strong>STOP</strong> to any SMS message at any time to opt out of text updates, or reply{" "}
        <strong>HELP</strong> for assistance. For questions, contact our office at {cfg.officePhone}.
      </p>
      <Link href={backHref} className="inline-block text-blue-400 underline font-semibold">
        &larr; Return to Emergency Dispatch Intake
      </Link>
    </main>
  );
}
