import { pos } from "@/lib/tauri";
import { decodeLeasePayload, loadStoredPairing, type LeasePayloadInfo } from "./pairing";

/**
 * Entitlement lease verification (POS spec §4, build step 4).
 *
 * Leases are Ed25519-signed tokens (`e2blease_<kid>.<payload>.<sig>`) issued
 * by Easy2Bill at terminal-token exchange and stored raw by the pairing
 * client. The POS verifies them OFFLINE with an embedded public key — the
 * production PEM per kid is supplied by the owner from
 * `scripts/setup-lease-key.mjs` output and baked below (same trust pattern
 * as the updater pubkey). Dev/emulator can override with
 * VITE_LEASE_PUBLIC_KEY_PEM. Until a key for a kid is configured, leases for
 * that kid report "unknown" and never freeze the register.
 */
export const LEASE_PUBLIC_KEYS: Record<string, string> = {
  // kid -> PEM (SPKI). Filled from the lease setup script output.
};

/** Test/dev hook — registers a PEM for a kid at runtime. */
export function _setLeasePublicKeyForTests(kid: string, pem: string): void {
  LEASE_PUBLIC_KEYS[kid] = pem;
}

const MAX_SEEN_KEY = "leaseMaxSeenMs:v1";

export class LeaseExpiredError extends Error {
  readonly code = "lease_expired";
  constructor() {
    super("Entitlement expired. Renew the subscription in Easy2Bill to keep selling.");
    this.name = "LeaseExpiredError";
  }
}

export type LeaseStatus = "valid" | "expiring" | "expired" | "invalid" | "unknown";

export interface LeaseState {
  status: LeaseStatus;
  validUntil: string | null;
  daysLeft: number | null;
  payload: LeasePayloadInfo | null;
}

function pemForKid(kid: string): string | null {
  const fromEnv = import.meta.env.VITE_LEASE_PUBLIC_KEY_PEM as string | undefined;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  return LEASE_PUBLIC_KEYS[kid] ?? null;
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function pemToDer(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  return base64UrlDecode(body.replace(/\+/g, "-").replace(/\//g, "_"));
}

/** Verify a lease token against the configured public key for its kid. */
export async function verifyLeaseToken(lease: string): Promise<LeasePayloadInfo | null> {
  const payload = decodeLeasePayload(lease);
  if (!payload) return null;
  const kid = typeof payload.kid === "string" ? payload.kid : "";
  const pem = kid ? pemForKid(kid) : null;
  if (!pem) return null;
  try {
    const rest = lease.slice("e2blease_".length);
    const firstDot = rest.indexOf(".");
    const lastDot = rest.lastIndexOf(".");
    if (firstDot < 0 || lastDot <= firstDot) return null;
    const signedBody = rest.slice(0, lastDot);
    const signature = base64UrlDecode(rest.slice(lastDot + 1));
    const key = await crypto.subtle.importKey(
      "spki",
      pemToDer(pem) as BufferSource,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      signature as BufferSource,
      new TextEncoder().encode(signedBody),
    );
    if (!ok) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Rollback-guarded clock: the effective "now" never goes behind the highest
 * timestamp this terminal has ever seen, so winding the device clock back
 * cannot resurrect an expired lease.
 */
export async function effectiveNowMs(): Promise<number> {
  const now = Date.now();
  try {
    const stored = Number(await pos.kvGet(MAX_SEEN_KEY));
    const seen = Number.isFinite(stored) && stored > 0 ? stored : 0;
    const effective = Math.max(now, seen);
    if (effective > seen) {
      await pos.kvSet(MAX_SEEN_KEY, String(effective));
    }
    return effective;
  } catch {
    return now;
  }
}

export async function getLeaseState(): Promise<LeaseState> {
  const stored = await loadStoredPairing().catch(() => null);
  const lease = stored?.lease ?? null;
  if (!lease) return { status: "unknown", validUntil: null, daysLeft: null, payload: null };
  const payload = decodeLeasePayload(lease);
  const kid = typeof payload?.kid === "string" ? payload.kid : "";
  const pem = kid ? pemForKid(kid) : null;
  if (!payload || !pem) {
    // No verifier configured for this kid yet — never freeze on speculation.
    return { status: "unknown", validUntil: payload?.validUntil ?? null, daysLeft: null, payload };
  }
  const verified = await verifyLeaseToken(lease);
  if (!verified) {
    return { status: "invalid", validUntil: payload.validUntil ?? null, daysLeft: null, payload };
  }
  const validUntilMs = Date.parse(verified.validUntil ?? "");
  if (Number.isNaN(validUntilMs)) {
    return { status: "invalid", validUntil: null, daysLeft: null, payload: verified };
  }
  const now = await effectiveNowMs();
  const daysLeft = Math.ceil((validUntilMs - now) / 86_400_000);
  return {
    status: validUntilMs <= now ? "expired" : daysLeft <= 7 ? "expiring" : "valid",
    validUntil: verified.validUntil ?? null,
    daysLeft: Math.max(daysLeft, 0),
    payload: verified,
  };
}

/** Total-freeze gate for transactional actions (see spec §4). */
export async function assertLeaseActive(): Promise<void> {
  const state = await getLeaseState();
  if (state.status === "expired" || state.status === "invalid") {
    throw new LeaseExpiredError();
  }
}
