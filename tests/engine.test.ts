import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCase } from "../src/engine/parse";
import { extractRules, questionTargets } from "../src/engine/extract";
import { resolve } from "../src/engine/resolve";
import { decide } from "../src/engine/decide";
import { validateResponse } from "../src/engine/validate";
import type { ExtractedRecord, Extraction } from "../src/types";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", `${name}.json`), "utf8"));

function runRules(request: unknown) {
  const parsed = parseCase(JSON.stringify(request));
  const ex = extractRules(parsed);
  const res = resolve(ex);
  const v = decide(ex, res);
  return { ...validateResponse(v, parsed.documents.map((d) => d.id), res.fallbackPolicyId), ex, res, v };
}

/** Build an Extraction by hand so resolve/decide are tested without any text parsing. */
function rec(p: Partial<ExtractedRecord> & { id: string }, index: number): ExtractedRecord {
  return { kind: "other", drive: null, status: "unspecified", authority: "official", subject: null, rules: [], facts: [], refs: [], date: null, index, ...p };
}
function ex(records: (Partial<ExtractedRecord> & { id: string })[]): Extraction {
  return { student: "asha", drive: "nexa", source: "rules", notes: [], records: records.map(rec) };
}
const POLICY = { kind: "policy" as const, drive: "nexa", rules: [{ field: "cgpa", op: ">=" as const, value: 7 }, { field: "active_backlogs", op: "<=" as const, value: 0 }] };

describe("demo case (rules path)", () => {
  const demo = fixture("demo");
  it("returns eligible with D1, D3, D5", () => {
    const out = runRules(demo.request);
    expect(out.decision).toBe(demo.expected.decision);
    expect(out.evidence).toEqual(demo.expected.evidence);
  });

  it("extracts the demo records correctly", () => {
    const { ex } = runRules(demo.request);
    expect(ex.student).toBe("asha");
    expect(ex.drive).toBe("nexa");
    const [d1, d2, d3, d5] = ex.records;
    expect(d1).toMatchObject({ kind: "policy", drive: "nexa", status: "unspecified" });
    expect(d1.rules).toEqual([{ field: "cgpa", op: ">=", value: 7 }, { field: "active_backlogs", op: "<=", value: 0 }]);
    expect(d2).toMatchObject({ kind: "policy", status: "draft" });
    expect(d2.rules).toEqual([{ field: "cgpa", op: ">=", value: 7.5 }]);
    expect(d3).toMatchObject({ kind: "student_fact", authority: "official", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] });
    expect(d5).toMatchObject({ kind: "student_fact", facts: [{ field: "active_backlogs", value: 0 }] });
  });

  it("sets the draft aside", () => {
    const { res } = runRules(demo.request);
    expect(res.setAside.find((s) => s.id === "D2")?.reason).toMatch(/draft/);
  });
});

describe("question targets", () => {
  it.each([
    ["Does Asha qualify for the Nexa drive?", "asha", "nexa"],
    ["Is Ravi eligible for the Orbit placement?", "ravi", "orbit"],
    ["Can Meera apply to Zentra's campus drive?", "meera", "zentra"],
  ])("%s", (q, s, d) => {
    expect(questionTargets(q)).toEqual({ student: s, drive: d });
  });
});

