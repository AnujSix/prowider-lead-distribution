import {
  AllocationType,
  LeadStatus,
  NotificationStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "./prisma";
import {
  EligibleProviderSnapshot,
  selectProvidersForLead,
} from "./allocation-engine";
import {
  dispatchNotificationsForLead,
  NotificationDispatchResult,
} from "./notification-service";
import { broadcastDashboardUpdate } from "./realtime";
import { getCurrentQuotaPeriod, isPrismaError } from "./utils";
import { CreateLeadInput } from "./validation";

export interface DistributionOutcome {
  ok: boolean;
  code:
    | "ALLOCATED"
    | "PENDING_ALLOCATION"
    | "DUPLICATE_LEAD"
    | "SERVICE_NOT_FOUND"
    | "LEAD_NOT_FOUND"
    | "ALREADY_ALLOCATED";
  message: string;
  lead?: {
    id: number;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceId: number;
    serviceName: string;
    description: string;
    status: LeadStatus;
    pendingReason: string | null;
    allocatedAt: string | null;
    createdAt: string;
  };
  assignments?: Array<{
    providerId: number;
    providerName: string;
    allocationType: AllocationType;
  }>;
  notifications?: NotificationDispatchResult[];
}

interface LockedProviderRow {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  monthly_quota: number;
  quota_used: number;
  quota_period: string;
}

interface LockedRuleRow {
  id: number;
  service_id: number;
  required_count: number;
  rotation_cursor: number;
}

const MAX_TX_RETRIES = 3;

function isRetryableSerializationError(error: unknown): boolean {
  if (!isPrismaError(error)) return false;
  // P2034 = Prisma write conflict / deadlock detected; 40001 / 40P01 Postgres codes
  return (
    error.code === "P2034" ||
    error.message.includes("40001") ||
    error.message.includes("40P01")
  );
}

/**
 * Core atomic distribution helper executed inside an active Prisma transaction.
 *
 * Deadlock-free deterministic lock ordering:
 *   1. Lock ALL eligible provider rows for the rule in strictly ASCENDING `id` order (`FOR UPDATE`).
 *   2. Lock the service's `allocation_rules` row (`FOR UPDATE`).
 *
 * Because every service locks providers in ascending ID order first and only then
 * locks its own disjoint allocation rule row, circular waits (deadlocks) are
 * mathematically impossible even when Service 1 and Service 3 share Provider 1 & 4.
 */
async function runLockedAllocation(
  tx: Prisma.TransactionClient,
  lead: { id: number; serviceId: number; status: LeadStatus }
): Promise<{
  status: LeadStatus;
  pendingReason: string | null;
  allocatedAt: Date | null;
  assignments: Array<{
    providerId: number;
    providerName: string;
    allocationType: AllocationType;
  }>;
}> {
  const currentPeriod = getCurrentQuotaPeriod();

  // Fetch rule structure (immutable membership IDs) before locking
  const ruleMeta = await tx.allocationRule.findUnique({
    where: { serviceId: lead.serviceId },
    include: {
      mandatoryProviders: { orderBy: { priorityOrder: "asc" } },
      rotationProviders: { orderBy: { poolOrder: "asc" } },
    },
  });

  if (!ruleMeta) {
    const reason = "No allocation rule configured for this service.";
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: LeadStatus.PENDING_ALLOCATION,
        pendingReason: reason,
        allocatedAt: null,
      },
    });
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      allocatedAt: null,
      assignments: [],
    };
  }

  const mandatoryIds = ruleMeta.mandatoryProviders.map((m) => m.providerId);
  const rotationIds = ruleMeta.rotationProviders.map((r) => r.providerId);
  const allCandidateIds = Array.from(
    new Set([...mandatoryIds, ...rotationIds])
  ).sort((a, b) => a - b);

  // Step 1: Lock candidate providers in strictly ascending ID order
  const lockedProviders =
    allCandidateIds.length > 0
      ? await tx.$queryRaw<LockedProviderRow[]>`
          SELECT id, name, email, is_active, monthly_quota, quota_used, quota_period
          FROM providers
          WHERE id = ANY(${allCandidateIds}::int[])
          ORDER BY id ASC
          FOR UPDATE
        `
      : [];

  // Step 2: Lock the service allocation rule row (protects persistent rotationCursor)
  const lockedRules = await tx.$queryRaw<LockedRuleRow[]>`
    SELECT id, service_id, required_count, rotation_cursor
    FROM allocation_rules
    WHERE service_id = ${lead.serviceId}
    FOR UPDATE
  `;

  const lockedRule = lockedRules[0];
  if (!lockedRule) {
    const reason = "Allocation rule disappeared during distribution.";
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: LeadStatus.PENDING_ALLOCATION,
        pendingReason: reason,
        allocatedAt: null,
      },
    });
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      allocatedAt: null,
      assignments: [],
    };
  }

  // Lazy monthly quota period rollover (atomically resets providers entering a new calendar month)
  const providersById = new Map<number, EligibleProviderSnapshot>();
  const emailById = new Map<number, string>();

  for (const row of lockedProviders) {
    let effectiveUsed = row.quota_used;
    if (row.quota_period !== currentPeriod) {
      await tx.provider.update({
        where: { id: row.id },
        data: { quotaUsed: 0, quotaPeriod: currentPeriod },
      });
      effectiveUsed = 0;
    }

    providersById.set(row.id, {
      id: row.id,
      name: row.name,
      isActive: row.is_active,
      monthlyQuota: row.monthly_quota,
      quotaUsed: effectiveUsed,
    });
    emailById.set(row.id, row.email);
  }

  // Pure deterministic allocation decision
  const decision = selectProvidersForLead(
    {
      requiredCount: lockedRule.required_count,
      rotationCursor: lockedRule.rotation_cursor,
      mandatoryProviderIds: mandatoryIds,
      rotationPoolIds: rotationIds,
    },
    providersById
  );

  if (decision.status === "PENDING_ALLOCATION") {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: LeadStatus.PENDING_ALLOCATION,
        pendingReason: decision.reason,
        allocatedAt: null,
      },
    });
    return {
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: decision.reason,
      allocatedAt: null,
      assignments: [],
    };
  }

  const now = new Date();
  const createdAssignments: Array<{
    providerId: number;
    providerName: string;
    allocationType: AllocationType;
  }> = [];

  // Step 3: Persist all 3 assignments, notifications, and atomic quota increments
  for (const chosen of decision.selected) {
    const assignment = await tx.leadAssignment.create({
      data: {
        leadId: lead.id,
        providerId: chosen.providerId,
        allocationType: chosen.allocationType as AllocationType,
        quotaPeriod: currentPeriod,
        assignedAt: now,
      },
    });

    await tx.notification.create({
      data: {
        assignmentId: assignment.id,
        leadId: lead.id,
        providerId: chosen.providerId,
        channel: "EMAIL",
        recipient: emailById.get(chosen.providerId) ?? "unknown@prowider.demo",
        status: NotificationStatus.PENDING,
        attempts: 0,
      },
    });

    // Conditional atomic increment (double-guarded by Postgres CHECK constraint!)
    const updatedRows = await tx.$executeRaw`
      UPDATE providers
      SET quota_used = quota_used + 1,
          updated_at = NOW()
      WHERE id = ${chosen.providerId}
        AND is_active = true
        AND quota_used < monthly_quota
    `;

    if (updatedRows !== 1) {
      throw new Error(
        `Atomic quota update rejected for ${chosen.providerName} (possible quota exhaustion or inactive state).`
      );
    }

    createdAssignments.push({
      providerId: chosen.providerId,
      providerName: chosen.providerName,
      allocationType: chosen.allocationType as AllocationType,
    });
  }

  // Step 4: Persist the advanced round-robin cursor in PostgreSQL (survives restarts!)
  await tx.allocationRule.update({
    where: { id: lockedRule.id },
    data: { rotationCursor: decision.newRotationCursor },
  });

  // Step 5: Mark lead as ALLOCATED atomically
  await tx.lead.update({
    where: { id: lead.id },
    data: {
      status: LeadStatus.ALLOCATED,
      pendingReason: null,
      allocatedAt: now,
    },
  });

  return {
    status: LeadStatus.ALLOCATED,
    pendingReason: null,
    allocatedAt: now,
    assignments: createdAssignments,
  };
}

