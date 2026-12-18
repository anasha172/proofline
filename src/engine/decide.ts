import type { Decision, Extraction, Resolution, Rule, RuleCheck, Verdict } from "../types";
import { selectEvidence } from "./evidence";

/*
 * Decision rules (PRD "Decision rules"):
 *   ineligible        any single requirement proven failed, even if other facts are missing
 *   eligible          every requirement proven met by effective records
 *   insufficient_info a needed fact is missing, or equal-authority records conflict,
 *                     and no disqualifier is proven
 */

function passes(rule: Rule, value: number): boolean {
  if (rule.op === ">=") return value >= rule.value;
  if (rule.op === "<=") return value <= rule.value;
  return value === rule.value;
}

const label = (field: string) => (field === "cgpa" ? "CGPA" : field === "active_backlogs" ? "active backlogs" : field);

export function checkRules(res: Resolution): RuleCheck[] {
  const checks: RuleCheck[] = [];
  for (const { rule, policyId } of res.rules) {
    const conflict = res.factConflicts.get(rule.field);
    const fact = res.facts.get(rule.field);
    const need = `${label(rule.field)} ${rule.op} ${rule.value} (${policyId})`;
    if (conflict) {
      checks.push({ field: rule.field, status: "conflict", policyIds: [policyId], factIds: conflict, detail: `${need}: official records ${conflict.join(", ")} disagree` });
    } else if (!fact) {
      checks.push({ field: rule.field, status: "missing", policyIds: [policyId], factIds: [], detail: `${need}: no effective record states it` });
    } else {
      const ok = passes(rule, fact.value);
      checks.push({
        field: rule.field,
        status: ok ? "met" : "failed",
        policyIds: [policyId],
        factIds: [fact.id],
        detail: `${need}: ${fact.id} says ${fact.value}, ${ok ? "met" : "failed"}`,
      });
    }
  }
  for (const c of res.ruleConflicts) {
    checks.push({ field: c.field, status: "conflict", policyIds: c.ids, factIds: [], detail: `${label(c.field)}: policies ${c.ids.join(", ")} of equal authority disagree` });
  }
  return checks;
}

export function decide(ex: Extraction, res: Resolution): Verdict {
  const checks = checkRules(res);
  const rationale: string[] = [];

  let decision: Decision;
  if (checks.length === 0) {
    decision = "insufficient_info";
    rationale.push("No effective policy for this drive was found.");
  } else if (checks.some((c) => c.status === "failed")) {
    decision = "ineligible";
  } else if (checks.every((c) => c.status === "met")) {
    decision = "eligible";
  } else {
    decision = "insufficient_info";
  }

  for (const c of checks) rationale.push(c.detail);
  for (const s of res.setAside) rationale.push(`${s.id} set aside: ${s.reason}`);
  rationale.push(
    ex.source === "rules"
      ? "Facts extracted by the rule-based extractor; decision made by code."
      : `Facts extracted by the rules, with the model reading ${ex.modelIds?.join(", ") || "some records"}; decision made by code.`,
  );

  const order = new Map(ex.records.map((r) => [r.id, r.index]));
  const evidence = selectEvidence(decision, checks, res, order);
  return { decision, evidence, checks, rationale };
}
