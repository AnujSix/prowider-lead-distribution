import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EligibleProviderSnapshot,
  selectProvidersForLead,
} from "../src/lib/allocation-engine";

function makeProviders(): Map<number, EligibleProviderSnapshot> {
  const map = new Map<number, EligibleProviderSnapshot>();
  for (let i = 1; i <= 8; i++) {
    map.set(i, {
      id: i,
      name: `Provider ${i}`,
      isActive: true,
      monthlyQuota: 10,
      quotaUsed: 0,
    });
  }
  return map;
}

describe("Allocation Engine — Business Rules & Round-Robin Fairness", () => {
  it("Service 1: assigns mandatory P1 + fair round-robin among P2, P3, P4 across 6 leads", () => {
    const providers = makeProviders();
    let cursor = -1;
    const hitCounts = new Map<number, number>();
    const perLeadHistory: number[][] = [];

    for (let lead = 1; lead <= 6; lead++) {
      const decision = selectProvidersForLead(
        {
          requiredCount: 3,
          rotationCursor: cursor,
          mandatoryProviderIds: [1],
          rotationPoolIds: [2, 3, 4],
        },
        providers
      );

      assert.equal(decision.status, "ALLOCATED");
      assert.equal(decision.selected.length, 3);

      // Unique check
      const ids = decision.selected.map((s) => s.providerId);
      assert.equal(new Set(ids).size, 3);
      assert.equal(ids[0], 1);
      assert.equal(decision.selected[0].allocationType, "MANDATORY");

      for (const id of ids) {
        hitCounts.set(id, (hitCounts.get(id) ?? 0) + 1);
        providers.get(id)!.quotaUsed += 1;
      }
      perLeadHistory.push(ids);
      cursor = decision.newRotationCursor;
    }

    assert.deepEqual(perLeadHistory, [
      [1, 2, 3],
      [1, 4, 2],
      [1, 3, 4],
      [1, 2, 3],
      [1, 4, 2],
      [1, 3, 4],
    ]);
    assert.equal(hitCounts.get(1), 6);
    assert.equal(hitCounts.get(2), 4);
    assert.equal(hitCounts.get(3), 4);
    assert.equal(hitCounts.get(4), 4);
  });

  it("Service 2: assigns mandatory P5 + fair round-robin among P6, P7, P8", () => {
    const providers = makeProviders();
    let cursor = -1;
    const hitCounts = new Map<number, number>();

    for (let lead = 1; lead <= 3; lead++) {
      const decision = selectProvidersForLead(
        {
          requiredCount: 3,
          rotationCursor: cursor,
          mandatoryProviderIds: [5],
          rotationPoolIds: [6, 7, 8],
        },
        providers
      );

      assert.equal(decision.status, "ALLOCATED");
      assert.equal(decision.selected[0].providerId, 5);
      for (const s of decision.selected) {
        hitCounts.set(s.providerId, (hitCounts.get(s.providerId) ?? 0) + 1);
        providers.get(s.providerId)!.quotaUsed += 1;
      }
      cursor = decision.newRotationCursor;
    }

    assert.equal(hitCounts.get(5), 3);
    assert.equal(hitCounts.get(6), 2);
    assert.equal(hitCounts.get(7), 2);
    assert.equal(hitCounts.get(8), 2);
  });

  it("Service 3: assigns mandatory P1 & P4 + fair single rotation across P2, P3, P5, P6, P7, P8", () => {
    const providers = makeProviders();
    // Increase quota just to verify full 12-lead rotation fairness
    for (const p of providers.values()) p.monthlyQuota = 20;

    let cursor = -1;
    const poolPicks: number[] = [];

    for (let lead = 1; lead <= 12; lead++) {
      const decision = selectProvidersForLead(
        {
          requiredCount: 3,
          rotationCursor: cursor,
          mandatoryProviderIds: [1, 4],
          rotationPoolIds: [2, 3, 5, 6, 7, 8],
        },
        providers
      );

      assert.equal(decision.status, "ALLOCATED");
      assert.equal(decision.selected[0].providerId, 1);
      assert.equal(decision.selected[1].providerId, 4);
      assert.equal(decision.selected[2].allocationType, "ROTATION");
      poolPicks.push(decision.selected[2].providerId);
      cursor = decision.newRotationCursor;
    }

    assert.deepEqual(poolPicks, [2, 3, 5, 6, 7, 8, 2, 3, 5, 6, 7, 8]);
  });

  it("marks PENDING_ALLOCATION when a mandatory provider is inactive", () => {
    const providers = makeProviders();
    providers.get(1)!.isActive = false;

    const decision = selectProvidersForLead(
      {
        requiredCount: 3,
        rotationCursor: 1,
        mandatoryProviderIds: [1],
        rotationPoolIds: [2, 3, 4],
      },
      providers
    );

    assert.equal(decision.status, "PENDING_ALLOCATION");
    assert.match(decision.reason, /Provider 1 is inactive/i);
    assert.equal(decision.newRotationCursor, 1); // cursor unchanged!
  });

  it("marks PENDING_ALLOCATION when a mandatory provider exhausts monthly quota", () => {
    const providers = makeProviders();
    providers.get(4)!.quotaUsed = 10;

    const decision = selectProvidersForLead(
      {
        requiredCount: 3,
        rotationCursor: 2,
        mandatoryProviderIds: [1, 4],
        rotationPoolIds: [2, 3, 5, 6, 7, 8],
      },
      providers
    );

    assert.equal(decision.status, "PENDING_ALLOCATION");
    assert.match(decision.reason, /Provider 4 has exhausted monthly quota/i);
    assert.equal(decision.newRotationCursor, 2);
  });

  it("skips inactive or exhausted rotation providers cleanly", () => {
    const providers = makeProviders();
    providers.get(2)!.isActive = false;
    providers.get(3)!.quotaUsed = 10;

    const decision = selectProvidersForLead(
      {
        requiredCount: 3,
        rotationCursor: -1,
        mandatoryProviderIds: [1, 4],
        rotationPoolIds: [2, 3, 5, 6, 7, 8],
      },
      providers
    );

    assert.equal(decision.status, "ALLOCATED");
    assert.deepEqual(
      decision.selected.map((s) => s.providerId),
      [1, 4, 5]
    );
    assert.equal(decision.newRotationCursor, 2); // index of Provider 5
  });

  it("never performs partial allocation when fewer than 3 unique providers are eligible", () => {
    const providers = makeProviders();
    providers.get(2)!.isActive = false;
    providers.get(3)!.quotaUsed = 10;

    const decision = selectProvidersForLead(
      {
        requiredCount: 3,
        rotationCursor: 0,
        mandatoryProviderIds: [1],
        rotationPoolIds: [2, 3, 4],
      },
      providers
    );

    assert.equal(decision.status, "PENDING_ALLOCATION");
    assert.match(decision.reason, /Insufficient eligible rotation providers/i);
    assert.equal(decision.newRotationCursor, 0);
  });

  it("strictly respects monthly quota cap of 10 across burst submissions", () => {
    const providers = makeProviders();
    let cursor = -1;
    let allocated = 0;
    let pending = 0;

    for (let i = 0; i < 15; i++) {
      const decision = selectProvidersForLead(
        {
          requiredCount: 3,
          rotationCursor: cursor,
          mandatoryProviderIds: [1],
          rotationPoolIds: [2, 3, 4],
        },
        providers
      );
      if (decision.status === "ALLOCATED") {
        allocated++;
        for (const s of decision.selected) {
          providers.get(s.providerId)!.quotaUsed += 1;
        }
        cursor = decision.newRotationCursor;
      } else {
        pending++;
      }
    }

    assert.equal(allocated, 10);
    assert.equal(pending, 5);
    for (const p of providers.values()) {
      assert.ok(p.quotaUsed <= p.monthlyQuota, `${p.name} exceeded quota!`);
    }
  });
});
