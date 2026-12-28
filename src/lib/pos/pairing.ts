import { getApiBaseUrl } from "@/lib/firebase/config";
import { pos } from "@/lib/tauri";

/**
 * Terminal pairing client (POS spec §2 / integration plan Phase 3 POS-side).
 *
 * The owner (in Easy2Bill POS page) generates a 6-digit code bound to a
 * location; the terminal exchanges {companyId, code} for a long-lived opaque
 * terminal token (stored ONLY in local kv — never logged), then exchanges
 * that token for short-lived Firebase custom tokens carrying
 * {companyId, locationId, terminalId, kind:'terminal'} claims. Each token
 * exchange also returns the Ed25519 entitlement lease (stored raw in
 * Phase 1; verified/enforced in the lease phase).
 */

export const TERMINAL_TOKEN_KEY = "terminalToken:v1";

export interface StoredPairing {
  token: string;
  companyId: string;
  locationId: string;
  terminalId: string;
  lease: string | null;
}

export interface ExchangedTerminal {
  terminalToken: string;
  terminalId: string;
  locationId: string;
  companyId: string;
}

export interface TokenExchangeResult {
  customToken: string;
  expiresInSeconds: number;
  terminalId: string;
  locationId: string;
  companyId: string;
  lease: string | null;
}

export interface LeasePayloadInfo {
  companyId?: string;
  locationId?: string;
  terminalId?: string;
  plan?: string | null;
  locationLimit?: number;
  issuedAt?: string;
  validUntil?: string;
  [key: string]: unknown;
}

export class PairingError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PairingError";
    this.code = code;
  }
}

/** The stored token can never work again (revoked/unknown) — locked screen. */
export function isRevokedError(err: unknown): boolean {
  return (
    err instanceof PairingError &&
    (err.code === "terminal_revoked" || err.code === "invalid_token")
  );
}

async function postTerminalJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PairingError(
      "network",
      "Could not reach Easy2Bill. Check the connection and try again.",
    );
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON error body — fall through to status message */
  }
  if (!res.ok) {
    const serverError = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new PairingError(
      serverError?.code ?? "exchange_failed",
      serverError?.message ?? `Easy2Bill returned ${res.status}.`,
    );
  }
  return data as T;
}

/** Exchange a 6-digit pairing code for the long-lived terminal token. */
export async function exchangePairingCode(companyId: string, code: string): Promise<ExchangedTerminal> {
  const trimmedCompany = companyId.trim();
  const trimmedCode = code.trim();
  if (!trimmedCompany) throw new PairingError("invalid_code", "Company ID is required.");
  if (!/^\d{6}$/.test(trimmedCode)) {
    throw new PairingError("invalid_code", "Pairing code must be 6 digits.");
  }
  return postTerminalJson<ExchangedTerminal>("/api/pos/terminal/exchange", {
    companyId: trimmedCompany,
    code: trimmedCode,
  });
}

/** Exchange the stored terminal token for a short-lived custom token + lease. */
export async function exchangeTerminalToken(token: string): Promise<TokenExchangeResult> {
  return postTerminalJson<TokenExchangeResult>("/api/pos/terminal/token", { token });
}

// --- stored pairing (local kv only) ------------------------------------------

export async function saveStoredPairing(pairing: StoredPairing): Promise<void> {
  await pos.kvSet(TERMINAL_TOKEN_KEY, JSON.stringify(pairing));
}

export async function loadStoredPairing(): Promise<StoredPairing | null> {
  const raw = await pos.kvGet(TERMINAL_TOKEN_KEY).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPairing>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return {
      token: parsed.token,
      companyId: typeof parsed.companyId === "string" ? parsed.companyId : "",
      locationId: typeof parsed.locationId === "string" ? parsed.locationId : "",
      terminalId: typeof parsed.terminalId === "string" ? parsed.terminalId : "",
      lease: typeof parsed.lease === "string" ? parsed.lease : null,
    };
  } catch {
    return null;
  }
}

/** Refresh lease/token-scope fields after a successful token exchange. */
export async function updateStoredPairingFromToken(result: TokenExchangeResult): Promise<void> {
  const existing = await loadStoredPairing();
  if (!existing) return;
  await saveStoredPairing({
    ...existing,
    companyId: result.companyId,
    locationId: result.locationId,
    terminalId: result.terminalId,
    lease: result.lease,
  });
}

export async function clearStoredPairing(): Promise<void> {
  await pos.kvDelete(TERMINAL_TOKEN_KEY).catch(() => undefined);
}

/** Unverified lease payload read (display only until the lease phase). */
export function decodeLeasePayload(lease: string | null): LeasePayloadInfo | null {
  if (!lease || !lease.startsWith("e2blease_")) return null;
  const payloadSegment = lease.slice("e2blease_".length).split(".")[1];
  if (!payloadSegment) return null;
  try {
    const normalized = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json) as LeasePayloadInfo;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}
