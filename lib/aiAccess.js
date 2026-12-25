import { createClient } from "@supabase/supabase-js";
import { ADMIN_EMAIL } from "./constants";

// Every AI route spends the owner's Anthropic credit. Any signed-in user may
// use them, up to a number of requests a day each (AI_DAILY_LIMIT). The owner
// has no limit. The count is kept in Supabase (supabase/schema_v10.sql).
const DEFAULT_DAILY_LIMIT = 30;

export function dailyAiLimit() {
  const raw = (process.env.AI_DAILY_LIMIT || "").trim();
  return /^\d{1,6}$/.test(raw) ? Number(raw) : DEFAULT_DAILY_LIMIT;
}

// Call first in every AI route. Returns null when the caller may go on, or the
// Response to send back when they may not.
export async function refuseAiAccess(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) return Response.json({ error: "Not signed in." }, { status: 401 });

  // Carries the caller's own token, so the database knows whose request it is.
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } },
  );
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return Response.json({ error: "Your session has expired — sign in again." }, { status: 401 });
  }
  if ((data.user.email || "").toLowerCase() === ADMIN_EMAIL.toLowerCase()) return null;

  const limit = dailyAiLimit();
  const { data: allowed, error: countError } = await supabase.rpc("use_ai_call", { daily_limit: limit });
  if (countError) {
    // Refuse rather than run without a limit.
    console.error("AI usage could not be counted (has schema_v10.sql been run?):", countError.message);
    return Response.json({ error: "AI features aren't available right now. Try again later." }, { status: 503 });
  }
  if (allowed !== true) {
    return Response.json(
      { error: `You've reached today's limit of ${limit} AI requests. It resets at midnight UTC.` },
      { status: 429 },
    );
  }
  return null;
}
