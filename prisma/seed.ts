import "dotenv/config";
import { PrismaClient, SubscriptionStatus } from "@prisma/client";

const prisma = new PrismaClient();

function getCurrentQuotaPeriod(): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

const SERVICES = [
  {
    slug: "service-1",
    name: "Service 1",
    description:
      "Mandatory: Provider 1. Remaining 2 rotated fairly among Providers 2, 3, and 4.",
  },
  {
    slug: "service-2",
    name: "Service 2",
    description:
      "Mandatory: Provider 5. Remaining 2 rotated fairly among Providers 6, 7, and 8.",
  },
  {
    slug: "service-3",
    name: "Service 3",
    description:
      "Mandatory: Providers 1 & 4. Remaining 1 rotated fairly among Providers 2, 3, 5, 6, 7, and 8.",
  },
] as const;

const PROVIDERS = [
  {
    code: "provider-1",
    name: "Provider 1",
    email: "provider1@prowider.demo",
    services: ["service-1", "service-3"],
  },
  {
    code: "provider-2",
    name: "Provider 2",
    email: "provider2@prowider.demo",
    services: ["service-1", "service-3"],
  },
  {
    code: "provider-3",
    name: "Provider 3",
    email: "provider3@prowider.demo",
    services: ["service-1", "service-3"],
  },
  {
    code: "provider-4",
    name: "Provider 4",
    email: "provider4@prowider.demo",
    services: ["service-1", "service-3"],
  },
  {
    code: "provider-5",
    name: "Provider 5",
    email: "provider5@prowider.demo",
    services: ["service-2", "service-3"],
  },
  {
    code: "provider-6",
    name: "Provider 6",
    email: "provider6@prowider.demo",
    services: ["service-2", "service-3"],
  },
  {
    code: "provider-7",
    name: "Provider 7",
    email: "provider7@prowider.demo",
    services: ["service-2", "service-3"],
  },
  {
    code: "provider-8",
    name: "Provider 8",
    email: "provider8@prowider.demo",
    services: ["service-2", "service-3"],
  },
] as const;

const ALLOCATION_RULES = [
  {
    serviceSlug: "service-1",
    requiredCount: 3,
    mandatoryCodes: ["provider-1"],
    rotationCodes: ["provider-2", "provider-3", "provider-4"],
  },
  {
    serviceSlug: "service-2",
    requiredCount: 3,
    mandatoryCodes: ["provider-5"],
    rotationCodes: ["provider-6", "provider-7", "provider-8"],
  },
  {
    serviceSlug: "service-3",
    requiredCount: 3,
    mandatoryCodes: ["provider-1", "provider-4"],
    rotationCodes: [
      "provider-2",
      "provider-3",
      "provider-5",
      "provider-6",
      "provider-7",
      "provider-8",
    ],
  },
] as const;

async function main() {
  const quotaPeriod = getCurrentQuotaPeriod();

  console.log(`Seeding Prowider database (quota period: ${quotaPeriod})...`);

  // 1. Upsert Services (idempotent)
  const serviceMap = new Map<string, number>();
  for (const svc of SERVICES) {
    const record = await prisma.service.upsert({
      where: { slug: svc.slug },
      update: { name: svc.name, description: svc.description },
      create: {
        slug: svc.slug,
        name: svc.name,
        description: svc.description,
      },
    });
    serviceMap.set(svc.slug, record.id);
  }

  // 2. Upsert Providers (preserves existing quotaUsed/isActive/subscriptionStatus on re-seed!)
  const providerMap = new Map<string, number>();
  for (const p of PROVIDERS) {
    const record = await prisma.provider.upsert({
      where: { code: p.code },
      update: { name: p.name, email: p.email },
      create: {
        code: p.code,
        name: p.name,
        email: p.email,
        monthlyQuota: 10,
        quotaUsed: 0,
        quotaPeriod,
        isActive: true,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        subscriptionActivatedAt: new Date(),
      },
    });
    providerMap.set(p.code, record.id);
  }

  // 3. Upsert Provider <-> Service mappings
  for (const p of PROVIDERS) {
    const providerId = providerMap.get(p.code)!;
    for (const svcSlug of p.services) {
      const serviceId = serviceMap.get(svcSlug)!;
      await prisma.providerService.upsert({
        where: { providerId_serviceId: { providerId, serviceId } },
        update: {},
        create: { providerId, serviceId },
      });
    }
  }

  // 4. Upsert Allocation Rules (preserves rotationCursor across re-seeds & restarts!)
  for (const ruleConfig of ALLOCATION_RULES) {
    const serviceId = serviceMap.get(ruleConfig.serviceSlug)!;

    const rule = await prisma.allocationRule.upsert({
      where: { serviceId },
      update: { requiredCount: ruleConfig.requiredCount },
      create: {
        serviceId,
        requiredCount: ruleConfig.requiredCount,
        rotationCursor: -1,
      },
    });

    // Replace rule membership deterministically
    await prisma.allocationRuleMandatory.deleteMany({
      where: { ruleId: rule.id },
    });
    await prisma.allocationRuleRotation.deleteMany({
      where: { ruleId: rule.id },
    });

    for (let i = 0; i < ruleConfig.mandatoryCodes.length; i++) {
      const providerId = providerMap.get(ruleConfig.mandatoryCodes[i])!;
      await prisma.allocationRuleMandatory.create({
        data: {
          ruleId: rule.id,
          providerId,
          priorityOrder: i,
        },
      });
    }

    for (let i = 0; i < ruleConfig.rotationCodes.length; i++) {
      const providerId = providerMap.get(ruleConfig.rotationCodes[i])!;
      await prisma.allocationRuleRotation.create({
        data: {
          ruleId: rule.id,
          providerId,
          poolOrder: i,
        },
      });
    }
  }

  console.log("Seed completed successfully:");
  console.log(`- ${SERVICES.length} services`);
  console.log(`- ${PROVIDERS.length} providers (monthly quota: 10 each)`);
  console.log(`- ${ALLOCATION_RULES.length} persistent allocation rules`);
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
