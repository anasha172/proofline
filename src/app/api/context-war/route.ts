import { createHash } from "node:crypto";
import { parseCase } from "../../../engine/parse";
import { extract, optionsFromEnv } from "../../../engine/extract";
import { resolve } from "../../../engine/resolve";
import { decide } from "../../../engine/decide";
import { validateResponse } from "../../../engine/validate";
import type { ApiResponse, ParsedCase } from "../../../types";

export const maxDuration = 30;

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

/* Result cache: same request body (and same test switches) -> same answer, no second model call.
 * In memory, per server instance. Bounded size, oldest entry evicted first. */
type Full = { decision: ApiResponse["decision"]; evidence: string[]; rationale: string[]; trace: Record<string, unknown> };
const CACHE = new Map<string, { at: number; value: Full }>();
const CACHE_MAX = 500;
const CACHE_TTL_MS = 10 * 60 * 1000;

function cacheGet(key: string): Full | null {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    CACHE.delete(key);
    return null;
  }
  return hit.value;
}
function cacheSet(key: string, value: Full) {
  CACHE.delete(key);
  CACHE.set(key, { at: Date.now(), value });
  if (CACHE.size > CACHE_MAX) CACHE.delete(CACHE.keys().next().value as string);
}

/**
 * POST /api/context-war
 * Always HTTP 200 with { decision, evidence }. `?debug=1` adds rationale and trace.
 */
export async function POST(request: Request): Promise<Response> {
  let debug = false;
  let switches = "";
  const opts = optionsFromEnv();
  try {
    const q = new URL(request.url).searchParams;
    debug = q.get("debug") === "1";
    // Test switches. They can only make the request use the rule extractor sooner, never change a rule.
    if (q.get("extractor") === "rules") opts.mode = "rules";
    const only = q.get("providers");
    if (only) opts.providers = (opts.providers ?? []).filter((p) => only.split(",").includes(p.name));
    const t = Number(q.get("llm_timeout_ms"));
    if (Number.isFinite(t) && t > 0) opts.timeoutMs = Math.min(t, opts.timeoutMs ?? t);
    switches = `${opts.mode}|${only ?? ""}|${opts.timeoutMs}`;
  } catch {
    /* relative URL in tests: defaults */
  }

  const useCache = process.env.PROOFLINE_CACHE !== "off";
  let parsed: ParsedCase = { caseId: "", question: "", documents: [], warnings: [] };
  let full: Full;
  let cached = false;
  try {
    const raw = await request.text();
    const key = createHash("sha256").update(raw).digest("hex") + "|" + switches;
    const hit = useCache ? cacheGet(key) : null;
    if (hit) {
      full = hit;
      cached = true;
    } else {
      parsed = parseCase(raw);
      const ex = await extract(parsed, opts);
      const res = resolve(ex);
      const verdict = decide(ex, res);
      const safe = validateResponse(verdict, parsed.documents.map((d) => d.id), res.fallbackPolicyId);
      full = {
        ...safe,
        rationale: [...parsed.warnings.map((w) => `input: ${w}`), ...ex.notes.map((n) => `extract: ${n}`), ...verdict.rationale],
        trace: {
          case_id: parsed.caseId,
          student: ex.student,
          drive: ex.drive,
          extractor: ex.source,
          model: ex.model ?? null,
          model_records: ex.modelIds ?? [],
          records: ex.records,
          checks: verdict.checks,
          set_aside: res.setAside,
        },
      };
      if (useCache) cacheSet(key, full);
    }
  } catch (err) {
    const ids = parsed.documents.map((d) => d.id);
    const policyLike = parsed.documents.find((d) => /\b(requires?|minimum|at least|policy|eligib)/i.test(d.text))?.id;
    const safe = validateResponse({ decision: "insufficient_info", evidence: [] }, ids, policyLike);
    full = { ...safe, rationale: [`internal error, safe fallback: ${err instanceof Error ? err.message : String(err)}`], trace: {} };
  }

  const body: ApiResponse = { decision: full.decision, evidence: full.evidence };
  if (debug) {
    body.rationale = cached ? ["cache: same request body answered earlier; served from cache", ...full.rationale] : full.rationale;
    body.trace = { ...full.trace, cached };
  }
  return Response.json(body, { status: 200, headers: HEADERS });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: HEADERS });
}
