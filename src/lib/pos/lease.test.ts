import { beforeEach, describe, expect, it, vi } from "vitest";

const { kv } = vi.hoisted(() => ({ kv: new Map<string, string>() }));

vi.mock("@/lib/tauri", () => ({
  pos: {
    kvGet: async (key: string) => kv.get(key) ?? null,
    kvSet: async (key: string, value: string) => {
      kv.set(key, value);
    },
    kvDelete: async (key: string) => {
      kv.delete(key);
    },
  },
}));

import {
  _setLeasePublicKeyForTests,
  assertLeaseActive,
  getLeaseState,
  LeaseExpiredError,
  verifyLeaseToken,
} from "./lease";
import { saveStoredPairing } from "./pairing";

function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function makeKeypair() {
  const keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  let binary = "";
  for (const b of spki) binary += String.fromCharCode(b);
  const b64 = btoa(binary);
  const pem = `-----BEGIN PUBLIC KEY-----\n${b64.match(/.{1,64}/g)?.join("\n")}\n-----END PUBLIC KEY-----`;
  return { keys, pem };
}

async function signLease(keys: CryptoKeyPair, payload: Record<string, unknown>): Promise<string> {
  const kid = "testkid";
  const body = b64url(new TextEncoder().encode(JSON.stringify({ kid, ...payload })));
  const signedBody = `${kid}.${body}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, new TextEncoder().encode(signedBody)));
  return `e2blease_${signedBody}.${b64url(sig)}`;
}

const basePayload = {
  v: 1,
  companyId: "comp-1",
  locationId: "loc-1",
  terminalId: "term-1",
  plan: "bundle",
  locationLimit: 1,
  issuedAt: "2026-12-01T00:00:00.000Z",
};

beforeEach(() => {
  kv.clear();
  vi.restoreAllMocks();
});

async function pairedWithLease(lease: string | null) {
  await saveStoredPairing({
    token: "e2bterm_abc",
    companyId: "comp-1",
    locationId: "loc-1",
    terminalId: "term-1",
    lease,
  });
}

describe("verifyLeaseToken", () => {
  it("verifies a correctly signed lease and rejects tampering", async () => {
    const { keys, pem } = await makeKeypair();
    _setLeasePublicKeyForTests("testkid", pem);
    const token = await signLease(keys, { ...basePayload, validUntil: "2027-06-01T00:00:00.000Z" });
    const verified = await verifyLeaseToken(token);
    expect(verified?.validUntil).toBe("2027-06-01T00:00:00.000Z");

    // Flip an early signature char (fully significant bits) to a guaranteed
    // different char — flipping near the end can be a no-op because the
    // final Ed25519 scalar byte is range-limited, making the "tampered"
    // token identical to the original about 1 time in 8.
    const sigStart = token.lastIndexOf(".") + 1;
    const flipIndex = sigStart + 10;
    const flipped = token[flipIndex] === "A" ? "B" : "A";
    const tampered = token.slice(0, flipIndex) + flipped + token.slice(flipIndex + 1);
    expect(tampered).not.toBe(token);
    expect(await verifyLeaseToken(tampered)).toBeNull();
  });

  it("returns null when no key is configured for the kid", async () => {
    const { keys } = await makeKeypair();
    const token = await signLease(keys, { ...basePayload, validUntil: "2027-06-01T00:00:00.000Z" });
    // A different kid with no configured key:
    const otherKid = token.replace("testkid", "unknownkid");
    expect(await verifyLeaseToken(otherKid)).toBeNull();
  });
});

describe("getLeaseState / assertLeaseActive", () => {
  it("reports unknown without a stored lease", async () => {
    await pairedWithLease(null);
    expect((await getLeaseState()).status).toBe("unknown");
    await expect(assertLeaseActive()).resolves.toBeUndefined();
  });

  it("reports expiring soon and allows sales", async () => {
    const { keys, pem } = await makeKeypair();
    _setLeasePublicKeyForTests("testkid", pem);
    const validUntil = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await pairedWithLease(await signLease(keys, { ...basePayload, validUntil }));
    const state = await getLeaseState();
    expect(state.status).toBe("expiring");
    expect(state.daysLeft).toBeLessThanOrEqual(3);
    await expect(assertLeaseActive()).resolves.toBeUndefined();
  });

  it("freezes when expired and a rolled-back clock cannot resurrect it", async () => {
    const { keys, pem } = await makeKeypair();
    _setLeasePublicKeyForTests("testkid", pem);
    const validUntil = new Date(Date.now() - 86_400_000).toISOString();
    await pairedWithLease(await signLease(keys, { ...basePayload, validUntil }));
    expect((await getLeaseState()).status).toBe("expired");
    await expect(assertLeaseActive()).rejects.toBeInstanceOf(LeaseExpiredError);
    // Roll the wall clock back a day: max-seen guard keeps it expired.
    const realNow = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() - 2 * 86_400_000);
    expect((await getLeaseState()).status).toBe("expired");
    vi.restoreAllMocks();
  });
});