/**
 * Validates service, saves the Lead atomically (catching DB-level UNIQUE mobile+service
 * violations even under simultaneous load), runs locked allocation, and THEN dispatches
 * notifications outside the transaction so notification errors never lose a lead.
 */
export async function submitAndDistributeLead(
  input: CreateLeadInput,
  options?: { simulateNotificationFailure?: boolean }
): Promise<DistributionOutcome> {
  const service = await prisma.service.findUnique({
    where: { id: input.serviceId },
    select: { id: true, name: true },
  });

  if (!service) {
    return {
      ok: false,
      code: "SERVICE_NOT_FOUND",
      message: "Selected service does not exist.",
    };
  }

  let txResult: {
    lead: {
      id: number;
      customerName: string;
      mobileNumber: string;
      city: string;
      serviceId: number;
      description: string;
      createdAt: Date;
    };
    status: LeadStatus;
    pendingReason: string | null;
    allocatedAt: Date | null;
    assignments: Array<{
      providerId: number;
      providerName: string;
      allocationType: AllocationType;
    }>;
  };

  let attempt = 0;
  while (true) {
    attempt++;
    try {
      txResult = await prisma.$transaction(
        async (tx) => {
          // Insert lead first: UNIQUE (mobile_number, service_id) catches simultaneous duplicates at DB level!
          const createdLead = await tx.lead.create({
            data: {
              customerName: input.customerName,
              mobileNumber: input.mobileNumber,
              city: input.city,
              serviceId: service.id,
              description: input.description,
              status: LeadStatus.PENDING_ALLOCATION,
            },
            select: {
              id: true,
              customerName: true,
              mobileNumber: true,
              city: true,
              serviceId: true,
              description: true,
              createdAt: true,
              status: true,
            },
          });

          const alloc = await runLockedAllocation(tx, {
            id: createdLead.id,
            serviceId: createdLead.serviceId,
            status: createdLead.status,
          });

          return {
            lead: createdLead,
            ...alloc,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 10_000,
          timeout: 15_000,
        }
      );
      break;
    } catch (err) {
      if (isPrismaError(err, "P2002")) {
        return {
          ok: false,
          code: "DUPLICATE_LEAD",
          message: `An enquiry from ${input.mobileNumber} for ${service.name} has already been submitted. You may submit an enquiry for a different service.`,
        };
      }
      if (attempt < MAX_TX_RETRIES && isRetryableSerializationError(err)) {
        await new Promise((r) => setTimeout(r, 40 * attempt));
        continue;
      }
      throw err;
    }
  }

  // Dispatch notifications strictly AFTER transaction commit (resilient to email failures)
  let notifications: NotificationDispatchResult[] = [];
  if (txResult.status === LeadStatus.ALLOCATED) {
    notifications = await dispatchNotificationsForLead(txResult.lead.id, {
      simulateFailure: options?.simulateNotificationFailure,
    });
  }

  broadcastDashboardUpdate({
    reason:
      txResult.status === LeadStatus.ALLOCATED
        ? "lead_allocated"
        : "lead_pending_allocation",
    leadId: txResult.lead.id,
    providerIds: txResult.assignments.map((a) => a.providerId),
  });

  const leadDto = {
    id: txResult.lead.id,
    customerName: txResult.lead.customerName,
    mobileNumber: txResult.lead.mobileNumber,
    city: txResult.lead.city,
    serviceId: txResult.lead.serviceId,
    serviceName: service.name,
    description: txResult.lead.description,
    status: txResult.status,
    pendingReason: txResult.pendingReason,
    allocatedAt: txResult.allocatedAt?.toISOString() ?? null,
    createdAt: txResult.lead.createdAt.toISOString(),
  };

  if (txResult.status === LeadStatus.PENDING_ALLOCATION) {
    return {
      ok: true,
      code: "PENDING_ALLOCATION",
      message: `Enquiry saved (#${leadDto.id}), but marked Pending Allocation: ${txResult.pendingReason}`,
      lead: leadDto,
      assignments: [],
      notifications: [],
    };
  }

  const failedCount = notifications.filter(
    (n) => n.status === NotificationStatus.FAILED
  ).length;

  return {
    ok: true,
    code: "ALLOCATED",
    message:
      failedCount > 0
        ? `Enquiry #${leadDto.id} assigned to 3 providers. ${failedCount} notification(s) failed and can be retried without losing or duplicating the lead.`
        : `Enquiry #${leadDto.id} submitted and automatically distributed to 3 providers.`,
    lead: leadDto,
    assignments: txResult.assignments,
    notifications,
  };
}

/**
 * Idempotently retries allocation for a lead currently in PENDING_ALLOCATION.
 */
export async function retryLeadAllocation(
  leadId: number
): Promise<DistributionOutcome> {
  const existing = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      service: { select: { id: true, name: true } },
      assignments: {
        include: { provider: { select: { id: true, name: true } } },
      },
    },
  });

  if (!existing) {
    return {
      ok: false,
      code: "LEAD_NOT_FOUND",
      message: `Lead #${leadId} not found.`,
    };
  }

  if (existing.status === LeadStatus.ALLOCATED) {
    return {
      ok: false,
      code: "ALREADY_ALLOCATED",
      message: `Lead #${leadId} is already allocated to ${existing.assignments.length} provider(s).`,
      lead: {
        id: existing.id,
        customerName: existing.customerName,
        mobileNumber: existing.mobileNumber,
        city: existing.city,
        serviceId: existing.serviceId,
        serviceName: existing.service.name,
        description: existing.description,
        status: existing.status,
        pendingReason: existing.pendingReason,
        allocatedAt: existing.allocatedAt?.toISOString() ?? null,
        createdAt: existing.createdAt.toISOString(),
      },
      assignments: existing.assignments.map((a) => ({
        providerId: a.providerId,
        providerName: a.provider.name,
        allocationType: a.allocationType,
      })),
    };
  }

  const txResult = await prisma.$transaction(
    async (tx) => {
      // Lock lead row to prevent concurrent double retry allocation
      const lockedLeads = await tx.$queryRaw<
        Array<{ id: number; status: LeadStatus; service_id: number }>
      >`
        SELECT id, status, service_id FROM leads WHERE id = ${leadId} FOR UPDATE
      `;
      const lockedLead = lockedLeads[0];
      if (!lockedLead) {
        return { notFound: true as const };
      }
      if (lockedLead.status === LeadStatus.ALLOCATED) {
        return { alreadyAllocated: true as const };
      }

      const alloc = await runLockedAllocation(tx, {
        id: lockedLead.id,
        serviceId: lockedLead.service_id,
        status: lockedLead.status,
      });

      return { notFound: false as const, alreadyAllocated: false as const, alloc };
    },
    { maxWait: 10_000, timeout: 15_000 }
  );

  if (txResult.notFound) {
    return {
      ok: false,
      code: "LEAD_NOT_FOUND",
      message: `Lead #${leadId} not found.`,
    };
  }

  if (txResult.alreadyAllocated) {
    return {
      ok: false,
      code: "ALREADY_ALLOCATED",
      message: `Lead #${leadId} was already allocated by a concurrent request.`,
    };
  }

  let notifications: NotificationDispatchResult[] = [];
  if (txResult.alloc.status === LeadStatus.ALLOCATED) {
    notifications = await dispatchNotificationsForLead(leadId);
  }

  broadcastDashboardUpdate({
    reason:
      txResult.alloc.status === LeadStatus.ALLOCATED
        ? "lead_retry_allocated"
        : "lead_retry_still_pending",
    leadId,
    providerIds: txResult.alloc.assignments.map((a) => a.providerId),
  });

  const leadDto = {
    id: existing.id,
    customerName: existing.customerName,
    mobileNumber: existing.mobileNumber,
    city: existing.city,
    serviceId: existing.serviceId,
    serviceName: existing.service.name,
    description: existing.description,
    status: txResult.alloc.status,
    pendingReason: txResult.alloc.pendingReason,
    allocatedAt: txResult.alloc.allocatedAt?.toISOString() ?? null,
    createdAt: existing.createdAt.toISOString(),
  };

  if (txResult.alloc.status === LeadStatus.PENDING_ALLOCATION) {
    return {
      ok: false,
      code: "PENDING_ALLOCATION",
      message: `Lead #${leadId} remains pending: ${txResult.alloc.pendingReason}`,
      lead: leadDto,
      assignments: [],
    };
  }

  return {
    ok: true,
    code: "ALLOCATED",
    message: `Lead #${leadId} successfully allocated to 3 providers.`,
    lead: leadDto,
    assignments: txResult.alloc.assignments,
    notifications,
  };
}
