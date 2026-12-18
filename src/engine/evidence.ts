import type { Decision, Resolution, RuleCheck } from "../types";

/*
 * Smallest set of records that proves the decision.
 *   ineligible        -> the policy stating the failed rule + the record proving the failure
 *   eligible          -> the policy record(s) + one record per requirement
 *   insufficient_info -> with a conflict: the policy + the conflicting records
 *                        with a missing fact only: the policy + the records that prove the rest
 *                        (assumption: the brief does not define this set; see PRD "Decision rules")
 * A record that states several rules is cited once.
 */

export const MAX_EVIDENCE = 5;

export function selectEvidence(
  decision: Decision,
  checks: RuleCheck[],
  res: Resolution,
  order: Map<string, number>,
): string[] {
  let picked: string[] = [];

  if (decision === "ineligible") {
    const failed = checks.find((c) => c.status === "failed");
    if (failed) picked = [...failed.policyIds, ...failed.factIds];
  } else if (decision === "eligible") {
    picked = [...checks.flatMap((c) => c.policyIds), ...checks.flatMap((c) => c.factIds)];
  } else {
    const conflicts = checks.filter((c) => c.status === "conflict");
    if (conflicts.length) {
      picked = [...conflicts.flatMap((c) => c.policyIds), ...conflicts.flatMap((c) => c.factIds)];
    } else {
      picked = [
        ...checks.flatMap((c) => c.policyIds),
        ...checks.filter((c) => c.status === "met").flatMap((c) => c.factIds),
      ];
    }
  }

  if (picked.length === 0 && res.fallbackPolicyId) picked = [res.fallbackPolicyId];

  // Distinct, at most five (priority order), then in packet order for readability.
  const distinct = [...new Set(picked)].slice(0, MAX_EVIDENCE);
  return distinct.sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
}
