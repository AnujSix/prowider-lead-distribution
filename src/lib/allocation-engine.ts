/**
 * Pure, deterministic lead allocation engine.
 *
 * Keeping the selection algorithm side-effect free allows rigorous unit
 * testing of mandatory rules, round-robin fairness, quota boundaries,
 * inactive provider skipping, and zero partial allocation guarantees.
 */

export interface EligibleProviderSnapshot {
  id: number;
  name: string;
  isActive: boolean;
  monthlyQuota: number;
  quotaUsed: number;
}

export interface AllocationRuleSnapshot {
  requiredCount: number;
  rotationCursor: number; // Index of last selected provider in rotationPoolIds (-1 initially)
  mandatoryProviderIds: number[]; // Ordered by priorityOrder
  rotationPoolIds: number[]; // Ordered by poolOrder
}

export interface SelectedAssignment {
  providerId: number;
  providerName: string;
  allocationType: "MANDATORY" | "ROTATION";
}

export type AllocationDecision =
  | {
      status: "ALLOCATED";
      selected: SelectedAssignment[];
      newRotationCursor: number;
    }
  | {
      status: "PENDING_ALLOCATION";
      reason: string;
      newRotationCursor: number;
    };

export function selectProvidersForLead(
  rule: AllocationRuleSnapshot,
  providersById: Map<number, EligibleProviderSnapshot>
): AllocationDecision {
  const selected: SelectedAssignment[] = [];
  const selectedIds = new Set<number>();

  // 1. Validate ALL mandatory providers first (never silently violate rules).
  const mandatoryIssues: string[] = [];

  for (const mandatoryId of rule.mandatoryProviderIds) {
    const provider = providersById.get(mandatoryId);
    if (!provider) {
      mandatoryIssues.push(`Mandatory provider (ID ${mandatoryId}) not found`);
      continue;
    }
    if (!provider.isActive) {
      mandatoryIssues.push(`Mandatory provider ${provider.name} is inactive`);
      continue;
    }
    if (provider.quotaUsed >= provider.monthlyQuota) {
      mandatoryIssues.push(
        `Mandatory provider ${provider.name} has exhausted monthly quota (${provider.quotaUsed}/${provider.monthlyQuota})`
      );
      continue;
    }
    if (selectedIds.has(provider.id)) {
      continue;
    }
    selected.push({
      providerId: provider.id,
      providerName: provider.name,
      allocationType: "MANDATORY",
    });
    selectedIds.add(provider.id);
  }

  if (mandatoryIssues.length > 0) {
    return {
      status: "PENDING_ALLOCATION",
      reason: mandatoryIssues.join("; ") + ".",
      newRotationCursor: rule.rotationCursor,
    };
  }

  // 2. Determine how many rotation providers are needed to reach requiredCount (3).
  const remainingNeeded = rule.requiredCount - selected.length;
  if (remainingNeeded < 0) {
    return {
      status: "PENDING_ALLOCATION",
      reason: `Allocation rule configuration error: mandatory providers (${selected.length}) exceed required count (${rule.requiredCount}).`,
      newRotationCursor: rule.rotationCursor,
    };
  }

  if (remainingNeeded === 0) {
    return {
      status: "ALLOCATED",
      selected,
      newRotationCursor: rule.rotationCursor,
    };
  }

  const pool = rule.rotationPoolIds;
  if (pool.length === 0) {
    return {
      status: "PENDING_ALLOCATION",
      reason: `No rotation pool configured to fill remaining ${remainingNeeded} slot(s).`,
      newRotationCursor: rule.rotationCursor,
    };
  }

  // 3. Fair persistent round-robin scan starting strictly after rotationCursor.
  const startIndex =
    rule.rotationCursor >= 0 && rule.rotationCursor < pool.length
      ? (rule.rotationCursor + 1) % pool.length
      : 0;

  let newCursor = rule.rotationCursor;
  const skippedReasons: string[] = [];

  for (let offset = 0; offset < pool.length; offset++) {
    if (selected.length >= rule.requiredCount) break;

    const poolIndex = (startIndex + offset) % pool.length;
    const candidateId = pool[poolIndex];
    if (selectedIds.has(candidateId)) continue;

    const provider = providersById.get(candidateId);
    if (!provider) {
      skippedReasons.push(`ID ${candidateId} missing`);
      continue;
    }
    if (!provider.isActive) {
      skippedReasons.push(`${provider.name} inactive`);
      continue;
    }
    if (provider.quotaUsed >= provider.monthlyQuota) {
      skippedReasons.push(
        `${provider.name} quota full (${provider.quotaUsed}/${provider.monthlyQuota})`
      );
      continue;
    }

    selected.push({
      providerId: provider.id,
      providerName: provider.name,
      allocationType: "ROTATION",
    });
    selectedIds.add(provider.id);
    newCursor = poolIndex;
  }

  // 4. Enforce strict all-or-nothing allocation (never leave partial assignments).
  if (selected.length !== rule.requiredCount) {
    const foundRotation = selected.length - rule.mandatoryProviderIds.length;
    const details =
      skippedReasons.length > 0 ? ` (${skippedReasons.join(", ")})` : "";
    return {
      status: "PENDING_ALLOCATION",
      reason: `Insufficient eligible rotation providers: needed ${remainingNeeded}, found ${foundRotation}${details}.`,
      newRotationCursor: rule.rotationCursor,
    };
  }

  return {
    status: "ALLOCATED",
    selected,
    newRotationCursor: newCursor,
  };
}
