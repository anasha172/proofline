import type { Doc, ParsedCase } from "../types";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function pick(o: Obj, keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  // case-insensitive second pass
  const lower = new Map(Object.keys(o).map((k) => [k.toLowerCase(), k]));
  for (const k of keys) {
    const real = lower.get(k.toLowerCase());
    if (real && o[real] !== undefined && o[real] !== null) return o[real];
  }
  return undefined;
}

const asText = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";

const ID_KEYS = ["id", "doc_id", "docId", "document_id", "documentId", "record_id", "recordId", "key"];
const TEXT_KEYS = ["text", "content", "body", "value", "snippet", "message"];
const DOC_LIST_KEYS = ["documents", "docs", "records", "context", "packet", "items", "evidence_pool"];

function toDoc(raw: unknown, index: number, fallbackId?: string): Doc {
  if (typeof raw === "string") return { id: fallbackId ?? `D${index + 1}`, text: raw, hints: {}, index };
  if (!isObj(raw)) return { id: fallbackId ?? `D${index + 1}`, text: asText(raw), hints: {}, index };

  const idRaw = pick(raw, ID_KEYS);
  const id = asText(idRaw).trim() || fallbackId || `D${index + 1}`;
  const text = asText(pick(raw, TEXT_KEYS));
  const used = new Set<string>();
  for (const k of Object.keys(raw)) {
    const lk = k.toLowerCase();
    if (ID_KEYS.some((x) => x.toLowerCase() === lk) || TEXT_KEYS.some((x) => x.toLowerCase() === lk)) used.add(k);
  }
  const hints: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (used.has(k)) continue;
    const s = asText(v);
    if (s) hints[k.toLowerCase()] = s;
  }
  // A record with no text field: fall back to its hint strings so nothing is lost.
  const finalText = text || Object.values(hints).join(". ");
  return { id, text: finalText, hints, index };
}

function findDocs(o: Obj): unknown {
  const direct = pick(o, DOC_LIST_KEYS);
  if (direct !== undefined) return direct;
  // nested wrappers such as { input: {...} } or { case: {...} }
  for (const k of ["input", "case", "data", "payload", "request"]) {
    const inner = o[k];
    if (isObj(inner)) {
      const d = pick(inner, DOC_LIST_KEYS);
      if (d !== undefined) return d;
    }
  }
  return undefined;
}

/**
 * Turn any request body into a ParsedCase. Never throws.
 * Accepts a JSON string or an already-parsed value.
 */
export function parseCase(body: unknown): ParsedCase {
  const warnings: string[] = [];
  let value: unknown = body;
  if (typeof body === "string") {
    try {
      value = JSON.parse(body);
    } catch {
      warnings.push("body is not valid JSON");
      return { caseId: "", question: "", documents: [], warnings };
    }
  }
  if (Array.isArray(value)) value = { documents: value };
  if (!isObj(value)) {
    warnings.push("body is not a JSON object");
    return { caseId: "", question: "", documents: [], warnings };
  }

  let root: Obj = value;
  for (const k of ["input", "case", "data", "payload", "request"]) {
    const inner = value[k];
    if (isObj(inner) && (pick(inner, DOC_LIST_KEYS) !== undefined || pick(inner, ["question"]) !== undefined)) {
      root = { ...value, ...inner };
      break;
    }
  }

  const caseId = asText(pick(root, ["case_id", "caseId", "id", "case"])).trim();
  const question = asText(pick(root, ["question", "query", "prompt", "q", "task"])).trim();
  if (!question) warnings.push("no question field");

  const rawDocs = findDocs(root);
  let documents: Doc[] = [];
  if (Array.isArray(rawDocs)) {
    documents = rawDocs.map((d, i) => toDoc(d, i));
  } else if (isObj(rawDocs)) {
    // map form: { "D1": "text" } or { "D1": { text } }
    documents = Object.entries(rawDocs).map(([k, v], i) => toDoc(v, i, k));
  } else {
    warnings.push("no documents list");
  }

  // Distinct IDs: keep the first record for a repeated ID.
  const seen = new Set<string>();
  documents = documents.filter((d) => {
    if (seen.has(d.id)) {
      warnings.push(`duplicate id ${d.id} dropped`);
      return false;
    }
    seen.add(d.id);
    return true;
  });
  documents.forEach((d, i) => (d.index = i));

  return { caseId, question, documents, warnings };
}
