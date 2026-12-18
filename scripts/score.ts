/**
 * Local scorer using the judges' formula.
 *   decision correct      -> 40
 *   evidence              -> 120 × matching IDs ÷ (submitted count + expected count), at most 60,
 *                            against the best accepted set (expected.evidence or any expected.alternatives)
 *   invalid response      -> 0 for the whole case
 *
 * Usage:
 *   npm run score                          # in-process, through the real route handler
 *   npm run score -- --url https://...     # against a deployed URL
 *   npm run score -- --rules               # force the rule extractor
 *   npm run score -- --url https://... --providers gemini   # only this model provider
 *   npm run score -- --url https://... --delay 15000   # pause between cases (model rate limits)
 *   npm run score -- tests/fixtures/demo.json   # one or more fixture files
 * Exits 1 when any case scores below 100 or any response is invalid.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { POST } from "../src/app/api/context-war/route";

type Fixture = {
  name: string;
  request: { documents?: { id: string }[] } & Record<string, unknown>;
  expected: { decision: string; evidence: string[]; alternatives?: string[][] };
  evidence_assumption?: string;
};

const DECISIONS = ["eligible", "ineligible", "insufficient_info"];

export function isValid(body: unknown, packetIds: string[]): string | null {
  if (!body || typeof body !== "object") return "body is not an object";
  const b = body as { decision?: unknown; evidence?: unknown };
  if (!DECISIONS.includes(b.decision as string)) return `bad decision ${JSON.stringify(b.decision)}`;
  if (!Array.isArray(b.evidence)) return "evidence is not an array";
  if (b.evidence.length < 1 || b.evidence.length > 5) return `evidence has ${b.evidence.length} IDs`;
  if (new Set(b.evidence).size !== b.evidence.length) return "evidence has repeats";
  const unknown = b.evidence.filter((e) => !packetIds.includes(e as string));
  if (unknown.length) return `unknown IDs ${unknown.join(",")}`;
  return null;
}

export function scoreCase(got: { decision: string; evidence: string[] }, expected: Fixture["expected"]): number {
  const decisionPts = got.decision === expected.decision ? 40 : 0;
  const sets = [expected.evidence, ...(expected.alternatives ?? [])];
  let best = 0;
  for (const set of sets) {
    const matches = got.evidence.filter((e) => set.includes(e)).length;
    best = Math.max(best, Math.min(60, (120 * matches) / (got.evidence.length + set.length)));
  }
  return Math.round((decisionPts + best) * 10) / 10;
}

function fixtureFiles(args: string[]): string[] {
  const files = args.filter((a) => a.endsWith(".json"));
  if (files.length) return files;
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".json") ? [p] : [];
    });
  return walk(join(__dirname, "..", "tests", "fixtures")).sort();
}

async function call(f: Fixture, url: string | null, rules: boolean, providers = ""): Promise<{ status: number; body: unknown; ms: number }> {
  const qs = (rules ? "?debug=1&extractor=rules" : "?debug=1") + (providers ? `&providers=${providers}` : "");
  const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f.request) };
  const t0 = Date.now();
  const res = url ? await fetch(`${url.replace(/\/$/, "")}/api/context-war${qs}`, init) : await POST(new Request(`http://local/api/context-war${qs}`, init));
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, ms: Date.now() - t0 };
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const url = urlIdx >= 0 ? args[urlIdx + 1] : null;
  const rules = args.includes("--rules");
  const delayIdx = args.indexOf("--delay");
  const delayMs = delayIdx >= 0 ? Number(args[delayIdx + 1]) || 0 : 0;
  const provIdx = args.indexOf("--providers");
  const providers = provIdx >= 0 ? args[provIdx + 1] : "";
  const skip = new Set([urlIdx, delayIdx, provIdx].filter((i) => i >= 0).map((i) => i + 1));
  const files = fixtureFiles(args.filter((_, i) => !skip.has(i)));

  // Formula self-check against the PRD's worked examples for the demo case.
  const want = { decision: "eligible", evidence: ["D1", "D3", "D5"] };
  const checks = [
    scoreCase({ decision: "eligible", evidence: ["D1", "D3", "D5"] }, want),
    scoreCase({ decision: "eligible", evidence: ["D1", "D3"] }, want),
    scoreCase({ decision: "eligible", evidence: ["D1", "D3", "D5", "D2", "D9"] }, want),
  ];
  const ok = JSON.stringify(checks) === JSON.stringify([100, 88, 85]);
  console.log(`formula check (PRD: exact 100, two of three 88, three plus two extra 85): ${checks.join(" / ")} ${ok ? "OK" : "MISMATCH"}`);
  if (!ok) process.exit(1);

  console.log(`Scoring ${files.length} cases against ${url ?? "the in-process route"}${rules ? " (rules only)" : ""}${providers ? ` (providers: ${providers})` : ""}\n`);
  const pad = (s: string, n: number) => s.padEnd(n);
  console.log(`${pad("case", 34)}${pad("decision (got / want)", 40)}${pad("evidence (got / want)", 34)}${pad("ms", 7)}${pad("score", 7)}extractor`);
  console.log("-".repeat(140));

  let total = 0;
  let failures = 0;
  const extractors: Record<string, number> = {};
  for (const [n, file] of files.entries()) {
    if (n > 0 && delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const f = JSON.parse(readFileSync(file, "utf8")) as Fixture;
    const ids = (f.request.documents ?? []).map((d) => String(d.id));
    const { status, body, ms } = await call(f, url, rules, providers);
    const invalid = status !== 200 ? `HTTP ${status}` : isValid(body, ids);
    const got = (invalid ? { decision: "INVALID", evidence: [] } : body) as { decision: string; evidence: string[] };
    const score = invalid ? 0 : scoreCase(got, f.expected);
    total += score;
    if (score < 100) failures++;
    const mark = f.evidence_assumption ? "*" : " ";
    const t = (body as { trace?: { extractor?: string }; rationale?: string[] }) ?? {};
    const via = t.trace?.extractor ?? "?";
    const why = via === "rules" ? (t.rationale ?? []).find((r) => r.startsWith("extract:"))?.replace(/^extract: /, "").slice(0, 40) ?? "" : "";
    if (via !== "?") extractors[via] = (extractors[via] ?? 0) + 1;
    console.log(
      `${pad(f.name + mark, 34)}${pad(`${got.decision} / ${f.expected.decision}`, 40)}${pad(`${got.evidence.join(",")} / ${f.expected.evidence.join(",")}`, 34)}${pad(String(ms), 7)}${pad(String(score), 7)}${via}${why ? ` (${why})` : ""}${invalid ? `  INVALID: ${invalid}` : ""}`,
    );
  }
  console.log("-".repeat(140));
  console.log(`mean ${(total / files.length).toFixed(1)} / 100 over ${files.length} cases; ${files.length - failures} at 100`);
  console.log(`answered by: ${Object.entries(extractors).map(([k, v]) => `${k} ${v}`).join(", ") || "unknown"}`);
  console.log("* expected evidence rests on our assumption (see the fixture's evidence_assumption)");
  process.exit(failures ? 1 : 0);
}

void main();
