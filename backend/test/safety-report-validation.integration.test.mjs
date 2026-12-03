import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createSafetyReportTestContext, prisma } from "./safety-report-support.mjs";

let context;

before(async () => {
  context = await createSafetyReportTestContext();
});

after(async () => {
  if (context) await context.close();
  await prisma.$disconnect();
});

test("invalid submissions are rejected and public submission is rate-limited", async () => {
  const invalid = await context.createReport({
    category: "UNSUPPORTED_CATEGORY",
    description: "Too short",
  });
  assert.equal(invalid.response.status, 400);

  for (let index = 0; index < 4; index += 1) {
    const submitted = await context.createReport({ batchIdentifier: `LIMIT-${index}-${Date.now()}` });
    assert.equal(submitted.response.status, 201);
  }
  const limited = await context.createReport({ batchIdentifier: `LIMIT-LAST-${Date.now()}` });
  assert.equal(limited.response.status, 429);
});
