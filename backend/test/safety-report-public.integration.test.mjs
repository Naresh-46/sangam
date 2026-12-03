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

test("public report submission persists a regulator-reviewable record", async () => {
  const { response, report } = await context.createReport({
    category: "PACKAGING_TAMPERING",
    batchIdentifier: `TEST-${Date.now()}`,
  });

  assert.equal(response.status, 201);
  assert.equal(report.status, "OPEN");
  const saved = await prisma.safetyReport.findUnique({ where: { id: report.id } });
  assert.equal(saved?.category, "PACKAGING_TAMPERING");
  assert.equal(saved?.status, "OPEN");
  assert.match(saved?.description ?? "", /package seal looks broken/);
  assert.equal(saved?.reviewerUserId, null);
});
