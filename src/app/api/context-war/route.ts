import { parseCase } from "../../../engine/parse";
import { extract } from "../../../engine/extract";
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
  try {
    debug = new URL(request.url).searchParams.get("debug") === "1";
  } catch {
    /* relative URL in tests: no debug */
  }

  let parsed: ParsedCase = { caseId: "", question: "", documents: [], warnings: [] };
  let body: ApiResponse;
  try {
    const raw = await request.text();
    parsed = parseCase(raw);
    const ex = await extract(parsed);
    const res = resolve(ex);
    const verdict = decide(ex, res);
    const safe = validateResponse(verdict, parsed.documents.map((d) => d.id), res.fallbackPolicyId);
    body = safe;
    if (debug) {
      body.rationale = [...parsed.warnings.map((w) => `input: ${w}`), ...verdict.rationale];
      body.trace = {
        case_id: parsed.caseId,
        student: ex.student,
        drive: ex.drive,
        extractor: ex.source,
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
