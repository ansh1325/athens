import React, { Suspense } from "react";
import DispatchForm from "@/components/DispatchForm";
import { getPortalConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function ClientIntakePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const cfg = getPortalConfig(slug);
  return (
    <main className="min-h-screen flex flex-col justify-center px-4 py-6 sm:p-8">
      <Suspense fallback={<div className="text-center text-sm text-slate-400">Loading emergency dispatch form...</div>}>
        <DispatchForm
          clientSlug={cfg.clientSlug !== "default" ? cfg.clientSlug : undefined}
          defaultCompany={cfg.companyName}
          cityLabel={cfg.cityLabel}
          officePhone={cfg.officePhone}
          logoUrl={cfg.logoUrl}
        />
      </Suspense>
    </main>
  );
}