describe("resolve and decide", () => {
  it("final policy beats draft", () => {
    const e = ex([POLICY && { id: "P1", ...POLICY }, { id: "P2", kind: "policy", drive: "nexa", status: "draft", rules: [{ field: "cgpa", op: ">=", value: 9 }] },
      { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }, { field: "active_backlogs", value: 0 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("eligible");
    expect(v.evidence).toEqual(["P1", "F1"]);
  });

  it("an official correction replaces the record it corrects", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 6.5 }] },
      { id: "F2", kind: "student_fact", subject: "asha", facts: [{ field: "active_backlogs", value: 0 }] },
      { id: "C1", kind: "correction", subject: "asha", refs: ["F1"], facts: [{ field: "cgpa", value: 7.4 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("eligible");
    expect(v.evidence).toEqual(["P1", "F2", "C1"]);
  });

  it("a chain of corrections resolves to the latest", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] },
      { id: "F2", kind: "student_fact", subject: "asha", facts: [{ field: "active_backlogs", value: 0 }] },
      { id: "C1", kind: "correction", subject: "asha", refs: ["F1"], facts: [{ field: "cgpa", value: 7.6 }] },
      { id: "C2", kind: "correction", subject: "asha", refs: ["C1"], facts: [{ field: "cgpa", value: 6.9 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("ineligible");
    expect(v.evidence).toEqual(["P1", "C2"]);
  });

  it("an unofficial message never overrides an official record", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] },
      { id: "F2", kind: "student_fact", subject: "asha", facts: [{ field: "active_backlogs", value: 2 }] },
      { id: "M1", kind: "message", authority: "unofficial", subject: "asha", facts: [{ field: "active_backlogs", value: 0 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("ineligible");
    expect(v.evidence).toEqual(["P1", "F2"]);
  });

  it("equal-authority official records that disagree give insufficient_info", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] },
      { id: "F2", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 6.4 }] },
      { id: "F3", kind: "student_fact", subject: "asha", facts: [{ field: "active_backlogs", value: 0 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("insufficient_info");
    expect(v.evidence).toEqual(["P1", "F1", "F2"]);
  });

  it("a proven failure wins even when another fact is missing", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 6.1 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("ineligible");
    expect(v.evidence).toEqual(["P1", "F1"]);
  });

  it("a missing fact with no disqualifier gives insufficient_info citing the policy and proven facts", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("insufficient_info");
    expect(v.evidence).toEqual(["P1", "F1"]);
  });

  it("ignores a policy for another drive", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "P9", kind: "policy", drive: "orbit", rules: [{ field: "cgpa", op: ">=", value: 8 }] },
      { id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }, { field: "active_backlogs", value: 0 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("eligible");
    expect(v.evidence).toEqual(["P1", "F1"]);
  });

  it("ignores facts about another student", () => {
    const e = ex([{ id: "P1", ...POLICY }, { id: "F1", kind: "student_fact", subject: "ravi", facts: [{ field: "cgpa", value: 5 }] },
      { id: "F2", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }, { field: "active_backlogs", value: 0 }] }]);
    expect(decide(e, resolve(e)).decision).toBe("eligible");
  });

  it("no policy at all gives insufficient_info", () => {
    const e = ex([{ id: "F1", kind: "student_fact", subject: "asha", facts: [{ field: "cgpa", value: 7.2 }] }]);
    const v = decide(e, resolve(e));
    expect(v.decision).toBe("insufficient_info");
  });
});

describe("validator", () => {
  const ids = ["D1", "D2", "D3"];
  it("passes a valid answer through", () => {
    expect(validateResponse({ decision: "eligible", evidence: ["D1", "D3"] }, ids)).toEqual({ decision: "eligible", evidence: ["D1", "D3"] });
  });
  it("repairs unknown decisions, unknown IDs, repeats and length", () => {
    expect(validateResponse({ decision: "maybe", evidence: ["D1", "D1", "X9"] }, ids)).toEqual({ decision: "insufficient_info", evidence: ["D1"] });
    const many = ["A", "B", "C", "D", "E", "F", "G"];
    expect(validateResponse({ decision: "eligible", evidence: many }, many).evidence).toHaveLength(5);
  });
  it("falls back to the policy ID, then the first ID", () => {
    expect(validateResponse(null, ids, "D2")).toEqual({ decision: "insufficient_info", evidence: ["D2"] });
    expect(validateResponse({ decision: "eligible", evidence: [] }, ids)).toEqual({ decision: "insufficient_info", evidence: ["D1"] });
  });
});

