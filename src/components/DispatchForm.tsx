"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Camera,
  ImagePlus,
  CheckCircle2,
  Phone,
  ShieldCheck,
  AlertTriangle,
  X,
  Loader2,
  Droplets,
} from "lucide-react";

interface DispatchFormProps {
  clientSlug?: string;
  defaultCompany: string;
  cityLabel: string;
  officePhone: string;
  logoUrl?: string;
}

interface CompressedPhotoItem {
  id: string;
  dataUrl: string;
  bytes: number;
  stats: string;
}

const MAX_PHOTOS = 4;
const MAX_TOTAL_BYTES = 2_400_000;

const ISSUE_OPTIONS = [
  "Burst Pipe / Plumbing Leak",
  "Water Heater Failure",
  "Sewage / Drain Backup",
  "Well Pump / No Water",
  "Flooding / Standing Water",
  "Other Urgent Repair",
];

function formatKb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Compresses mobile camera photos cleanly in-browser via HTML5 <canvas>
 * targeting <= 480 KB per JPEG so up to 4 photos stay safely under Vercel's 4.5 MB cap.
 */
async function compressImageFile(file: File): Promise<{ dataUrl: string; compressedBytes: number }> {
  const lowerName = (file.name || "").toLowerCase();
  const looksLikeImage =
    file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(lowerName);
  if (!looksLikeImage) {
    throw new Error("Please select an image file (JPEG, PNG, or WEBP).");
  }

  const readAsDataUrl = (f: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read selected image."));
      reader.readAsDataURL(f);
    });

  let imgSrc = "";
  try {
    imgSrc = URL.createObjectURL(file);
  } catch {
    imgSrc = await readAsDataUrl(file);
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Browser could not decode this photo format."));
      el.src = imgSrc;
    });

    const maxDim = 1280;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDim) / width));
        width = maxDim;
      } else {
        width = Math.max(1, Math.round((width * maxDim) / height));
        height = maxDim;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");

    ctx.fillStyle = "#020617";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.76;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    let approxBytes = Math.round((dataUrl.length * 3) / 4);

    while (approxBytes > 480_000 && quality > 0.44) {
      quality = Number((quality - 0.1).toFixed(2));
      dataUrl = canvas.toDataURL("image/jpeg", quality);
      approxBytes = Math.round((dataUrl.length * 3) / 4);
    }

    return { dataUrl, compressedBytes: approxBytes };
  } catch {
    if (file.size > 850_000) {
      throw new Error("Unconvertible oversized photo");
    }
    const rawData = await readAsDataUrl(file);
    return { dataUrl: rawData, compressedBytes: file.size };
  } finally {
    if (imgSrc.startsWith("blob:")) URL.revokeObjectURL(imgSrc);
  }
}

