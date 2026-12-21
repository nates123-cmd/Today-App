import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { gateState } from "./gate.js";

// The musts gate, as seen from the Mac.
//
// A Claude Code UserPromptSubmit hook (tools/musts-gate/) calls this before a
// personal project session's first prompt each day:
//
//   GET  ?date=YYYY-MM-DD
//        -> { open, why, next, musts: [{ label, first_action, worst, done }] }
//   POST { kind: 'blocked'|'override'|'open', date, reason?, cwd?, session_id? }
//        -> log one gate event (overrides are the data for the weekly check)
//
// Auth: `x-capture-key` must equal the project's CAPTURE_KEY secret. That key
// already lives on the Mac (~/.config/capture-reminders.env) for the Reminders
// agent, so the hook needs no new secret. Deployed with --no-verify-jwt because
// this key check IS the gate; the Mac has no user JWT.
//
// The DATE comes from the caller. The Mac knows its local day; this function
// runs in UTC and must not guess (see the toISOString landmine in src/lib/day.js).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-capture-key",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });

const SB = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CAPTURE_KEY = Deno.env.get("CAPTURE_KEY");
// Same owner as ical-ingest / reminders-ingest.
const OWNER_ID = "24c79501-4011-46c9-a3d3-a716d732d69c";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(["blocked", "override", "open"]);

function rest(path: string, init: RequestInit = {}) {
  return fetch(`${SB}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
}

function sameKey(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const given = req.headers.get("x-capture-key") || "";
  if (!CAPTURE_KEY || !sameKey(given, CAPTURE_KEY)) return json({ error: "unauthorized" }, 401);

  const url = new URL(req.url);

  if (req.method === "GET") {
    const date = url.searchParams.get("date") || "";
    if (!DATE_RE.test(date)) return json({ error: "date=YYYY-MM-DD required" }, 400);
    const r = await rest(
      `today_musts?user_id=eq.${OWNER_ID}&date=eq.${date}` +
        `&select=label,first_action,worst,done,position,carried_count&order=position.asc`,
    );
    if (!r.ok) return json({ error: "read failed", detail: await r.text() }, 502);
    const musts = await r.json();
    return json({ date, ...gateState(date, musts) });
  }

  if (req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return json({ error: "bad json" }, 400);
    }
    const kind = String(body.kind || "");
    const date = String(body.date || "");
    if (!KINDS.has(kind)) return json({ error: "kind must be blocked|override|open" }, 400);
    if (!DATE_RE.test(date)) return json({ error: "date=YYYY-MM-DD required" }, 400);
    const clip = (v: unknown, n: number) => (v == null ? null : String(v).slice(0, n));
    const r = await rest("today_gate_events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        user_id: OWNER_ID,
        date,
        kind,
        reason: clip(body.reason, 500),
        cwd: clip(body.cwd, 300),
        session_id: clip(body.session_id, 100),
      }),
    });
    if (!r.ok) return json({ error: "log failed", detail: await r.text() }, 502);
    return json({ ok: true });
  }

  return json({ error: "method not allowed" }, 405);
});
