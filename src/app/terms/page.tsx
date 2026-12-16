import Link from "next/link";
import { getPortalConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function TermsPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>;
}) {
  const { client } = await searchParams;
  const cfg = getPortalConfig(client);
  const backHref = cfg.clientSlug !== "default" ? `/intake/${encodeURIComponent(cfg.clientSlug)}` : "/";
  return (
    <main className="max-w-2xl mx-auto px-5 py-10 space-y-5 text-sm text-slate-300 leading-relaxed">
      <h1 className="text-2xl font-extrabold text-white">SMS Terms &amp; Conditions — {cfg.companyName}</h1>
      <p>
        By calling {cfg.companyName} ({cfg.cityLabel}) when our team is unable to answer immediately, or by submitting
        your phone number through our intake portal, you consent to receive one-time or service-related SMS text messages
        regarding your active plumbing or repair request.
      </p>
      <ul className="list-disc pl-5 space-y-2">
        <li>Message frequency varies based on your active service request (typically 1–3 messages per inquiry).</li>
        <li>Message and data rates may apply depending on your wireless carrier.</li>
        <li>
          To stop receiving text messages, reply <strong>STOP</strong> at any time. For assistance, reply{" "}
          <strong>HELP</strong> or call {cfg.officePhone}.
        </li>
        <li>Carriers are not liable for delayed or undelivered messages.</li>
      </ul>
      <Link href={backHref} className="inline-block text-blue-400 underline font-semibold">
        &larr; Return to Emergency Dispatch Intake
      </Link>
    </main>
  );
}
