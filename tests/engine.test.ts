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

/* ---------------- Phase 3: model extraction with fallback ---------------- */
import { extract, grounded } from "../src/engine/extract";

const DEMO_MODEL_OUTPUT = {
  student: "Asha",
  drive: "Nexa",
  records: [
    { id: "D1", kind: "policy", drive: "nexa", status: "unspecified", authority: "official", subject: null, rules: [{ field: "min_cgpa", op: ">=", value: 7 }, { field: "active_backlogs", op: "<=", value: 0 }], facts: [], refs: [], date: null },
    { id: "D2", kind: "policy", drive: "nexa", status: "draft", authority: "official", subject: null, rules: [{ field: "cgpa", op: ">=", value: 7.5 }], facts: [], refs: [], date: null },
    { id: "D3", kind: "student_fact", drive: null, status: "unspecified", authority: "official", subject: "asha", rules: [], facts: [{ field: "cgpa", value: 7.2 }], refs: [], date: null },
    { id: "D5", kind: "student_fact", drive: null, status: "unspecified", authority: "official", subject: "asha", rules: [], facts: [{ field: "backlogs", value: 0 }], refs: [], date: null },
  ],
};
const okFetch = (content: unknown) =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 })) as unknown as typeof fetch;

async function runWith(request: unknown, opts: Parameters<typeof extract>[1]) {
  const parsed = parseCase(request);
  const e = await extract(parsed, opts);
  const res = resolve(e);
  const v = decide(e, res);
  return { ...validateResponse(v, parsed.documents.map((d) => d.id), res.fallbackPolicyId), e };
}

