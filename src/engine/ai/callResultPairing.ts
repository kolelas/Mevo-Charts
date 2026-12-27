/**
 * Shared Function-Call / Result Protocol Pairing Validator
 *
 * Used identically on both server (`server/aiChatHandler.ts`) and client
 * (`src/engine/ai/iterativeOrchestrator.ts`) so every continuation request
 * to Gemini enforces strict 1:1 pairing, chronological ordering, no duplicates,
 * and no orphan results.
 */

export type InteractionStepPayload = Record<string, unknown>;

export interface CallResultPairingReport {
  ok: boolean;
  pairedCount: number;
  duplicateCallIds: string[];
  duplicateCallResultIds: string[];
  missingResultCallIds: string[];
  orphanResultCallIds: string[];
  orderingErrors: string[];
  malformedStepReasons: string[];
}

export function validateCallResultPairing(steps: InteractionStepPayload[]): CallResultPairingReport {
  const callIdsInOrder: string[] = [];
  const callCounts = new Map<string, number>();
  const callFirstIndex = new Map<string, number>();
  const resultCounts = new Map<string, number>();
  const resultFirstIndex = new Map<string, number>();
  const orderingErrors: string[] = [];
  const malformedStepReasons: string[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      continue;
    }
    const t = String(step.type || '');
    if (t === 'function_call') {
      const id = typeof step.id === 'string' ? step.id.trim() : '';
      if (!id) {
        malformedStepReasons.push(`function_call at index ${i} is missing a valid id.`);
        continue;
      }
      const prevCount = callCounts.get(id) ?? 0;
      callCounts.set(id, prevCount + 1);
      if (prevCount === 0) {
        callFirstIndex.set(id, i);
        callIdsInOrder.push(id);
      }
    } else if (t === 'function_result') {
      const cid = typeof step.call_id === 'string' ? step.call_id.trim() : '';
      if (!cid) {
        malformedStepReasons.push(`function_result at index ${i} is missing a valid call_id.`);
        continue;
      }
      const prevCount = resultCounts.get(cid) ?? 0;
      resultCounts.set(cid, prevCount + 1);
      if (prevCount === 0) {
        resultFirstIndex.set(cid, i);
      }
    }
  }

  const duplicateCallIds = Array.from(callCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  const duplicateCallResultIds = Array.from(resultCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([cid]) => cid);
  const missingResultCallIds = callIdsInOrder.filter((id) => !resultCounts.has(id));
  const orphanResultCallIds = Array.from(resultCounts.keys()).filter((cid) => !callCounts.has(cid));

  for (const id of callIdsInOrder) {
    const cIdx = callFirstIndex.get(id);
    const rIdx = resultFirstIndex.get(id);
    if (cIdx !== undefined && rIdx !== undefined && rIdx < cIdx) {
      orderingErrors.push(`function_result for call_id "${id}" appears before its matching function_call.`);
    }
  }

  const pairedCount = callIdsInOrder.filter((id) => {
    const cIdx = callFirstIndex.get(id);
    const rIdx = resultFirstIndex.get(id);
    return (
      callCounts.get(id) === 1 &&
      resultCounts.get(id) === 1 &&
      cIdx !== undefined &&
      rIdx !== undefined &&
      rIdx > cIdx
    );
  }).length;

  return {
    ok:
      duplicateCallIds.length === 0 &&
      duplicateCallResultIds.length === 0 &&
      missingResultCallIds.length === 0 &&
      orphanResultCallIds.length === 0 &&
      orderingErrors.length === 0 &&
      malformedStepReasons.length === 0,
    pairedCount,
    duplicateCallIds,
    duplicateCallResultIds,
    missingResultCallIds,
    orphanResultCallIds,
    orderingErrors,
    malformedStepReasons,
  };
}

export function formatPairingErrorSummary(report: CallResultPairingReport): string {
  const parts: string[] = [];
  if (report.duplicateCallIds.length > 0) {
    parts.push(`duplicate function_call id(s): ${report.duplicateCallIds.join(', ')}`);
  }
  if (report.duplicateCallResultIds.length > 0) {
    parts.push(`duplicate function_result call_id(s): ${report.duplicateCallResultIds.join(', ')}`);
  }
  if (report.missingResultCallIds.length > 0) {
    parts.push(`missing function_result for call_id(s): ${report.missingResultCallIds.join(', ')}`);
  }
  if (report.orphanResultCallIds.length > 0) {
    parts.push(`orphan function_result call_id(s): ${report.orphanResultCallIds.join(', ')}`);
  }
  if (report.orderingErrors.length > 0) {
    parts.push(report.orderingErrors.join('; '));
  }
  if (report.malformedStepReasons.length > 0) {
    parts.push(report.malformedStepReasons.join('; '));
  }
  return parts.length > 0 ? parts.join(' | ') : 'unknown pairing violation';
}
