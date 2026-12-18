import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { POST, OPTIONS } from "../src/app/api/context-war/route";

/* API contract: every request gets HTTP 200 and a valid body, whatever is sent. */

const DIR = join(__dirname, "fixtures");
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));
const demo = fixtures.find((f) => f.name === "demo")!;

async function post(body: string | undefined, query = "") {
  const res = await POST(
    new Request(`http://local/api/context-war${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

function expectValid(json: Record<string, unknown>, packetIds: string[]) {
  expect(["eligible", "ineligible", "insufficient_info"]).toContain(json.decision);
  const ev = json.evidence as string[];
  expect(Array.isArray(ev)).toBe(true);
  expect(ev.length).toBeGreaterThanOrEqual(1);
  expect(ev.length).toBeLessThanOrEqual(5);
  expect(new Set(ev).size).toBe(ev.length);
  if (packetIds.length) for (const id of ev) expect(packetIds).toContain(id);
}

beforeEach(() => {
  vi.stubEnv("GROQ_API_KEY", ""); // rules path unless a test opts in
  vi.stubEnv("GEMINI_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("golden fixtures through the route", () => {
  it.each(fixtures.map((f) => [f.name, f]))("%s", async (_n, f) => {
    const { status, json } = await post(JSON.stringify(f.request));
    expect(status).toBe(200);
    expectValid(json, f.request.documents.map((d: { id: string }) => d.id));
    expect(json.decision).toBe(f.expected.decision);
    expect([...(json.evidence as string[])].sort()).toEqual([...f.expected.evidence].sort());
  });
});

describe("response shape", () => {
  it("has only decision and evidence by default", async () => {
    const { json } = await post(JSON.stringify(demo.request));
    expect(Object.keys(json).sort()).toEqual(["decision", "evidence"]);
  });
  it("adds rationale and trace with ?debug=1", async () => {
    const { json } = await post(JSON.stringify(demo.request), "?debug=1");
    expect(Array.isArray(json.rationale)).toBe(true);
    expect((json.trace as { extractor: string }).extractor).toBe("rules");
  });
  it("answers OPTIONS for browsers", async () => {
    const res = await OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("malformed and partial input still returns a valid 200", () => {
  const ids = ["D1", "D2", "D3", "D5"];
  it.each([
    ["truncated JSON", '{"case_id": "C-001", "documents": [ {"id": "D1", "text": '],
    ["empty body", undefined],
    ["empty string", ""],
    ["plain text", "hello"],
    ["JSON null", "null"],
    ["JSON number", "42"],
    ["JSON string", '"a string"'],
    ["array of numbers", "[1, 2, 3]"],
    ["object without documents", '{"case_id": "X", "question": "Does Asha qualify for the Nexa drive?"}'],
    ["documents is a string", '{"question": "q", "documents": "D1: text"}'],
    ["documents is empty", '{"question": "q", "documents": []}'],
  ])("%s", async (_n, body) => {
    const { status, json } = await post(body);
    expect(status).toBe(200);
    expectValid(json, []);
    expect(json.decision).toBe("insufficient_info");
  });

  it("missing question: still valid, IDs from the packet", async () => {
    const req = { ...demo.request, question: undefined };
    const { status, json } = await post(JSON.stringify(req));
    expect(status).toBe(200);
    expectValid(json, ids);
  });

  it("documents with null entries and numeric IDs", async () => {
    const { json } = await post(JSON.stringify({ question: "q", documents: [null, { id: 7, text: "Nexa requires CGPA 7.0" }, 5] }));
    expectValid(json, ["D1", "7", "D3"]);
  });

  it("alias field names: caseId, doc_id, content", async () => {
    const req = {
      caseId: "C-9",
      question: demo.request.question,
      documents: demo.request.documents.map((d: { id: string; text: string }) => ({ doc_id: d.id, content: d.text })),
    };
    const { json } = await post(JSON.stringify(req));
    expect(json).toEqual({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("documents as a map { id: text }", async () => {
    const req = {
      question: demo.request.question,
      documents: Object.fromEntries(demo.request.documents.map((d: { id: string; text: string }) => [d.id, d.text])),
    };
    const { json } = await post(JSON.stringify(req));
    expect(json).toEqual({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });

  it("a 30-record packet with noise keeps evidence minimal", async () => {
    const noise = Array.from({ length: 26 }, (_, i) => ({ id: `N${i + 1}`, text: `Notice ${i + 1}: the library closes at ${i % 12 + 1} pm on Fridays.` }));
    const req = { ...demo.request, documents: [...demo.request.documents, ...noise] };
    const { json } = await post(JSON.stringify(req));
    expect(json).toEqual({ decision: "eligible", evidence: ["D1", "D3", "D5"] });
  });
});

describe("response time", () => {
  it("the rule path answers a 30-record packet in well under a second", async () => {
    const f = fixtures.find((x) => x.name === "adversarial-noise-30")!;
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) await post(JSON.stringify(f.request));
    const per = (performance.now() - t0) / 20;
    expect(per).toBeLessThan(200);
  });

  it("all model providers hanging still answers inside maxDuration", async () => {
    vi.stubEnv("GROQ_API_KEY", "g");
    vi.stubEnv("GEMINI_API_KEY", "m");
    vi.stubEnv("LLM_TIMEOUT_MS", "100");
    vi.stubGlobal("fetch", (_u: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    const t0 = Date.now();
    const { json } = await post(JSON.stringify(demo.request), "?debug=1");
    expect(Date.now() - t0).toBeLessThan(1000); // 2 × 100 ms timeouts, then rules
    expect((json.rationale as string[]).filter((r) => r.includes("timeout after 100 ms"))).toHaveLength(2);
    expect({ decision: json.decision, evidence: json.evidence }).toEqual(demo.expected);
  });
});

describe("model path failures through the route", () => {
  it("simulated model timeout falls back and stays valid and fast", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubEnv("LLM_TIMEOUT_MS", "50");
    vi.stubGlobal("fetch", (_u: string, init: RequestInit) =>
      new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })))));
    const t0 = Date.now();
    const { status, json } = await post(JSON.stringify(demo.request), "?debug=1");
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(status).toBe(200);
    expect((json.trace as { extractor: string }).extractor).toBe("rules");
    expect((json.rationale as string[]).join(" ")).toMatch(/timeout after 50 ms/);
    expect({ decision: json.decision, evidence: json.evidence }).toEqual(demo.expected);
  });

  it("model returning junk falls back", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ choices: [{ message: { content: "{{{not json" } }] })));
    const { json } = await post(JSON.stringify(demo.request));
    expect(json).toEqual(demo.expected);
  });

  it("caps evidence at five when a valid proof would need more", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    const fields = ["a", "b", "c", "d", "e", "f"];
    const docs = [
      { id: "P", text: "Nexa requires a 1, b 2, c 3, d 4, e 5, f 6." },
      ...fields.map((f, i) => ({ id: `F${i}`, text: `Official record: Asha ${f} ${i + 1}.` })),
    ];
    const model = {
      student: "asha",
      drive: "nexa",
      records: [
        { id: "P", kind: "policy", drive: "nexa", status: "final", authority: "official", subject: null, rules: fields.map((f, i) => ({ field: f, op: ">=", value: i + 1 })), facts: [], refs: [], date: null },
        ...fields.map((f, i) => ({ id: `F${i}`, kind: "student_fact", drive: null, status: "unspecified", authority: "official", subject: "asha", rules: [], facts: [{ field: f, value: i + 1 }], refs: [], date: null })),
      ],
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(model) } }] })));
    const { json } = await post(JSON.stringify({ question: "Does Asha qualify for the Nexa drive?", documents: docs }));
    expect(json.decision).toBe("eligible");
    expectValid(json, docs.map((d) => d.id));
    expect((json.evidence as string[]).length).toBe(5);
  });
});
