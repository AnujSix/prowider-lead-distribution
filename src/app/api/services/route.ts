import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const services = await prisma.service.findMany({
      orderBy: { id: "asc" },
      include: {
        allocationRule: {
          include: {
            mandatoryProviders: {
              orderBy: { priorityOrder: "asc" },
              include: { provider: { select: { id: true, name: true } } },
            },
            rotationProviders: {
              orderBy: { poolOrder: "asc" },
              include: { provider: { select: { id: true, name: true } } },
            },
          },
        },
      },
    });

    return NextResponse.json({
      services: services.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        description: s.description,
        requiredCount: s.allocationRule?.requiredCount ?? 3,
        mandatoryProviders:
          s.allocationRule?.mandatoryProviders.map((m) => m.provider) ?? [],
        rotationProviders:
          s.allocationRule?.rotationProviders.map((r) => r.provider) ?? [],
      })),
    });
  } catch (err) {
    console.error("GET /api/services error:", err);
    return NextResponse.json(
      { error: "Failed to load services from database." },
      { status: 500 }
    );
  }
}