describe("parser tolerance", () => {
  it("accepts aliases for case id, doc id and text", () => {
    const p = parseCase({ caseId: "X", question: "q", documents: [{ doc_id: "A1", content: "one", source: "email" }, { id: 7, body: "two" }] });
    expect(p.caseId).toBe("X");
    expect(p.documents.map((d) => [d.id, d.text])).toEqual([["A1", "one"], ["7", "two"]]);
    expect(p.documents[0].hints).toEqual({ source: "email" });
  });
  it("never throws on garbage", () => {
    expect(parseCase("{not json").documents).toEqual([]);
    expect(parseCase(null).documents).toEqual([]);
    expect(parseCase(42).warnings.length).toBeGreaterThan(0);
  });
});

describe("Phase 3 paired cases (rules path)", () => {
  it.each(["paired-cgpa-drops", "paired-backlog-appears", "paired-draft-becomes-final"])("%s", (name) => {
    const f = fixture(name);
    const out = runRules(f.request);
    expect({ decision: out.decision, evidence: out.evidence }).toEqual(f.expected);
  });
});


/* ---------------- Rules first; the model only reads what the rules could not parse ---------------- */
import { beforeEach } from "vitest";
import { breaker, extract, grounded, needsModel, BREAKER_MS, type Provider } from "../src/engine/extract";

/** D5 uses "KTs", which the rules do not read as backlogs, so only D5 should go to the model. */
const KT_CASE = {
  case_id: "KT",
  question: "Does Asha qualify for the Nexa drive?",
  documents: [
    { id: "D1", text: "Nexa requires a CGPA of at least 7.0 and zero active backlogs." },
    { id: "D2", text: "Draft policy: Nexa requires a CGPA of at least 7.5." },
    { id: "D3", text: "Official record: Asha, CGPA 7.2." },
    { id: "D5", text: "Exam cell: Asha has 2 KTs pending in semester 5." },
  ],
};
const D5_MODEL = {
  student: "asha",
  drive: "nexa",
  records: [{ id: "D5", kind: "student_fact", drive: null, status: "unspecified", authority: "official", subject: "asha", rules: [], facts: [{ field: "backlogs", value: 2 }], refs: [], date: null }],
};
const groq: Provider = { name: "groq", url: "https://groq.test/chat", apiKey: "g", model: "openai/gpt-oss-120b" };
const gemini: Provider = { name: "gemini", url: "https://gemini.test/chat", apiKey: "m", model: "gemini-3.5-flash-lite" };

