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
  clearStoredPairing,
  decodeLeasePayload,
  exchangePairingCode,
  exchangeTerminalToken,
  isRevokedError,
  loadStoredPairing,
  PairingError,
  saveStoredPairing,
} from "./pairing";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  kv.clear();
  vi.restoreAllMocks();
});

describe("exchangePairingCode", () => {
  it("posts companyId + code to the baked production origin", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, {
      status: "ok",
      terminalToken: "e2bterm_abc",
      terminalId: "term-1",
      locationId: "loc-1",
      companyId: "comp-1",
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await exchangePairingCode(" comp-1 ", "123456");
    expect(result.terminalToken).toBe("e2bterm_abc");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://easy2bill.com/api/pos/terminal/exchange");
    expect(JSON.parse(String(init.body))).toEqual({ companyId: "comp-1", code: "123456" });
  });

  it("rejects malformed codes before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(exchangePairingCode("comp-1", "12345")).rejects.toBeInstanceOf(PairingError);
    await expect(exchangePairingCode("", "123456")).rejects.toBeInstanceOf(PairingError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps server error codes/messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, {
      status: "error",
      error: { code: "code_expired", message: "Pairing code has expired. Generate a new code." },
    })));
    const err = await exchangePairingCode("comp-1", "123456").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PairingError);
    expect((err as PairingError).code).toBe("code_expired");
    expect(isRevokedError(err)).toBe(false);
  });

  it("maps network failure to code network", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const err = await exchangeTerminalToken("e2bterm_x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PairingError);
    expect((err as PairingError).code).toBe("network");
  });
});

describe("exchangeTerminalToken", () => {
  it("treats terminal_revoked as revoked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, {
      status: "error",
      error: { code: "terminal_revoked", message: "This terminal has been revoked." },
    })));
    const err = await exchangeTerminalToken("e2bterm_x").catch((e: unknown) => e);
    expect(isRevokedError(err)).toBe(true);
  });
});

describe("stored pairing", () => {
  it("round-trips save/load/clear", async () => {
    expect(await loadStoredPairing()).toBeNull();
    await saveStoredPairing({
      token: "e2bterm_abc",
      companyId: "comp-1",
      locationId: "loc-1",
      terminalId: "term-1",
      lease: "e2blease_x.y.z",
    });
    expect(await loadStoredPairing()).toEqual({
      token: "e2bterm_abc",
      companyId: "comp-1",
      locationId: "loc-1",
      terminalId: "term-1",
      lease: "e2blease_x.y.z",
    });
    await clearStoredPairing();
    expect(await loadStoredPairing()).toBeNull();
  });
});

describe("decodeLeasePayload", () => {
  it("decodes the unverified payload segment", () => {
    const payload = btoa(JSON.stringify({ validUntil: "2027-01-01T00:00:00.000Z", plan: "bundle" }))
      .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    const lease = `e2blease_kid123.${payload}.sig`;
    expect(decodeLeasePayload(lease)?.validUntil).toBe("2027-01-01T00:00:00.000Z");
    expect(decodeLeasePayload(null)).toBeNull();
    expect(decodeLeasePayload("not-a-lease")).toBeNull();
  });
});
