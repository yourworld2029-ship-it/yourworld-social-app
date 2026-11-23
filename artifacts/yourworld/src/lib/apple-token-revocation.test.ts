import assert from "node:assert/strict";
import { generateKeyPair, exportPKCS8, exportSPKI, jwtVerify, importSPKI } from "jose";
import { test } from "node:test";
import {
  readAppleRevocationConfig,
  revokeAppleAuthorizationToken,
} from "./apple-token-revocation.server";

test("Apple revocation config requires all server-side credentials", () => {
  assert.equal(readAppleRevocationConfig({ APPLE_CLIENT_ID: "com.example.app" }), null);
});

test("Apple revocation sends a short-lived signed client secret and refresh token", async () => {
  const { privateKey, publicKey } = await generateKeyPair("ES256", {
    extractable: true,
  });
  const config = {
    clientId: "com.example.app",
    teamId: "TEAM123",
    keyId: "KEY123",
    privateKey: await exportPKCS8(privateKey),
  };
  let requestUrl = "";
  let requestBody = new URLSearchParams();

  const result = await revokeAppleAuthorizationToken(
    "apple-refresh-token",
    "refresh_token",
    config,
    async (input, init) => {
      requestUrl = String(input);
      requestBody = new URLSearchParams(String(init?.body));
      return new Response(null, { status: 200 });
    },
  );

  assert.equal(result, true);
  assert.equal(requestUrl, "https://appleid.apple.com/auth/revoke");
  assert.equal(requestBody.get("client_id"), config.clientId);
  assert.equal(requestBody.get("token"), "apple-refresh-token");
  assert.equal(requestBody.get("token_type_hint"), "refresh_token");

  const clientSecret = requestBody.get("client_secret");
  assert.ok(clientSecret);
  const publicKeyPem = await exportSPKI(publicKey);
  const verificationKey = await importSPKI(publicKeyPem, "ES256");
  const verified = await jwtVerify(clientSecret, verificationKey, {
    issuer: config.teamId,
    subject: config.clientId,
    audience: "https://appleid.apple.com",
  });
  assert.equal(verified.protectedHeader.kid, config.keyId);
  assert.ok(Number(verified.payload.exp) - Number(verified.payload.iat) <= 300);
});

test("missing Apple token or incomplete setup never sends a request", async () => {
  let called = false;
  const fetchImpl: typeof fetch = async () => {
    called = true;
    return new Response(null, { status: 200 });
  };
  const config = {
    clientId: "com.example.app",
    teamId: "TEAM123",
    keyId: "KEY123",
    privateKey: "not used",
  };

  assert.equal(await revokeAppleAuthorizationToken(undefined, "access_token", config, fetchImpl), false);
  assert.equal(await revokeAppleAuthorizationToken("token", "access_token", null, fetchImpl), false);
  assert.equal(called, false);
});
