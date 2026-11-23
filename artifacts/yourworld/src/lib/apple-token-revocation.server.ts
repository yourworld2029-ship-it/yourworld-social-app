import { importPKCS8, SignJWT } from "jose";

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const CLIENT_SECRET_LIFETIME_SECONDS = 5 * 60;

export type AppleTokenTypeHint = "access_token" | "refresh_token";

export type AppleRevocationConfig = {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
};

type AppleEnvironment = Record<string, string | undefined>;

export function readAppleRevocationConfig(
  env: AppleEnvironment,
): AppleRevocationConfig | null {
  const clientId = env.APPLE_CLIENT_ID?.trim();
  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_KEY_ID?.trim();
  const privateKey = env.APPLE_PRIVATE_KEY?.trim().replace(/\\n/g, "\n");

  if (!clientId || !teamId || !keyId || !privateKey) return null;
  return { clientId, teamId, keyId, privateKey };
}

async function createAppleClientSecret(config: AppleRevocationConfig) {
  const signingKey = await importPKCS8(config.privateKey, "ES256");
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: config.keyId })
    .setIssuer(config.teamId)
    .setSubject(config.clientId)
    .setAudience(APPLE_ISSUER)
    .setIssuedAt(now)
    .setExpirationTime(now + CLIENT_SECRET_LIFETIME_SECONDS)
    .sign(signingKey);
}

export async function revokeAppleAuthorizationToken(
  token: string | undefined,
  tokenTypeHint: AppleTokenTypeHint,
  config: AppleRevocationConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!token || !config) return false;

  try {
    const clientSecret = await createAppleClientSecret(config);
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: clientSecret,
      token,
      token_type_hint: tokenTypeHint,
    });
    const response = await fetchImpl(APPLE_REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    // Apple revocation is best-effort; account deletion must still complete.
    // The caller tells the user to revoke access manually if this returns false.
    return false;
  }
}
