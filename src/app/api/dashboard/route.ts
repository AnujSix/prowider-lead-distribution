import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, NotificationStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentQuotaPeriod } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get("search") ?? "").trim();
    const serviceIdParam = searchParams.get("serviceId");
    const serviceId =
      serviceIdParam && serviceIdParam !== "all" ? Number(serviceIdParam) : null;
    const validServiceId =
      serviceId && Number.isInteger(serviceId) && serviceId > 0
        ? serviceId
        : null;
    const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
    const pageSize = Math.min(
      25,
      Math.max(1, Number(searchParams.get("pageSize") ?? 5) || 5)
    );
    const currentPeriod = getCurrentQuotaPeriod();

    // Base lead filter shared across provider sections
    const leadWhere: Prisma.LeadWhereInput = {};
    if (validServiceId) {
      leadWhere.serviceId = validServiceId;
    }
    if (search.length > 0) {
      leadWhere.OR = [
        { customerName: { contains: search, mode: "insensitive" } },
        { mobileNumber: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }

    const [
      services,
      providers,
      allTimeAssignmentCounts,
      pendingLeads,
      failedNotificationsCount,
      totalLeadsCount,
      allocatedLeadsCount,
      rules,
    ] = await Promise.all([
      prisma.service.findMany({ orderBy: { id: "asc" } }),
      prisma.provider.findMany({
        orderBy: { id: "asc" },
        include: {
          services: {
            include: { service: { select: { id: true, name: true, slug: true } } },
            orderBy: { serviceId: "asc" },
          },
        },
      }),
      prisma.leadAssignment.groupBy({
        by: ["providerId"],
        _count: { id: true },
      }),
      prisma.lead.findMany({
        where: { status: LeadStatus.PENDING_ALLOCATION },
        include: { service: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.notification.count({
        where: { status: NotificationStatus.FAILED },
      }),
      prisma.lead.count(),
      prisma.lead.count({ where: { status: LeadStatus.ALLOCATED } }),
      prisma.allocationRule.findMany({
        orderBy: { serviceId: "asc" },
        include: {
          service: { select: { id: true, name: true } },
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
    ]);

    const totalByProvider = new Map<number, number>();
    for (const row of allTimeAssignmentCounts) {
      totalByProvider.set(row.providerId, row._count.id);
    }

    // Fetch paginated matching assignments per provider in parallel
    const providerPayloads = await Promise.all(
      providers.map(async (provider) => {
        const assignmentWhere: Prisma.LeadAssignmentWhereInput = {
          providerId: provider.id,
          ...(Object.keys(leadWhere).length > 0 ? { lead: leadWhere } : {}),
        };

        const [filteredCount, assignments] = await Promise.all([
          prisma.leadAssignment.count({ where: assignmentWhere }),
          prisma.leadAssignment.findMany({
            where: assignmentWhere,
            orderBy: [{ assignedAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
            include: {
              lead: {
                include: {
                  service: { select: { id: true, name: true, slug: true } },
                },
              },
              notification: {
                select: {
                  id: true,
                  status: true,
                  attempts: true,
                  lastError: true,
                  sentAt: true,
                },
              },
            },
          }),
        ]);

        const effectiveUsed =
          provider.quotaPeriod === currentPeriod ? provider.quotaUsed : 0;
        const remainingQuota = Math.max(
          0,
          provider.monthlyQuota - effectiveUsed
        );
        const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));

        return {
          id: provider.id,
          code: provider.code,
          name: provider.name,
          email: provider.email,
          isActive: provider.isActive,
          subscriptionStatus: provider.subscriptionStatus,
          monthlyQuota: provider.monthlyQuota,
          quotaUsed: effectiveUsed,
          remainingQuota,
          quotaPeriod: currentPeriod,
          lastQuotaResetAt: provider.lastQuotaResetAt?.toISOString() ?? null,
          totalLeadsReceived: totalByProvider.get(provider.id) ?? 0,
          servicesOffered: provider.services.map((ps) => ps.service),
          filteredLeadsCount: filteredCount,
          pagination: {
            page: Math.min(page, totalPages),
            pageSize,
            totalItems: filteredCount,
            totalPages,
          },
          leads: assignments.map((a) => ({
            assignmentId: a.id,
            leadId: a.lead.id,
            customerName: a.lead.customerName,
            mobileNumber: a.lead.mobileNumber,
            city: a.lead.city,
            serviceId: a.lead.service.id,
            serviceName: a.lead.service.name,
            description: a.lead.description,
            allocationType: a.allocationType,
            receivedAt: a.assignedAt.toISOString(),
            notification: a.notification
              ? {
                  id: a.notification.id,
                  status: a.notification.status,
                  attempts: a.notification.attempts,
                  lastError: a.notification.lastError,
                  sentAt: a.notification.sentAt?.toISOString() ?? null,
                }
              : null,
          })),
        };
      })
    );

    const totalAssignmentsCount = Array.from(totalByProvider.values()).reduce(
      (sum, c) => sum + c,
      0
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      quotaPeriod: currentPeriod,
      filters: {
        search,
        serviceId: validServiceId,
        page,
        pageSize,
      },
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
      })),
      summary: {
        totalLeads: totalLeadsCount,
        allocatedLeads: allocatedLeadsCount,
        pendingLeads: pendingLeads.length,
        totalAssignments: totalAssignmentsCount,
        failedNotifications: failedNotificationsCount,
        activeProviders: providers.filter((p) => p.isActive).length,
        totalProviders: providers.length,
      },
      pendingAllocations: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobileNumber: l.mobileNumber,
        city: l.city,
        serviceName: l.service.name,
        reason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
      })),
      allocationRules: rules.map((r) => ({
        serviceId: r.serviceId,
        serviceName: r.service.name,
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
      providers: providerPayloads,
    });
  } catch (err) {
    console.error("GET /api/dashboard error:", err);
    return NextResponse.json(
      { error: "Failed to load dashboard data from PostgreSQL." },
      { status: 500 }
    );
  }
}
