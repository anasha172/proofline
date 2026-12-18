import type { EffectiveFact, EffectiveRule, ExtractedRecord, Extraction, Field, Resolution } from "../types";

/*
 * Authority order (PRD "Decision logic"):
 *   final policy        beats its draft
 *   official correction beats the record it corrects; chains resolve to the latest
 *   official record     beats any message, email or hearsay
 *   equal-authority official records that disagree -> conflict (insufficient_info)
 *   a policy for another drive is ignored
 */

const POLICY_RANK = { final: 2, unspecified: 1, draft: 0 } as const;

export function resolve(ex: Extraction): Resolution {
  const setAside: Resolution["setAside"] = [];
  const aside = (id: string, reason: string) => {
    if (!setAside.some((s) => s.id === id)) setAside.push({ id, reason });
  };
  const byIndex = (a: ExtractedRecord, b: ExtractedRecord) => a.index - b.index;
  const records = [...ex.records].sort(byIndex);
  const byId = new Map(records.map((r) => [r.id, r]));

  /* 1. Explicit replacement: an official final policy or correction that names an ID. */
  const supersededBy = new Map<string, string>();
  for (const r of records) {
    if (r.authority !== "official" || r.refs.length === 0) continue;
    for (const ref of r.refs) {
      const target = byId.get(ref);
      if (!target || target.id === r.id) continue;
      const policyOnPolicy = r.kind === "policy" && r.status !== "draft" && target.kind === "policy";
      const correctionOnFact =
        r.kind === "correction" && (target.kind === "student_fact" || target.kind === "correction" || target.kind === "message");
      if (policyOnPolicy || correctionOnFact) supersededBy.set(ref, r.id);
    }
  }

  /* 2. Policies for the drive in the question. */
  const policies: ExtractedRecord[] = [];
  const allPolicies = records.filter((r) => r.kind === "policy" || (r.kind === "message" && r.rules.length > 0));
  for (const p of allPolicies) {
    if (p.authority !== "official") aside(p.id, "unofficial message about policy; never overrides an official policy");
    else if (ex.drive && p.drive && p.drive !== ex.drive) aside(p.id, `policy for a different drive (${p.drive})`);
    else if (supersededBy.has(p.id)) aside(p.id, `replaced by ${supersededBy.get(p.id)}`);
    else policies.push(p);
  }
  const nonDraft = policies.filter((p) => p.status !== "draft");
  for (const p of policies) if (p.status === "draft") aside(p.id, nonDraft.length ? "draft policy; a non-draft policy exists" : "draft policy; not in force");
  const effectivePolicies = nonDraft;

  const fieldsInOrder: Field[] = [];
  for (const p of effectivePolicies) for (const r of p.rules) if (!fieldsInOrder.includes(r.field)) fieldsInOrder.push(r.field);

  const rules: EffectiveRule[] = [];
  const ruleConflicts: Resolution["ruleConflicts"] = [];
  for (const field of fieldsInOrder) {
    const cands = effectivePolicies.filter((p) => p.rules.some((r) => r.field === field));
    const top = Math.max(...cands.map((p) => POLICY_RANK[p.status]));
    const best = cands.filter((p) => POLICY_RANK[p.status] === top);
    const ruleOf = (p: ExtractedRecord) => p.rules.find((r) => r.field === field)!;
    const distinct = new Set(best.map((p) => `${ruleOf(p).op}${ruleOf(p).value}`));
    if (distinct.size > 1) ruleConflicts.push({ field, ids: best.map((p) => p.id) });
    else rules.push({ rule: ruleOf(best[0]), policyId: best[0].id });
  }
  const usedPolicy = new Set([...rules.map((r) => r.policyId), ...ruleConflicts.flatMap((c) => c.ids)]);
  for (const p of effectivePolicies) if (!usedPolicy.has(p.id)) aside(p.id, "outranked by a final policy for every rule it states");

  const fallbackPolicyId =
    rules[0]?.policyId ??
    ruleConflicts[0]?.ids[0] ??
    policies[0]?.id ??
    allPolicies.find((p) => p.authority === "official")?.id ??
    allPolicies[0]?.id ??
    null;

  /* 3. Student facts. */
  const facts = new Map<Field, EffectiveFact>();
  const factConflicts = new Map<Field, string[]>();
  const factRecords: ExtractedRecord[] = [];
  for (const r of records) {
    if (r.facts.length === 0 || r.kind === "policy") continue;
    if (ex.student && r.subject && r.subject !== ex.student) aside(r.id, `about another student (${r.subject})`);
    else if (r.authority !== "official" || r.kind === "message") aside(r.id, "unofficial message; never overrides an official record");
    else if (supersededBy.has(r.id)) aside(r.id, `corrected by ${supersededBy.get(r.id)}`);
    else factRecords.push(r);
  }

  const factFields: Field[] = [];
  for (const r of factRecords) for (const f of r.facts) if (!factFields.includes(f.field)) factFields.push(f.field);

  for (const field of factFields) {
    const cands = factRecords.filter((r) => r.facts.some((f) => f.field === field));
    const valueOf = (r: ExtractedRecord) => r.facts.find((f) => f.field === field)!.value;
    const corrections = cands.filter((r) => r.kind === "correction");
    if (corrections.length) {
      // Latest correction wins: by date when every correction has one, else by position.
      const allDated = corrections.every((c) => c.date !== null);
      const latest = [...corrections].sort((a, b) => (allDated ? a.date! - b.date! : 0) || a.index - b.index).at(-1)!;
      facts.set(field, { value: valueOf(latest), id: latest.id });
      for (const c of cands) if (c.id !== latest.id) aside(c.id, `${field} corrected by ${latest.id}`);
      continue;
    }
    const values = new Set(cands.map(valueOf));
    if (values.size > 1) factConflicts.set(field, cands.map((c) => c.id));
    else facts.set(field, { value: valueOf(cands[0]), id: cands[0].id });
  }

  return { rules, ruleConflicts, facts, factConflicts, setAside, fallbackPolicyId };
}
