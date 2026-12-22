import { prisma } from "@/lib/prisma";
import { RequestServiceForm } from "@/components/RequestServiceForm";

export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  let services: Array<{
    id: number;
    slug: string;
    name: string;
    description: string | null;
    requiredCount: number;
    mandatoryProviders: string[];
    rotationProviders: string[];
  }> = [];
  let dbError: string | null = null;

  try {
    const rows = await prisma.service.findMany({
      orderBy: { id: "asc" },
      include: {
        allocationRule: {
          include: {
            mandatoryProviders: {
              orderBy: { priorityOrder: "asc" },
              include: { provider: { select: { name: true } } },
            },
            rotationProviders: {
              orderBy: { poolOrder: "asc" },
              include: { provider: { select: { name: true } } },
            },
          },
        },
      },
    });
    services = rows.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      requiredCount: s.allocationRule?.requiredCount ?? 3,
      mandatoryProviders:
        s.allocationRule?.mandatoryProviders.map((m) => m.provider.name) ?? [],
      rotationProviders:
        s.allocationRule?.rotationProviders.map((r) => r.provider.name) ?? [],
    }));
  } catch {
    dbError =
      "Unable to connect to PostgreSQL. Verify DATABASE_URL is configured and the database is seeded.";
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          Request a Service
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Submit your enquiry below. Prowider will validate your request and
          automatically assign it to three eligible service providers.
        </p>
      </div>

      {dbError ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          <p className="font-semibold">Database Not Ready</p>
          <p className="mt-1">{dbError}</p>
        </div>
      ) : (
        <RequestServiceForm services={services} />
      )}
    </div>
  );
}
