import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, NotificationStatus } from "@prisma/client";
import { isRequestAdminAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getCurrentQuotaPeriod } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  try {
    const currentPeriod = getCurrentQuotaPeriod();

    const [
      services,
      providers,
      assignmentCounts,
      rules,
      pendingLeads,
      failedNotifications,
      recentPayments,
      recentEvents,
    ] = await Promise.all([
      prisma.service.findMany({ orderBy: { id: "asc" } }),
      prisma.provider.findMany({
        orderBy: { id: "asc" },
        include: {
          services: {
            include: { service: { select: { name: true, slug: true } } },
            orderBy: { serviceId: "asc" },
          },
        },
      }),
      prisma.leadAssignment.groupBy({
        by: ["providerId"],
        _count: { id: true },
      }),
      prisma.allocationRule.findMany({
        orderBy: { serviceId: "asc" },
        include: {
          service: { select: { id: true, name: true, slug: true } },
          mandatoryProviders: {
            orderBy: { priorityOrder: "asc" },
            include: { provider: { select: { id: true, name: true } } },
          },
          rotationProviders: {
            orderBy: { poolOrder: "asc" },
            include: { provider: { select: { id: true, name: true } } },
          },
        },
      }),
      prisma.lead.findMany({
        where: { status: LeadStatus.PENDING_ALLOCATION },
        include: { service: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.notification.findMany({
        where: {
          status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] },
        },
        include: {
          provider: { select: { id: true, name: true, email: true } },
          lead: {
            select: {
              id: true,
              customerName: true,
              mobileNumber: true,
              service: { select: { name: true } },
            },
          },
        },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
      prisma.payment.findMany({
        orderBy: { createdAt: "desc" },
        take: 25,
        include: { provider: { select: { id: true, name: true } } },
      }),
      prisma.paymentEvent.findMany({
        orderBy: { receivedAt: "desc" },
        take: 40,
      }),
    ]);

    const totalByProvider = new Map<number, number>();
    for (const row of assignmentCounts) {
      totalByProvider.set(row.providerId, row._count.id);
    }

    return NextResponse.json({
      quotaPeriod: currentPeriod,
      services: services.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
      })),
      providers: providers.map((p) => {
        const used = p.quotaPeriod === currentPeriod ? p.quotaUsed : 0;
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          email: p.email,
          isActive: p.isActive,
          subscriptionStatus: p.subscriptionStatus,
          monthlyQuota: p.monthlyQuota,
          quotaUsed: used,
          remainingQuota: Math.max(0, p.monthlyQuota - used),
          totalLeadsReceived: totalByProvider.get(p.id) ?? 0,
          servicesOffered: p.services.map((s) => s.service.name),
          lastQuotaResetAt: p.lastQuotaResetAt?.toISOString() ?? null,
        };
      }),
      allocationRules: rules.map((r) => ({
        serviceId: r.serviceId,
        serviceName: r.service.name,
        serviceSlug: r.service.slug,
        requiredCount: r.requiredCount,
        rotationCursor: r.rotationCursor,
        mandatoryProviders: r.mandatoryProviders.map((m) => m.provider.name),
        rotationPool: r.rotationProviders.map((p) => p.provider.name),
        nextRotationProvider:
          r.rotationProviders.length > 0
            ? r.rotationProviders[
                (r.rotationCursor + 1) % r.rotationProviders.length
              ].provider.name
            : null,
      })),
      pendingAllocations: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobileNumber: l.mobileNumber,
        city: l.city,
        serviceName: l.service.name,
        pendingReason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
      })),
      failedNotifications: failedNotifications.map((n) => ({
        id: n.id,
        leadId: n.leadId,
        providerName: n.provider.name,
        recipient: n.recipient,
        customerName: n.lead.customerName,
        serviceName: n.lead.service.name,
        status: n.status,
        attempts: n.attempts,
        lastError: n.lastError,
        lastAttemptAt: n.lastAttemptAt?.toISOString() ?? null,
      })),
      recentPayments: recentPayments.map((pay) => ({
        id: pay.id,
        orderId: pay.orderId,
        providerId: pay.providerId,
        providerName: pay.provider.name,
        amountCents: pay.amountCents,
        currency: pay.currency,
        status: pay.status,
        failureReason: pay.failureReason,
        paidAt: pay.paidAt?.toISOString() ?? null,
        createdAt: pay.createdAt.toISOString(),
      })),
      recentEvents: recentEvents.map((e) => ({
        id: e.id,
        eventId: e.eventId,
        duplicateOfEventId: e.duplicateOfEventId,
        orderId: e.orderId,
        providerId: e.providerId,
        eventType: e.eventType,
        outcome: e.outcome,
        signatureValid: e.signatureValid,
        errorMessage: e.errorMessage,
        receivedAt: e.receivedAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error("GET /api/test/overview error:", err);
    return NextResponse.json(
      { error: "Failed to load test tools overview." },
      { status: 500 }
    );
  }
}
