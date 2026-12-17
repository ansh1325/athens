export const SUBMISSION_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours
export const MISSED_SMS_COOLDOWN_MS = 20 * 60 * 1000; // 20 minutes
const MAX_MAP_ENTRIES = 2000;

export interface SubmissionRecord {
  dispatchId: string;
  address: string;
  submittedAt: number;
  repeatCallsAfterSubmit: number;
}

interface MissedSlotRecord {
  lastSmsSentAt: number;
  callCount: number;
}

interface CallStateStores {
  recentSubmissions: Map<string, SubmissionRecord>;
  missedSmsSlots: Map<string, MissedSlotRecord>;
}

const globalForCallState = globalThis as typeof globalThis & {
  __dispatchCallState?: CallStateStores;
};

function getStores(): CallStateStores {
  if (!globalForCallState.__dispatchCallState) {
    globalForCallState.__dispatchCallState = {
      recentSubmissions: new Map(),
      missedSmsSlots: new Map(),
    };
  }
  return globalForCallState.__dispatchCallState;
}

function makeKey(clientSlug: string, phoneE164: string): string {
  return `${(clientSlug || "default").trim()}:${phoneE164.trim()}`;
}

function pruneMap<T>(map: Map<string, T>, isExpired: (v: T) => boolean): void {
  if (map.size <= MAX_MAP_ENTRIES) return;
  for (const [k, v] of map.entries()) {
    if (isExpired(v)) {
      map.delete(k);
    }
  }
  // If still oversized after removing expired entries, trim oldest insertion order
  if (map.size > MAX_MAP_ENTRIES) {
    const excess = map.size - MAX_MAP_ENTRIES;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function recordSubmission(
  clientSlug: string,
  phoneE164: string,
  dispatchId: string,
  address: string
): void {
  if (!phoneE164.trim()) return;
  const { recentSubmissions } = getStores();
  const now = Date.now();
  pruneMap(recentSubmissions, (v) => now - v.submittedAt > SUBMISSION_WINDOW_MS);
  recentSubmissions.set(makeKey(clientSlug, phoneE164), {
    dispatchId,
    address,
    submittedAt: now,
    repeatCallsAfterSubmit: 0,
  });
}

export function getRecentSubmission(
  clientSlug: string,
  phoneE164: string,
  incrementRepeat = false
): SubmissionRecord | null {
  if (!phoneE164.trim()) return null;
  const { recentSubmissions } = getStores();
  const key = makeKey(clientSlug, phoneE164);
  const rec = recentSubmissions.get(key);
  if (!rec) return null;

  if (Date.now() - rec.submittedAt > SUBMISSION_WINDOW_MS) {
    recentSubmissions.delete(key);
    return null;
  }

  if (incrementRepeat) {
    rec.repeatCallsAfterSubmit += 1;
  }
  return rec;
}

export function claimMissedCallSmsSlot(
  clientSlug: string,
  phoneE164: string
): { allowed: boolean; callCount: number } {
  if (!phoneE164.trim()) {
    return { allowed: false, callCount: 0 };
  }
  const { missedSmsSlots } = getStores();
  const now = Date.now();
  pruneMap(missedSmsSlots, (v) => now - v.lastSmsSentAt > MISSED_SMS_COOLDOWN_MS);

  const key = makeKey(clientSlug, phoneE164);
  const existing = missedSmsSlots.get(key);

  if (existing && now - existing.lastSmsSentAt < MISSED_SMS_COOLDOWN_MS) {
    existing.callCount += 1;
    return { allowed: false, callCount: existing.callCount };
  }

  missedSmsSlots.set(key, { lastSmsSentAt: now, callCount: 1 });
  return { allowed: true, callCount: 1 };
}
