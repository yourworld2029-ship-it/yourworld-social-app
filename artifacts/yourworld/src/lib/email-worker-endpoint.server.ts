import { runEmailWorkerBatch } from "./review-email.server";

export async function handleEmailWorkerRequest(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return new Response(null, { status: 401, headers });
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("consume_email_worker_tick", { p_token: token });
    if (error || data !== true) return new Response(null, { status: 401, headers });
    const result = await runEmailWorkerBatch();
    return new Response(null, { status: result.ok ? 204 : 503, headers });
  } catch { return new Response(null, { status: 503, headers }); }
}
