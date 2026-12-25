import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dailyAiLimit } from "../lib/aiAccess";
import { ADMIN_EMAIL } from "../lib/constants";

const { createClient, getUser, rpc, askClaude } = vi.hoisted(() => {
  const getUser = vi.fn();
  const rpc = vi.fn();
  return { getUser, rpc, askClaude: vi.fn(), createClient: vi.fn(() => ({ auth: { getUser }, rpc })) };
});
vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: askClaude };
  },
}));

// A body each AI route accepts, so a request that gets past the access check
// really does reach Claude. A new AI route fails below until it is added here.
const BODIES = {
  "explain-card": { front: "EOQ?", back: "Economic order quantity" },
  "generate-cards": { notes: "Safety stock buffers against variability in demand and supply." },
  "generate-quiz": { moduleId: 1 },
  "tag-notes": { notes: [{ id: "n1", module_id: 1, title: "Forecasting" }] },
};

const API = path.resolve(import.meta.dirname, "../app/api");
const aiRoutes = readdirSync(API, { recursive: true })
  .map((f) => String(f).replaceAll("\\", "/"))
  .filter((f) => f.endsWith("route.js") && readFileSync(path.join(API, f), "utf8").includes("@anthropic-ai/sdk"))
  .map((f) => path.posix.dirname(f));

async function call(route, token = "token") {
  const { POST } = await import(`../app/api/${route}/route.js`);
  return POST(
    new Request("http://localhost/api", {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(BODIES[route]),
    }),
  );
}

const signedInAs = (email) => getUser.mockResolvedValue({ data: { user: { email } }, error: null });

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.stubEnv("AI_DAILY_LIMIT", "");
  signedInAs("student@example.com");
  rpc.mockReset().mockResolvedValue({ data: true, error: null });
  askClaude.mockReset().mockResolvedValue({ stop_reason: "refusal", content: [] });
});
afterEach(() => vi.restoreAllMocks());

it("knows a request body for every AI route", () => {
  expect([...aiRoutes].sort()).toEqual(Object.keys(BODIES).sort());
});

describe.each(aiRoutes)("/api/%s", (route) => {
  it("refuses a caller with no token", async () => {
    expect((await call(route, null)).status).toBe(401);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it("refuses an expired session", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new Error("expired") });
    expect((await call(route)).status).toBe(401);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it("lets a signed-in user through, and counts the request", async () => {
    await call(route);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("use_ai_call", { daily_limit: 30 });
    expect(askClaude).toHaveBeenCalledOnce();
  });

  it("stops a user who has reached the limit", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect((await call(route)).status).toBe(429);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it("refuses when requests cannot be counted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { message: "no such function" } });
    expect((await call(route)).status).toBe(503);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it("never limits the owner", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    signedInAs(ADMIN_EMAIL.toUpperCase());
    await call(route);
    expect(askClaude).toHaveBeenCalledOnce();
  });
});

it.each([["5", 5], ["0", 0], ["", 30], ["lots", 30], ["-1", 30]])("reads AI_DAILY_LIMIT %j as %i", (raw, limit) => {
  vi.stubEnv("AI_DAILY_LIMIT", raw);
  expect(dailyAiLimit()).toBe(limit);
});

it("asks the database as the caller, not as an anonymous visitor", async () => {
  await call("explain-card", "their-token");
  expect(createClient.mock.lastCall[2].global.headers.Authorization).toBe("Bearer their-token");
});
