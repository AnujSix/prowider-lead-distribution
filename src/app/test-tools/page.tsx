import { isAdminKeyConfigured, isServerAdminAuthorized } from "@/lib/auth";
import { TestToolsClient } from "@/components/TestToolsClient";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const authorized = await isServerAdminAuthorized();
  const configured = isAdminKeyConfigured();

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <TestToolsClient
        initialAuthorized={authorized}
        configured={configured}
      />
    </div>
  );
}
