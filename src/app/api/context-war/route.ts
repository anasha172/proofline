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

/**
 * POST /api/context-war
 * Always HTTP 200 with { decision, evidence }. `?debug=1` adds rationale and trace.
 */
export async function POST(request: Request): Promise<Response> {
  let debug = false;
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
  } catch {
    /* relative URL in tests: defaults */
  }

  let parsed: ParsedCase = { caseId: "", question: "", documents: [], warnings: [] };
  let body: ApiResponse;
  try {
    const raw = await request.text();
    parsed = parseCase(raw);
    const ex = await extract(parsed, opts);
    const res = resolve(ex);
    const verdict = decide(ex, res);
    const safe = validateResponse(verdict, parsed.documents.map((d) => d.id), res.fallbackPolicyId);
    body = safe;
    if (debug) {
      body.rationale = [...parsed.warnings.map((w) => `input: ${w}`), ...ex.notes.map((n) => `extract: ${n}`), ...verdict.rationale];
      body.trace = {
        case_id: parsed.caseId,
        student: ex.student,
        drive: ex.drive,
        extractor: ex.source,
        model: ex.model ?? null,
        records: ex.records,
        checks: verdict.checks,
        set_aside: res.setAside,
      };
    }
  } catch (err) {
    const ids = parsed.documents.map((d) => d.id);
    const policyLike = parsed.documents.find((d) => /\b(requires?|minimum|at least|policy|eligib)/i.test(d.text))?.id;
    body = validateResponse({ decision: "insufficient_info", evidence: [] }, ids, policyLike);
    if (debug) body.rationale = [`internal error, safe fallback: ${err instanceof Error ? err.message : String(err)}`];
  }

  return Response.json(body, { status: 200, headers: HEADERS });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: HEADERS });
}
