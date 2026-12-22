import { NextRequest, NextResponse } from "next/server";
import { isRequestAdminAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { submitAndDistributeLead } from "@/lib/lead-distribution";
import { simulateBulkLeadsSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const SAMPLE_NAMES = [
  "Aarav Sharma",
  "Priya Patel",
  "Rohan Verma",
  "Ananya Nair",
  "Vikram Reddy",
  "Sneha Iyer",
  "Karan Mehta",
  "Divya Joshi",
  "Arjun Kapoor",
  "Meera Deshmukh",
];

const SAMPLE_CITIES = [
  "Mumbai",
  "Bengaluru",
  "Delhi",
  "Pune",
  "Hyderabad",
  "Chennai",
  "Ahmedabad",
  "Kolkata",
];

function generateUniqueTestMobile(baseTimestamp: number, index: number): string {
  // Valid 10-digit Indian-style mobile starting with 9/8/7
  const suffix = String((baseTimestamp + index * 37) % 1_000_000_000).padStart(
    9,
    "0"
  );
  return `9${suffix}`;
}

export async function POST(request: NextRequest) {
  if (!isRequestAdminAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized. Unlock /test-tools with TEST_ADMIN_KEY first." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = simulateBulkLeadsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request." },
        { status: 400 }
      );
    }

    const { count, mode, simulateNotificationFailure } = parsed.data;

    const services = await prisma.service.findMany({ orderBy: { id: "asc" } });
    if (services.length === 0) {
      return NextResponse.json(
        { error: "No services found in database. Run seed first." },
        { status: 400 }
      );
    }

    const serviceBySlug = new Map(services.map((s) => [s.slug, s]));
    const baseTs = Date.now();
    const raceMobile = generateUniqueTestMobile(baseTs, 999);
    const raceService = serviceBySlug.get("service-1") ?? services[0];

    const payloads = Array.from({ length: count }, (_, idx) => {
      const name = SAMPLE_NAMES[(baseTs + idx) % SAMPLE_NAMES.length];
      const city = SAMPLE_CITIES[(baseTs + idx) % SAMPLE_CITIES.length];

      if (mode === "duplicate-race") {
        return {
          customerName: `Race Test #${idx + 1}`,
          mobileNumber: raceMobile,
          city,
          serviceId: raceService.id,
          description: `Simultaneous duplicate submission test (${idx + 1}/${count}) for mobile ${raceMobile}.`,
        };
      }

      const targetService =
        mode === "mixed"
          ? services[idx % services.length]
          : serviceBySlug.get(mode) ?? services[0];

      return {
        customerName: `${name} (T${idx + 1})`,
        mobileNumber: generateUniqueTestMobile(baseTs, idx),
        city,
        serviceId: targetService.id,
        description: `Automated test enquiry #${idx + 1} for ${targetService.name} generated via Prowider Test Panel.`,
      };
    });

    const startTime = Date.now();
    const settled = await Promise.allSettled(
      payloads.map((payload) =>
        submitAndDistributeLead(payload, { simulateNotificationFailure })
      )
    );
    const durationMs = Date.now() - startTime;

    let allocated = 0;
    let pendingAllocation = 0;
    let duplicatesRejected = 0;
    let errors = 0;
    let failedNotifications = 0;
    const providerHits: Record<string, number> = {};
    const details: Array<{
      index: number;
      mobileNumber: string;
      status: string;
      leadId?: number;
      serviceName?: string;
      assignedTo?: string[];
      reason?: string;
    }> = [];

    settled.forEach((entry, idx) => {
      if (entry.status === "rejected") {
        errors++;
        details.push({
          index: idx + 1,
          mobileNumber: payloads[idx].mobileNumber,
          status: "ERROR",
          reason:
            entry.reason instanceof Error
              ? entry.reason.message
              : "Unknown error",
        });
        return;
      }

      const res = entry.value;
      if (res.code === "ALLOCATED") {
        allocated++;
        const assignedNames =
          res.assignments?.map((a) => {
            providerHits[a.providerName] =
              (providerHits[a.providerName] ?? 0) + 1;
            return `${a.providerName} (${a.allocationType === "MANDATORY" ? "M" : "R"})`;
          }) ?? [];
        failedNotifications +=
          res.notifications?.filter((n) => n.status === "FAILED").length ?? 0;

        details.push({
          index: idx + 1,
          mobileNumber: payloads[idx].mobileNumber,
          status: "ALLOCATED",
          leadId: res.lead?.id,
          serviceName: res.lead?.serviceName,
          assignedTo: assignedNames,
        });
      } else if (res.code === "PENDING_ALLOCATION") {
        pendingAllocation++;
        details.push({
          index: idx + 1,
          mobileNumber: payloads[idx].mobileNumber,
          status: "PENDING_ALLOCATION",
          leadId: res.lead?.id,
          serviceName: res.lead?.serviceName,
          reason: res.lead?.pendingReason ?? res.message,
        });
      } else if (res.code === "DUPLICATE_LEAD") {
        duplicatesRejected++;
        details.push({
          index: idx + 1,
          mobileNumber: payloads[idx].mobileNumber,
          status: "DUPLICATE_REJECTED",
          reason: res.message,
        });
      } else {
        errors++;
        details.push({
          index: idx + 1,
          mobileNumber: payloads[idx].mobileNumber,
          status: res.code,
          reason: res.message,
        });
      }
    });

    // Fetch post-burst provider quota integrity snapshot
    const providersAfter = await prisma.provider.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        name: true,
        monthlyQuota: true,
        quotaUsed: true,
        isActive: true,
      },
    });
    const anyQuotaExceeded = providersAfter.some(
      (p) => p.quotaUsed > p.monthlyQuota
    );

    return NextResponse.json({
      mode,
      requestedCount: count,
      durationMs,
      summary: {
        allocated,
        pendingAllocation,
        duplicatesRejected,
        errors,
        failedNotifications,
        anyQuotaExceeded,
      },
      providerHits,
      quotaSnapshot: providersAfter.map((p) => ({
        name: p.name,
        used: p.quotaUsed,
        quota: p.monthlyQuota,
        remaining: Math.max(0, p.monthlyQuota - p.quotaUsed),
        isActive: p.isActive,
      })),
      details,
    });
  } catch (err) {
    console.error("POST /api/test/bulk-leads error:", err);
    return NextResponse.json(
      { error: "Failed to run simultaneous lead simulation." },
      { status: 500 }
    );
  }
}