type Call = { url: string; body: { messages: { role: string; content: string }[] } & Record<string, unknown> };
function recorder(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    return respond();
  }) as unknown as typeof fetch;
  return { calls, f };
}
const answer = (content: unknown) => () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
const hang = ((_u: string, init: RequestInit) =>
  new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as unknown as typeof fetch;

async function runWith(request: unknown, opts: Parameters<typeof extract>[1]) {
  const parsed = parseCase(request);
  const e = await extract(parsed, opts);
  const res = resolve(e);
  const v = decide(e, res);
  return { ...validateResponse(v, parsed.documents.map((d) => d.id), res.fallbackPolicyId), e };
}

describe("rules first", () => {
  beforeEach(() => breaker.reset());

  it("never calls the model when the rules parse every record (demo)", async () => {
    const { calls, f } = recorder(answer(D5_MODEL));
    const out = await runWith(fixture("demo").request, { providers: [groq], fetchImpl: f });
    expect(calls).toHaveLength(0);
    expect(out.e.source).toBe("rules");
    expect(out.e.notes).toEqual(["model not needed: the rules parsed every record"]);
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("flags only the record the rules could not parse", () => {
    const parsed = parseCase(KT_CASE);
    const r = extractRules(parsed);
    const flagged = parsed.documents.filter((d, i) => needsModel(d, r.records[i], r.student, r.drive)).map((d) => d.id);
    expect(flagged).toEqual(["D5"]);
  });

  it("sends only that record to the model and merges the answer", async () => {
    const { calls, f } = recorder(answer(D5_MODEL));
    const out = await runWith(KT_CASE, { providers: [groq], fetchImpl: f });
    expect(calls).toHaveLength(1);
    const sent = JSON.parse(calls[0].body.messages[1].content) as { records: { id: string }[] };
    expect(sent.records.map((r) => r.id)).toEqual(["D5"]);
    expect(calls[0].body.temperature).toBe(0);
    expect(out.e.source).toBe("rules+model");
    expect(out.e.modelIds).toEqual(["D5"]);
    expect(out).toMatchObject({ decision: "ineligible", evidence: ["D1", "D5"] });
  });

  it("without the model the same case is still a valid answer", async () => {
    const out = await runWith(KT_CASE, { providers: [] });
    expect(out.e.notes[1]).toBe("model skipped: no model API key configured");
    expect(out).toMatchObject({ decision: "insufficient_info", evidence: ["D1", "D3"] });
  });
});

describe("model failures: no retry, rules answer, circuit breaker", () => {
  beforeEach(() => breaker.reset());

  it.each([
    ["HTTP 429", () => new Response('{"error":{"message":"Rate limit reached in organization org_SECRET","code":"rate_limit_exceeded"}}', { status: 429 }), "groq failed: HTTP 429 rate limited rate_limit_exceeded"],
    ["HTTP 503", () => new Response('{"error":{"status":"UNAVAILABLE","message":"overloaded project 12345"}}', { status: 503 }), "groq failed: HTTP 503 UNAVAILABLE"],
    ["junk JSON", answer("not an object") as () => Response, "groq failed"],
  ])("%s: one call, no retry, rules answer, breaker opens", async (_n, respond, note) => {
    const { calls, f } = recorder(respond);
    const out = await runWith(KT_CASE, { providers: [groq, gemini], fetchImpl: f });
    expect(calls).toHaveLength(1); // no retry, no second provider
    expect(calls[0].url).toBe(groq.url);
    expect(out.e.source).toBe("rules");
    expect(out.e.notes[1]).toContain(note);
    expect(JSON.stringify(out.e.notes)).not.toMatch(/SECRET|12345/);
    expect(out).toMatchObject({ decision: "insufficient_info", evidence: ["D1", "D3"] });
    expect(breaker.isOpen()).toBe(true);
  });

  it("a timeout returns the rules answer at the hard limit", async () => {
    const t0 = Date.now();
    const out = await runWith(KT_CASE, { providers: [groq], fetchImpl: hang, timeoutMs: 80 });
    expect(Date.now() - t0).toBeLessThan(600);
    expect(out.e.notes[1]).toMatch(/groq failed: timeout after 80 ms; rules answer used; model paused for 60 s/);
    expect(out.decision).toBe("insufficient_info");
  });

  it("while the breaker is open the model is not called", async () => {
    breaker.trip();
    const { calls, f } = recorder(answer(D5_MODEL));
    const out = await runWith(KT_CASE, { providers: [groq], fetchImpl: f });
    expect(calls).toHaveLength(0);
    expect(out.e.notes[1]).toMatch(/model skipped: circuit open for \d+ s after a failure/);
  });

  it("the breaker closes after 60 seconds", () => {
    const now = Date.now();
    breaker.trip(now);
    expect(breaker.isOpen(now + BREAKER_MS - 1)).toBe(true);
    expect(breaker.isOpen(now + BREAKER_MS + 1)).toBe(false);
  });

  it("drops a number the record text does not contain", async () => {
    const bad = structuredClone(D5_MODEL);
    bad.records[0].facts = [{ field: "backlogs", value: 0 }, { field: "cgpa", value: 9.9 }];
    const out = await runWith(KT_CASE, { providers: [groq], fetchImpl: recorder(answer(bad)).f });
    expect(out.e.notes.join(" ")).toMatch(/dropped cgpa=9.9, number not in the text/);
  });

  it("grounding accepts number words and zero phrases", () => {
    expect(grounded("Asha has one active backlog.", 1)).toBe(true);
    expect(grounded("Asha has no active backlogs.", 0)).toBe(true);
    expect(grounded("CGPA 7.20 on record", 7.2)).toBe(true);
    expect(grounded("CGPA 7.2", 7.5)).toBe(false);
  });
});
