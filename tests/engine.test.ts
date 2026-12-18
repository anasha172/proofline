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
