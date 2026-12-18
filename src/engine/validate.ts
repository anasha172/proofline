import { DECISIONS, type Decision } from "../types";
import { MAX_EVIDENCE } from "./evidence";

/**
 * Final guard. Whatever happened upstream, the response has a known decision and
 * one to five distinct evidence IDs that exist in the packet.
 *
 * Repairs, in order: unknown decision -> insufficient_info; drop IDs not in the packet;
 * drop repeats; cut to five; if nothing is left, use the fallback policy ID, else the
 * first document ID. A packet with no documents has no valid ID to give: "D1" is
 * returned as the conventional first ID.
 */
export function validateResponse(
  candidate: { decision?: unknown; evidence?: unknown } | null | undefined,
  packetIds: string[],
  fallbackId?: string | null,
): { decision: Decision; evidence: string[] } {
  const known = new Set(packetIds);
  const decision: Decision = DECISIONS.includes(candidate?.decision as Decision)
    ? (candidate!.decision as Decision)
    : "insufficient_info";

  const raw = Array.isArray(candidate?.evidence) ? (candidate!.evidence as unknown[]) : [];
  const evidence: string[] = [];
  for (const e of raw) {
    const id = typeof e === "string" || typeof e === "number" ? String(e) : "";
    if (known.has(id) && !evidence.includes(id)) evidence.push(id);
    if (evidence.length === MAX_EVIDENCE) break;
  }

  if (evidence.length === 0) {
    const fb = fallbackId && known.has(fallbackId) ? fallbackId : packetIds[0] ?? "D1";
    // An answer with no valid proof left is not proven.
    return { decision: "insufficient_info", evidence: [fb] };
  }
  return { decision, evidence };
}
