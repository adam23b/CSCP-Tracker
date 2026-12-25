import { createClient } from "@supabase/supabase-js";
import { ADMIN_EMAIL } from "./constants";

// Every AI route spends the owner's Anthropic credit, and being signed in is
// not enough: anyone can request a sign-in code while Supabase sign-ups are
// open. The owner can always use the AI features; anyone else has to be named
// in AI_ALLOWED_EMAILS (comma-separated, server-side only).
export function mayUseAi(email) {
  const who = (email || "").trim().toLowerCase();
  if (!who) return false;
  const extra = (process.env.AI_ALLOWED_EMAILS || "").split(",");
  return [ADMIN_EMAIL, ...extra].some((e) => e.trim().toLowerCase() === who);
}

// Call first in every AI route. Returns null when the caller may go on, or the
// Response to send back when they may not.
export async function refuseAiAccess(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) return Response.json({ error: "Not signed in." }, { status: 401 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return Response.json({ error: "Your session has expired — sign in again." }, { status: 401 });
  }
  if (!mayUseAi(data.user.email)) {
    return Response.json({ error: "AI features aren't enabled for your account." }, { status: 403 });
  }
  return null;
}
