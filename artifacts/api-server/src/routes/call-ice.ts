import { Router, type IRouter } from "express";

const router: IRouter = Router();
const TURN_CREDENTIAL_TTL_SECONDS = 86_400;
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type IceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  return { url, publishableKey };
}

function bearerToken(header: string | undefined) {
  return header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
}

async function authenticateUser(
  baseUrl: string,
  publishableKey: string,
  token: string,
): Promise<string | null> {
  const response = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return null;
  const user: unknown = await response.json().catch(() => null);
  if (
    !user ||
    typeof user !== "object" ||
    !("id" in user) ||
    typeof user.id !== "string" ||
    !UUID_PATTERN.test(user.id)
  ) {
    return null;
  }
  return user.id;
}

function parseIceServers(payload: unknown): IceServer[] | null {
  if (!payload || typeof payload !== "object" || !("iceServers" in payload)) {
    return null;
  }
  const rawServers = (payload as { iceServers?: unknown }).iceServers;
  if (!Array.isArray(rawServers)) return null;

  const servers: IceServer[] = [];
  for (const raw of rawServers) {
    if (!raw || typeof raw !== "object" || !("urls" in raw)) continue;
    const value = (raw as Record<string, unknown>).urls;
    const urls = Array.isArray(value)
      ? value.filter((url): url is string => typeof url === "string")
      : typeof value === "string"
        ? [value]
        : [];
    if (!urls.length || urls.some((url) => !/^(stun|turn|turns):/i.test(url))) {
      continue;
    }
    const username = (raw as Record<string, unknown>).username;
    const credential = (raw as Record<string, unknown>).credential;
    servers.push({
      urls,
      ...(typeof username === "string" ? { username } : {}),
      ...(typeof credential === "string" ? { credential } : {}),
    });
  }

  return servers.some((server) =>
    server.urls.some((url) => /^(turn|turns):/i.test(url)),
  )
    ? servers
    : null;
}

router.post("/calls/ice-servers", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const config = supabaseConfig();
  const turnKeyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const turnKeyToken = process.env.CLOUDFLARE_TURN_KEY_API_TOKEN?.trim();
  if (!config || !turnKeyId || !turnKeyToken) {
    res.status(503).json({ error: "Secure call relay is not configured." });
    return;
  }

  const token = bearerToken(req.get("authorization"));
  if (!token) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  let userId: string | null;
  try {
    userId = await authenticateUser(config.url, config.publishableKey, token);
  } catch (cause) {
    req.log.warn({ cause }, "Could not authenticate call relay request");
    res.status(502).json({ error: "Could not authorize secure call setup." });
    return;
  }
  if (!userId) {
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  try {
    const cloudflareResponse = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnKeyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${turnKeyToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ ttl: TURN_CREDENTIAL_TTL_SECONDS }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!cloudflareResponse.ok) {
      req.log.warn(
        { status: cloudflareResponse.status },
        "Cloudflare TURN credentials were not issued",
      );
      res.status(502).json({ error: "Secure call relay is temporarily unavailable." });
      return;
    }

    const payload: unknown = await cloudflareResponse.json().catch(() => null);
    const iceServers = parseIceServers(payload);
    if (!iceServers) {
      req.log.warn("Cloudflare returned an invalid TURN server configuration");
      res.status(502).json({ error: "Secure call relay returned invalid configuration." });
      return;
    }

    res.status(200).json({
      iceServers,
      expiresAt: Date.now() + TURN_CREDENTIAL_TTL_SECONDS * 1_000,
    });
  } catch (cause) {
    req.log.warn({ cause }, "Could not obtain Cloudflare TURN credentials");
    res.status(502).json({ error: "Secure call relay is temporarily unavailable." });
  }
});

export default router;