describe("model extraction", () => {
  const demo = fixture("demo").request;

  it("uses the model output when it is valid, canonicalising field names", async () => {
    const out = await runWith(demo, { apiKey: "test", fetchImpl: okFetch(DEMO_MODEL_OUTPUT), timeoutMs: 1000 });
    expect(out.e.source).toBe("model");
    expect(out.e.records[0].rules[0].field).toBe("cgpa");
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("sends temperature 0 and a strict json_schema to Groq", async () => {
    let sent: Record<string, unknown> = {};
    const spy = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(DEMO_MODEL_OUTPUT) } }] }));
    }) as unknown as typeof fetch;
    await runWith(demo, { apiKey: "test", model: "openai/gpt-oss-120b", fetchImpl: spy, timeoutMs: 1000 });
    expect(sent.temperature).toBe(0);
    expect((sent.response_format as { type: string }).type).toBe("json_schema");
  });

  it("drops a number the record text does not contain", async () => {
    const bad = structuredClone(DEMO_MODEL_OUTPUT);
    bad.records[2].facts = [{ field: "cgpa", value: 9.9 }];
    const out = await runWith(demo, { apiKey: "test", fetchImpl: okFetch(bad), timeoutMs: 1000 });
    expect(out.e.notes.join(" ")).toMatch(/dropped cgpa=9.9/);
    expect(out.decision).toBe("insufficient_info");
  });

  it("fills a record the model skipped from the rule extractor", async () => {
    const partial = { ...DEMO_MODEL_OUTPUT, records: DEMO_MODEL_OUTPUT.records.filter((r) => r.id !== "D5") };
    const out = await runWith(demo, { apiKey: "test", fetchImpl: okFetch(partial), timeoutMs: 1000 });
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it.each([
    ["HTTP 500", (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch, /HTTP 500/],
    ["non-JSON content", okFetch("not an object") , /./],
    ["thrown network error", (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch, /ECONNRESET/],
  ])("falls back to rules on %s", async (_n, f, note) => {
    const out = await runWith(demo, { apiKey: "test", fetchImpl: f, timeoutMs: 1000 });
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
    expect(out.e.notes.join(" ")).toMatch(note);
  });

  it("falls back to rules on a timeout", async () => {
    const slow = ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as unknown as typeof fetch;
    const t0 = Date.now();
    const out = await runWith(demo, { apiKey: "test", fetchImpl: slow, timeoutMs: 50 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(out.e.source).toBe("rules");
    expect(out.e.notes[0]).toMatch(/timeout after 50 ms/);
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("uses rules with no API key, and never calls fetch", async () => {
    let called = false;
    const f = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
    const out = await runWith(demo, { apiKey: undefined, fetchImpl: f });
    expect(called).toBe(false);
    expect(out.e.notes[0]).toMatch(/no model API key configured/);
    expect(out.decision).toBe("eligible");
  });

  it("grounding accepts number words and zero phrases", () => {
    expect(grounded("Asha has one active backlog.", 1)).toBe(true);
    expect(grounded("Asha has no active backlogs.", 0)).toBe(true);
    expect(grounded("CGPA 7.20 on record", 7.2)).toBe(true);
    expect(grounded("CGPA 7.2", 7.5)).toBe(false);
  });
});

describe("Phase 3 paired cases (rules path)", () => {
  it.each(["paired-cgpa-drops", "paired-backlog-appears", "paired-draft-becomes-final"])("%s", (name) => {
    const f = fixture(name);
    const out = runRules(f.request);
    expect({ decision: out.decision, evidence: out.evidence }).toEqual(f.expected);
  });
});

/* ---------------- Phase 5: provider chain ---------------- */
import type { Provider } from "../src/engine/extract";

describe("provider chain: Groq, then Gemini, then rules", () => {
  const demo = fixture("demo").request;
  const groq: Provider = { name: "groq", url: "https://groq.test/chat", apiKey: "g", model: "openai/gpt-oss-120b" };
  const gemini: Provider = { name: "gemini", url: "https://gemini.test/chat", apiKey: "m", model: "gemini-3.5-flash-lite" };
  const route = (handlers: Record<string, () => Response | Promise<Response>>) =>
    (async (url: string) => handlers[new URL(url).host]()) as unknown as typeof fetch;
  const good = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(DEMO_MODEL_OUTPUT) } }] }));

  it("uses Groq when it answers", async () => {
    const out = await runWith(demo, { providers: [groq, gemini], fetchImpl: route({ "groq.test": good, "gemini.test": () => { throw new Error("should not be called"); } }) });
    expect(out.e.model).toBe("groq/openai/gpt-oss-120b");
    expect(out.decision).toBe("eligible");
  });

  it("moves to Gemini on a Groq 429, without echoing the error body", async () => {
    const out = await runWith(demo, {
      providers: [groq, gemini],
      fetchImpl: route({ "groq.test": () => new Response('{"error":{"message":"Rate limit reached in organization org_SECRET"}}', { status: 429 }), "gemini.test": good }),
    });
    expect(out.e.model).toBe("gemini/gemini-3.5-flash-lite");
    expect(out.e.notes).toContain("groq failed: HTTP 429 rate limited");
    expect(JSON.stringify(out.e.notes)).not.toMatch(/org_SECRET/);
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("accepts a JSON answer wrapped in a code fence", async () => {
    const fenced = () => new Response(JSON.stringify({ choices: [{ message: { content: "```json\n" + JSON.stringify(DEMO_MODEL_OUTPUT) + "\n```" } }] }));
    const out = await runWith(demo, { providers: [gemini], fetchImpl: route({ "gemini.test": fenced }) });
    expect(out.e.source).toBe("model");
  });

  it("falls back to rules when every provider fails", async () => {
    const out = await runWith(demo, {
      providers: [groq, gemini],
      fetchImpl: route({ "groq.test": () => new Response("x", { status: 429 }), "gemini.test": () => new Response("x", { status: 503 }) }),
    });
    expect(out.e.source).toBe("rules");
    expect(out.e.notes).toEqual(["groq failed: HTTP 429 rate limited", "gemini failed: HTTP 503", "all model providers failed, rule extraction used"]);
    expect(out).toMatchObject({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("sends Gemini temperature 0 and a json_schema response format", async () => {
    let sent: Record<string, unknown> = {};
    const spy = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return good();
    }) as unknown as typeof fetch;
    await runWith(demo, { providers: [gemini], fetchImpl: spy });
    expect(sent.model).toBe("gemini-3.5-flash-lite");
    expect(sent.temperature).toBe(0);
    expect((sent.response_format as { type: string }).type).toBe("json_schema");
  });
});

describe("provider error notes", () => {
  it("keep a short error code but never the message", async () => {
    const gemini: Provider = { name: "gemini", url: "https://gemini.test/chat", apiKey: "m", model: "gemini-3.5-flash-lite" };
    const f = (async () =>
      new Response(JSON.stringify({ error: { code: 503, message: "Overloaded for project 123456 org_SECRET", status: "UNAVAILABLE" } }), { status: 503 })) as unknown as typeof fetch;
    const out = await runWith(fixture("demo").request, { providers: [gemini], fetchImpl: f });
    expect(out.e.notes[0]).toBe("gemini failed: HTTP 503 UNAVAILABLE");
    expect(JSON.stringify(out.e.notes)).not.toMatch(/SECRET|123456/);
  });
});