export default function DispatchForm({
  clientSlug,
  defaultCompany,
  cityLabel,
  officePhone,
  logoUrl = "",
}: DispatchFormProps) {
  const searchParams = useSearchParams();

  const [companyName, setCompanyName] = useState(defaultCompany);
  const [logoFailed, setLogoFailed] = useState(false);
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [waterSource, setWaterSource] = useState(ISSUE_OPTIONS[0]);
  const [notes, setNotes] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");

  const [photos, setPhotos] = useState<CompressedPhotoItem[]>([]);
  const [photoWarning, setPhotoWarning] = useState("");
  const [compressing, setCompressing] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [submittedId, setSubmittedId] = useState("");

  const draftStorageKey = `dispatch_form_draft_${clientSlug || "default"}_v1`;

  useEffect(() => {
    const qPhone = searchParams.get("phone")?.trim() || "";
    const qAddr = searchParams.get("address")?.trim() || "";
    const qCo = searchParams.get("company")?.trim() || "";
    let restored: { phone?: string; address?: string; waterSource?: string; notes?: string } = {};
    try {
      const raw = window.sessionStorage.getItem(draftStorageKey);
      if (raw) restored = JSON.parse(raw) as typeof restored;
    } catch {
      // ignore storage access issues
    }
    setPhone(qPhone || restored.phone || "");
    setAddress(qAddr || restored.address || "");
    if (qCo) setCompanyName(qCo);
    if (restored.waterSource && ISSUE_OPTIONS.includes(restored.waterSource)) {
      setWaterSource(restored.waterSource);
    }
    if (restored.notes) setNotes(restored.notes);
  }, [searchParams, draftStorageKey]);

  useEffect(() => {
    try {
      if (submittedId) {
        window.sessionStorage.removeItem(draftStorageKey);
      } else if (phone || address || notes) {
        window.sessionStorage.setItem(
          draftStorageKey,
          JSON.stringify({ phone, address, waterSource, notes })
        );
      }
    } catch {
      // ignore storage quota errors
    }
  }, [phone, address, waterSource, notes, submittedId, draftStorageKey]);

  const officeTelDigits = officePhone.replace(/\D/g, "");
  const officeTelHref = officeTelDigits
    ? `tel:${officeTelDigits.length === 10 ? `+1${officeTelDigits}` : `+${officeTelDigits}`}`
    : "#";

  async function handleFilesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files || []);
    e.target.value = "";
    setErrorMsg("");
    setPhotoWarning("");
    if (fileList.length === 0) return;

    const slotsLeft = MAX_PHOTOS - photos.length;
    if (slotsLeft <= 0) {
      setPhotoWarning(`Maximum ${MAX_PHOTOS} photos reached.`);
      return;
    }

    const toProcess = fileList.slice(0, slotsLeft);
    const skippedLimit = fileList.length > slotsLeft;
    let skippedFormat = false;
    setCompressing(true);

    const added: CompressedPhotoItem[] = [];
    let runningBytes = photos.reduce((acc, p) => acc + p.bytes, 0);
    let hitSizeCap = false;
    for (const file of toProcess) {
      try {
        const { dataUrl, compressedBytes } = await compressImageFile(file);
        if (!/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(dataUrl)) {
          skippedFormat = true;
          continue;
        }
        if (runningBytes + compressedBytes > MAX_TOTAL_BYTES) {
          hitSizeCap = true;
          continue;
        }
        runningBytes += compressedBytes;
        added.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          dataUrl,
          bytes: compressedBytes,
          stats: `${formatKb(file.size)} -> ${formatKb(compressedBytes)}`,
        });
      } catch {
        skippedFormat = true;
      }
    }

    if (added.length > 0) {
      setPhotos((prev) => [...prev, ...added].slice(0, MAX_PHOTOS));
    }
    if (hitSizeCap) {
      setPhotoWarning("Combined photo limit reached - keeping the crispest shots so your alert sends fast.");
    } else if (skippedFormat) {
      setPhotoWarning(
        "Some photo formats could not be attached directly - your address & phone will still alert our crew right away."
      );
    } else if (skippedLimit) {
      setPhotoWarning(`Attached first ${slotsLeft} photo(s) (maximum ${MAX_PHOTOS} per request).`);
    }
    setCompressing(false);
  }

  function removePhoto(id: string) {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  }

  async function submitWithRetry(payload: Record<string, unknown>) {
    let lastError = "Failed to send request. Please call us directly.";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetch("/api/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          dispatchId?: string;
          error?: string;
        };
        if (res.ok && data.ok) {
          return data;
        }
        lastError = data.error || `Server error (${res.status})`;
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw new Error(lastError);
        }
      } catch (err) {
        if (err instanceof Error && !err.message.startsWith("Server error") && err.message !== "Failed to fetch") {
          throw err;
        }
        lastError = err instanceof Error ? err.message : lastError;
      }
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
    throw new Error(lastError);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const effNotes =
        photoWarning && photos.length === 0 && !notes.includes("unconvertible")
          ? `${notes ? `${notes} | ` : ""}[Caller had unconvertible mobile photo format - ask on callback]`
          : notes;
      const result = await submitWithRetry({
        ...(clientSlug ? { clientSlug } : {}),
        companyName,
        phone,
        address,
        waterSource,
        notes: effNotes,
        photos: photos.map((p) => p.dataUrl),
        websiteUrl,
      });
      setSubmittedId(result.dispatchId || "CONFIRMED");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to submit right now.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedId) {
    return (
      <div className="max-w-md w-full mx-auto bg-slate-900/95 border border-slate-800 rounded-3xl p-7 text-center space-y-5 shadow-2xl">
        <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9" />
        </div>
        <div className="space-y-1.5">
          <div className="inline-block px-3 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-xs font-bold tracking-wider uppercase border border-emerald-500/30">
            Request Sent &bull; Dispatch Notified
          </div>
          <h1 className="text-2xl font-black text-white">On-Call Crew Alerted</h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Our crew at <span className="font-bold text-white">{companyName}</span> received your details
            {photos.length > 0 ? ` (${photos.length} photo${photos.length > 1 ? "s" : ""})` : ""} for{" "}
            <span className="font-bold text-white">{address}</span>.
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 text-xs text-slate-300 leading-relaxed space-y-1">
          <div className="font-bold text-emerald-300">No need to call again &mdash; your crew has everything</div>
          <div>
            An on-call technician has your info now and will call{" "}
            <span className="text-emerald-400 font-bold">{phone}</span> shortly to confirm ETA.
          </div>
        </div>

        {officeTelHref !== "#" && (
          <div className="pt-1 text-xs text-slate-500">
            Active safety hazard (water still gushing)?{" "}
            <a
              href={officeTelHref}
              className="inline-flex items-center gap-1 text-slate-300 hover:text-white underline font-semibold transition"
            >
              <Phone className="w-3 h-3 text-emerald-400" />
              Call {officePhone}
            </a>
          </div>
        )}
      </div>
    );
  }

  const canAddMore = photos.length < MAX_PHOTOS;

  return (
    <div className="max-w-md w-full mx-auto space-y-5">
      <header className="flex items-center justify-between border-b border-slate-800 pb-4 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {logoUrl && !logoFailed ? (
            <img
              src={logoUrl}
              alt={`${companyName} logo`}
              onError={() => setLogoFailed(true)}
              className="w-11 h-11 rounded-xl object-contain bg-white/95 p-1 border border-slate-700 shrink-0"
            />
          ) : (
            <div
              aria-hidden="true"
              className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-500 border border-blue-400/40 flex items-center justify-center shadow-lg shadow-blue-950/50 shrink-0"
            >
              <Droplets className="w-6 h-6 text-white" />
            </div>
          )}
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500/10 text-red-400 border border-red-500/25">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
              24/7 EMERGENCY INTAKE
            </span>
            <h1 className="text-lg font-extrabold text-white mt-1 leading-tight truncate">{companyName}</h1>
            <p className="text-xs text-slate-400 truncate">{cityLabel}</p>
          </div>
        </div>
        {officeTelHref !== "#" && (
          <a
            href={officeTelHref}
            className="shrink-0 inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 rounded-xl font-bold border border-slate-700 transition"
          >
            <Phone className="w-3.5 h-3.5 text-emerald-400" />
            Call Line
          </a>
        )}
      </header>

      <div className="space-y-1">
        <h2 className="text-2xl font-black tracking-tight text-white">Send Address &amp; Damage Photos</h2>
        <p className="text-xs text-slate-400">
          Goes straight to our on-call crew so we bring the right parts on the first trip.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-red-950/60 border border-red-500/40 p-3.5 text-xs text-red-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{errorMsg}</div>
            {officeTelHref !== "#" && (
              <a href={officeTelHref} className="inline-block font-bold underline text-white">
                Tap to call {officePhone} directly
              </a>
            )}
          </div>
        </div>
      )}

      {photoWarning && !errorMsg && (
        <div className="rounded-2xl bg-amber-950/50 border border-amber-500/40 p-3 text-xs text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>{photoWarning}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          name="websiteUrl"
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />

        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
            Your Callback Phone
          </label>
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(706) 555-0194"
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
            Property Address / Area
          </label>
          <input
            type="text"
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={`e.g. 245 Lumpkin St, ${cityLabel}`}
            className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white placeholder-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5">
            What Happened?
          </label>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Emergency issue type">
            {ISSUE_OPTIONS.map((opt) => {
              const selected = waterSource === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setWaterSource(opt)}
                  className={`text-left px-3 py-2.5 rounded-xl text-xs font-semibold border transition leading-snug ${
                    selected
                      ? "bg-blue-600/25 border-blue-400 text-white shadow-sm shadow-blue-900/50"
                      : "bg-slate-900 border-slate-700/90 text-slate-300 hover:border-slate-500"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label
            htmlFor="problem-notes"
            className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300 mb-1.5"
          >
            <span>Describe Your Problem</span>
            <span className={waterSource === "Other Urgent Repair" ? "text-blue-400 normal-case font-semibold" : "text-slate-500 normal-case font-normal"}>
              {waterSource === "Other Urgent Repair" ? "Tell us what happened" : "Optional details"}
            </span>
          </label>
          <textarea
            id="problem-notes"
            rows={waterSource === "Other Urgent Repair" ? 3 : 2}
            maxLength={400}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              waterSource === "Other Urgent Repair"
                ? "Briefly describe what happened, where the issue is, and whether the water valve is off..."
                : "e.g. Shutoff valve turned off, water in crawlspace or kitchen (optional)"
            }
            className={`w-full bg-slate-900 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none border ${
              waterSource === "Other Urgent Repair" ? "border-blue-500/70 ring-1 ring-blue-500/30" : "border-slate-700"
            }`}
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-300">
              Photos of Damage (Up to {MAX_PHOTOS})
            </label>
            <span className="text-[11px] font-semibold text-slate-400">
              {photos.length}/{MAX_PHOTOS} attached
            </span>
          </div>

          <div className="rounded-2xl border-2 border-dashed border-slate-700 bg-slate-900/50 p-4 space-y-3">
            {photos.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5">
                {photos.map((p, idx) => (
                  <div
                    key={p.id}
                    className="relative rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-950"
                  >
                    <img
                      src={p.dataUrl}
                      alt={`Uploaded damage photo ${idx + 1}`}
                      className="w-full h-24 object-cover"
                    />
                    <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-emerald-300">
                      #{idx + 1} &bull; {p.stats}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePhoto(p.id)}
                      aria-label={`Remove photo ${idx + 1}`}
                      className="absolute top-1 right-1 p-1 rounded-lg bg-black/80 hover:bg-red-600 text-white transition"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {compressing ? (
              <div className="py-3 text-center space-y-1.5">
                <Loader2 className="w-7 h-7 text-blue-400 animate-spin mx-auto" />
                <div className="text-xs font-bold text-blue-300">Optimizing photos...</div>
              </div>
            ) : canAddMore ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-200 cursor-pointer transition text-center">
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleFilesChange}
                      className="sr-only"
                    />
                    <Camera className="w-5 h-5 text-blue-300" />
                    <span className="text-xs font-bold">
                      {photos.length > 0 ? "Capture Another" : "Take Live Photo"}
                    </span>
                  </label>
                  <label className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 cursor-pointer transition text-center">
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleFilesChange}
                      className="sr-only"
                    />
                    <ImagePlus className="w-5 h-5 text-slate-300" />
                    <span className="text-xs font-bold">
                      {photos.length > 0 ? "Add Photos" : "Upload Photos"}
                    </span>
                  </label>
                </div>
                <div className="text-[11px] text-center text-slate-500">
                  Capture multiple angles or select up to {MAX_PHOTOS} photos at once
                </div>
              </>
            ) : (
              <div className="text-[11px] text-center font-semibold text-emerald-400">
                Maximum {MAX_PHOTOS} photos ready to send
              </div>
            )}
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting || compressing}
          className="w-full py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-60 text-white font-extrabold text-base shadow-xl shadow-blue-600/25 transition active:scale-[0.99] flex items-center justify-center gap-2"
        >
          {submitting && <Loader2 className="w-5 h-5 animate-spin" />}
          {submitting ? "Alerting On-Call Crew..." : "Request Immediate Tech Dispatch"}
        </button>
      </form>

      <footer className="pt-2 text-center text-[11px] text-slate-500 space-y-1.5">
        <div className="inline-flex items-center gap-1.5 text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          Direct Dispatch Routing &bull; Sent straight to on-call technicians
        </div>
        <div className="space-x-3">
          <Link
            href={clientSlug ? `/privacy?client=${encodeURIComponent(clientSlug)}` : "/privacy"}
            className="underline hover:text-slate-300"
          >
            Privacy Policy
          </Link>
          <Link
            href={clientSlug ? `/terms?client=${encodeURIComponent(clientSlug)}` : "/terms"}
            className="underline hover:text-slate-300"
          >
            SMS Terms
          </Link>
        </div>
      </footer>
    </div>
  );
}
