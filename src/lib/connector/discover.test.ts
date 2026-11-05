import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverConfig, DiscoveryError } from "./discover";

function mockFetch(response: Partial<Response>) {
  const fetchMock = vi.fn(async () => response as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("discoverConfig", () => {
  it("maps init.json onto a connector config", async () => {
    mockFetch({
      ok: true,
      json: async () => ({
        apiKey: "AIza-discovered",
        authDomain: "my-rest.firebaseapp.com",
        projectId: "my-rest",
        appId: "1:42:web:cd",
      }),
    });
    const config = await discoverConfig("my-rest", "staging");
    expect(config).toMatchObject({
      environment: "staging",
      apiKey: "AIza-discovered",
      authDomain: "my-rest.firebaseapp.com",
      projectId: "my-rest",
      appId: "1:42:web:cd",
    });
  });

  it("rejects malformed project ids without a network call", async () => {
    const fetchMock = mockFetch({ ok: true, json: async () => ({}) });
    await expect(discoverConfig("Not A Project!")).rejects.toBeInstanceOf(
      DiscoveryError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces a paste-config hint when the endpoint is missing", async () => {
    mockFetch({ ok: false, status: 404 });
    await expect(discoverConfig("no-hosting-proj")).rejects.toThrow(/paste/i);
  });

  it("surfaces a paste-config hint when the payload lacks keys", async () => {
    mockFetch({ ok: true, json: async () => ({ projectId: "x" }) });
    await expect(discoverConfig("x-proj")).rejects.toThrow(/apiKey\/appId/);
  });
});
