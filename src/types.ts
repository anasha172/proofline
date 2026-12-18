export type Decision = "eligible" | "ineligible" | "insufficient_info";
export const DECISIONS: readonly Decision[] = ["eligible", "ineligible", "insufficient_info"];

/** One record from the request, after tolerant parsing. */
export interface Doc {
  id: string;
  text: string;
  /** Extra string fields (title, date, source, type...) kept as authority hints. */
  hints: Record<string, string>;
  /** Position in the packet, 0-based. */
  index: number;
}

export interface ParsedCase {
  caseId: string;
  question: string;
  documents: Doc[];
  warnings: string[];
}

export type RecordKind = "policy" | "student_fact" | "correction" | "message" | "other";
export type Op = ">=" | "<=" | "==";

/** Canonical requirement fields. Free strings are allowed so the model can name others. */
export type Field = "cgpa" | "active_backlogs" | (string & {});

export interface Rule {
  field: Field;
  op: Op;
  value: number;
}

export interface Fact {
  field: Field;
  value: number;
}

/** Structured view of one record. Produced by the model or the rule extractor. */
export interface ExtractedRecord {
  id: string;
  index: number;
  kind: RecordKind;
  /** Lower-case drive or company name; null when the record names none. */
  drive: string | null;
  status: "draft" | "final" | "unspecified";
  authority: "official" | "unofficial";
  /** Lower-case student name the record is about; null when it names nobody. */
  subject: string | null;
  rules: Rule[];
  facts: Fact[];
  /** IDs of records this one explicitly replaces or corrects. */
  refs: string[];
  /** Epoch ms of the record's date, when one is given. */
  date: number | null;
}

export interface Extraction {
  /** Lower-case student name from the question. */
  student: string | null;
  /** Lower-case drive name from the question. */
  drive: string | null;
  records: ExtractedRecord[];
  /** "rules+model": rules for every record, model output for the ones the rules could not parse. */
  source: "model" | "rules" | "rules+model";
  /** provider/model that produced a model extraction. */
  model?: string;
  /** Records whose extraction came from the model. */
  modelIds?: string[];
  notes: string[];
}

/** A rule as it applies after supersession, with the record that states it. */
export interface EffectiveRule {
  rule: Rule;
  policyId: string;
}

export interface EffectiveFact {
  value: number;
  id: string;
}

export interface Resolution {
  /** Field -> effective rule. Missing when no effective policy states it. */
  rules: EffectiveRule[];
  /** Fields where effective policies disagree: the competing policy IDs. */
  ruleConflicts: { field: Field; ids: string[] }[];
  /** Field -> effective student fact. */
  facts: Map<Field, EffectiveFact>;
  /** Fields where equal-authority official records disagree: the competing IDs. */
  factConflicts: Map<Field, string[]>;
  /** Records set aside, with the reason. */
  setAside: { id: string; reason: string }[];
  /** Best policy record to cite when nothing effective exists. */
  fallbackPolicyId: string | null;
}

export type CheckStatus = "met" | "failed" | "missing" | "conflict";

export interface RuleCheck {
  field: Field;
  status: CheckStatus;
  policyIds: string[];
  factIds: string[];
  detail: string;
}

export interface Verdict {
  decision: Decision;
  evidence: string[];
  checks: RuleCheck[];
  rationale: string[];
}

export interface ApiResponse {
  decision: Decision;
  evidence: string[];
  rationale?: string[];
  trace?: unknown;
}
