import { ProviderDashboardClient } from "@/components/ProviderDashboardClient";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <ProviderDashboardClient />
    </div>
  );
}
