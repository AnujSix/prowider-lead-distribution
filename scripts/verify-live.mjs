/**
 * End-to-end live verification script for a running Prowider deployment
 * (local or Vercel) connected to PostgreSQL.
 *
 * Usage:
 *   BASE_URL=http://localhost:3000 TEST_ADMIN_KEY=your-key node scripts/verify-live.mjs
 */

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/$/,
  ""
);
const ADMIN_KEY = process.env.TEST_ADMIN_KEY;

if (!ADMIN_KEY) {
  console.error("ERROR: Set TEST_ADMIN_KEY environment variable.");
  process.exit(1);
}

async function jsonReq(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-admin-key": ADMIN_KEY,
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`PASS: ${msg}`);
}

async function main() {
  console.log(`Running live verification against ${BASE_URL}...\n`);

  // 1. Health check
  const health = await jsonReq("/api/health");
  assert(health.status === 200 && health.body.database === "connected", "PostgreSQL health check connected");

  // 2. Services check
  const servicesRes = await jsonReq("/api/services");
  assert(servicesRes.status === 200 && servicesRes.body.services.length === 3, "3 services seeded");
  const [svc1, svc2] = servicesRes.body.services;

  // 3. Duplicate rule: same mobile + svc1 allowed, same mobile + svc2 allowed, same mobile + svc1 rejected
  const mobile = `9${String(Date.now()).slice(-9)}`;
  const l1 = await jsonReq("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      customerName: "Verify User",
      mobileNumber: mobile,
      city: "Mumbai",
      serviceId: svc1.id,
      description: "Live verification enquiry for Service 1.",
    }),
  });
  assert(l1.status === 201, `First submission (${mobile} + Service 1) accepted`);

  const l2 = await jsonReq("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      customerName: "Verify User",
      mobileNumber: mobile,
      city: "Mumbai",
      serviceId: svc2.id,
      description: "Live verification enquiry for Service 2.",
    }),
  });
  assert(l2.status === 201, `Different service (${mobile} + Service 2) allowed`);

  const lDup = await jsonReq("/api/leads", {
    method: "POST",
    body: JSON.stringify({
      customerName: "Verify User",
      mobileNumber: mobile,
      city: "Mumbai",
      serviceId: svc1.id,
      description: "Duplicate submission should be blocked.",
    }),
  });
  assert(lDup.status === 409, `Duplicate (${mobile} + Service 1) rejected with 409`);

  // 4. Simultaneous duplicate race test
  const race = await jsonReq("/api/test/bulk-leads", {
    method: "POST",
    body: JSON.stringify({ count: 5, mode: "duplicate-race" }),
  });
  assert(
    race.status === 200 &&
      race.body.summary.allocated + race.body.summary.pendingAllocation === 1 &&
      race.body.summary.duplicatesRejected === 4,
    "Simultaneous 5x duplicate race allowed strictly 1 and rejected 4"
  );

  // 5. Invalid webhook rejected
  const badSig = await jsonReq("/api/test/simulate-webhook", {
    method: "POST",
    body: JSON.stringify({ scenario: "invalid_signature", providerId: 1 }),
  });
  assert(badSig.body.httpStatus === 401, "Invalid webhook signature rejected with 401");

  // 6. Successful payment webhook + duplicate replay rejection
  const okPay = await jsonReq("/api/test/simulate-webhook", {
    method: "POST",
    body: JSON.stringify({ scenario: "payment_succeeded", providerId: 1 }),
  });
  assert(okPay.body.httpStatus === 200 && okPay.body.quotaRemaining === 10, "Valid payment webhook activated sub & reset quota to 10");

  const dupPay = await jsonReq("/api/test/simulate-webhook", {
    method: "POST",
    body: JSON.stringify({ scenario: "duplicate_last_event" }),
  });
  assert(dupPay.body.httpStatus === 409 && dupPay.body.duplicate === true, "Duplicate webhook replay rejected with 409");

  console.log("\nAll live verification checks passed!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
