import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import express from "express";
import pino from "pino";
import pinoHttp from "pino-http";
import callIceRouter from "./call-ice";

const userId = "11111111-1111-4111-8111-111111111111";
const supabaseUrl = "https://supabase.test";
const nativeFetch = globalThis.fetch.bind(globalThis);
type FetchInput = Parameters<typeof fetch>[0];

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function startServer(t: TestContext) {
  const app = express();
  app.use(pinoHttp({ logger: pino({ level: "silent" }) }));
  app.use(express.json());
  app.use(callIceRouter);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

function setEnvironment(t: TestContext) {
  const values: Record<string, string> = {
    SUPABASE_URL: supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    CLOUDFLARE_TURN_KEY_ID: "test-turn-key-id",
    CLOUDFLARE_TURN_KEY_API_TOKEN: "test-turn-key-token",
  };
  const previous = new Map(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function mockFetch(t: TestContext, handler: typeof fetch) {
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = nativeFetch;
  });
}

test("call ICE endpoint rejects missing authentication before requesting TURN credentials", async (t) => {
  setEnvironment(t);
  let fetchCount = 0;
  mockFetch(t, (async () => {
    fetchCount += 1;
    return jsonResponse({ id: userId });
  }) as typeof fetch);
  const baseUrl = await startServer(t);

  const response = await nativeFetch(`${baseUrl}/calls/ice-servers`, { method: "POST" });
  assert.equal(response.status, 401);
  assert.equal(fetchCount, 0);
});

test("call ICE endpoint returns only validated short-lived TURN configuration to the authenticated user", async (t) => {
  setEnvironment(t);
  const requests: Array<{ url: URL; authorization: string | null; body: unknown }> = [];
  mockFetch(t, (async (input: FetchInput, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (url.pathname === "/auth/v1/user") {
      assert.equal(headers.get("apikey"), "test-publishable-key");
      assert.equal(headers.get("authorization"), "Bearer test-session-token");
      return jsonResponse({ id: userId });
    }
    requests.push({
      url,
      authorization: headers.get("authorization"),
      body: JSON.parse(String(init?.body)),
    });
    return jsonResponse({
      iceServers: [
        { urls: ["stun:stun.cloudflare.com:3478"] },
        {
          urls: [
            "turn:turn.cloudflare.com:3478?transport=udp",
            "turns:turn.cloudflare.com:443?transport=tcp",
          ],
          username: "short-lived-user",
          credential: "short-lived-password",
          extra: "must not be forwarded",
        },
        { urls: ["https://not-a-turn-server.invalid"] },
      ],
    }, 201);
  }) as typeof fetch);
  const baseUrl = await startServer(t);

  const response = await nativeFetch(`${baseUrl}/calls/ice-servers`, {
    method: "POST",
    headers: { Authorization: "Bearer test-session-token" },
  });
  const body = await response.json() as {
    iceServers: Array<Record<string, unknown>>;
    expiresAt: number;
  };

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0]?.url.pathname,
    "/v1/turn/keys/test-turn-key-id/credentials/generate-ice-servers",
  );
  assert.equal(requests[0]?.authorization, "Bearer test-turn-key-token");
  assert.deepEqual(requests[0]?.body, { ttl: 86_400 });
  assert.equal(body.iceServers.length, 2);
  assert.deepEqual(body.iceServers[0]?.urls, ["stun:stun.cloudflare.com:3478"]);
  assert.deepEqual(body.iceServers[1]?.urls, [
    "turn:turn.cloudflare.com:3478?transport=udp",
    "turns:turn.cloudflare.com:443?transport=tcp",
  ]);
  assert.equal(body.iceServers[1]?.username, "short-lived-user");
  assert.equal(body.iceServers[1]?.credential, "short-lived-password");
  assert.equal("extra" in (body.iceServers[1] ?? {}), false);
  assert.ok(body.expiresAt > Date.now());
  assert.equal(JSON.stringify(body).includes("test-turn-key-token"), false);
});

test("call ICE endpoint does not return STUN-only or malformed Cloudflare responses", async (t) => {
  setEnvironment(t);
  mockFetch(t, (async (input: FetchInput) => {
    const url = new URL(String(input));
    return url.pathname === "/auth/v1/user"
      ? jsonResponse({ id: userId })
      : jsonResponse({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] }, 201);
  }) as typeof fetch);
  const baseUrl = await startServer(t);

  const response = await nativeFetch(`${baseUrl}/calls/ice-servers`, {
    method: "POST",
    headers: { Authorization: "Bearer test-session-token" },
  });
  assert.equal(response.status, 502);
});
