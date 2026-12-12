import { createClient } from "@supabase/supabase-js";
import { buildTodayPlan } from "../../../lib/todayEngine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Notes home page asks here for study status to show on its Today page:
// cards due, minutes logged today, today's target in minutes, what the plan
// says to do next, and days to the exam. Server to server,
// authorised by the secret the apps share (CLASHAPP_SHARED_SECRET), reading
// with the service role key so no browser session is needed. Read-only.
export async function GET(request) {
  const secret = process.env.CLASHAPP_SHARED_SECRET;
  const given = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!secret || given.length !== secret.length || !timingSafeEqual(given, secret)) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not set." }, { status: 503 });

  const url = new URL(request.url);
  const email = (url.searchParams.get("email") || "").trim().toLowerCase();
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const since = url.searchParams.get("since") || `${date}T00:00:00Z`;
  if (!email || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "email and date are required." }, { status: 400 });

  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, { auth: { persistSession: false } });

  const { data: users, error: usersError } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (usersError) return Response.json({ error: usersError.message }, { status: 500 });
  const user = (users?.users || []).find((u) => (u.email || "").toLowerCase() === email);
  if (!user) return Response.json({ cardsDue: 0, minutesToday: 0, daysToExam: null, targetMinutes: null, next: null });

  // Every session, not only today's: the target is worked out from all the
  // hours logged so far against the hours aimed for.
  const [cards, sessions, settings, progress] = await Promise.all([
    admin.from("cards").select("id", { count: "exact", head: true }).eq("user_id", user.id).lte("due_date", date),
    admin.from("sessions").select("module_id, minutes, logged_at").eq("user_id", user.id).limit(5000),
    admin.from("settings").select("start_date, exam_date, target_hours").eq("user_id", user.id).maybeSingle(),
    admin.from("modules_progress").select("module_id, status").eq("user_id", user.id),
  ]);
  if (cards.error) return Response.json({ error: cards.error.message }, { status: 500 });

  const cardsDue = cards.count || 0;
  const allSessions = (sessions.data || []).map((s) => ({ ...s, minutes: Number(s.minutes) || 0 }));
  const sinceMs = Date.parse(since);
  const minutesToday = allSessions
    .filter((s) => s.logged_at && Date.parse(s.logged_at) >= sinceMs)
    .reduce((sum, s) => sum + s.minutes, 0);
  const examDate = settings.data?.exam_date || null;
  const daysToExam = examDate ? Math.round((Date.UTC(...ymd(examDate)) - Date.UTC(...ymd(date))) / 86400000) : null;

  // The same plan the dashboard shows as "Orders of the day". Left out, not
  // guessed at, when it cannot be worked out.
  let targetMinutes = null;
  let next = null;
  if (settings.data?.exam_date && settings.data?.start_date && !sessions.error && !progress.error) {
    try {
      const progressMap = {};
      (progress.data || []).forEach((r) => (progressMap[r.module_id] = r.status));
      const plan = buildTodayPlan({
        settings: { ...settings.data, target_hours: Number(settings.data.target_hours) || 0 },
        progress: progressMap,
        sessions: allSessions,
        today: date,
        dueCount: cardsDue,
      });
      targetMinutes = plan.dailyTargetMin;
      next = plan.items.find((i) => i.kind !== "cards")?.label || null;
    } catch {
      // The feed still answers with the counts.
    }
  }

  return Response.json({ cardsDue, minutesToday, daysToExam, targetMinutes, next });
}

function ymd(s) {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return [y, m - 1, d];
}

function timingSafeEqual(a, b) {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
