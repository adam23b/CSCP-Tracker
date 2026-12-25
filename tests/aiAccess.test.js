import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAIL } from "../lib/constants";

const { getUser, askClaude } = vi.hoisted(() => ({ getUser: vi.fn(), askClaude: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser } }) }));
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
  vi.stubEnv("AI_ALLOWED_EMAILS", "");
  getUser.mockReset();
  askClaude.mockReset().mockResolvedValue({ stop_reason: "refusal", content: [] });
});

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

  it("refuses a signed-in stranger without spending anything", async () => {
    signedInAs("stranger@example.com");
    expect((await call(route)).status).toBe(403);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it("lets the owner through", async () => {
    signedInAs(ADMIN_EMAIL.toUpperCase());
    await call(route);
    expect(askClaude).toHaveBeenCalledOnce();
  });

  it("lets someone on the allowed list through", async () => {
    vi.stubEnv("AI_ALLOWED_EMAILS", "a@example.com, Friend@Example.com");
    signedInAs("friend@example.com");
    await call(route);
    expect(askClaude).toHaveBeenCalledOnce();
  });
});

it("refuses an account with no email, even when the list is blank", async () => {
  signedInAs(undefined);
  expect((await call("explain-card")).status).toBe(403);
});
