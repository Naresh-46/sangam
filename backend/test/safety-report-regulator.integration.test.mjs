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

test("regulator authorization, review transitions, and history are enforced", async () => {
  const { report } = await context.createReport();
  assert.ok(report.id);
  const regulator = await context.createUser("REGULATOR");
  const consumer = await context.createUser("CONSUMER");

  const anonymousResponse = await fetch(`${context.baseUrl}/regulator/reports`);
  assert.equal(anonymousResponse.status, 401);

  const consumerResponse = await fetch(`${context.baseUrl}/regulator/reports`, {
    headers: { Authorization: `Bearer ${consumer.token}` },
  });
  assert.equal(consumerResponse.status, 403);

  const openTransition = await fetch(`${context.baseUrl}/regulator/reports/${report.id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${regulator.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "CLOSED", reviewerNotes: "Invalid direct transition." }),
  });
  assert.equal(openTransition.status, 409);

  const reviewResponse = await fetch(`${context.baseUrl}/regulator/reports/${report.id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${regulator.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "UNDER_REVIEW", reviewerNotes: "Reviewing the reported packaging evidence." }),
  });
  assert.equal(reviewResponse.status, 200);
  const review = await reviewResponse.json();
  assert.equal(review.status, "UNDER_REVIEW");

  const listResponse = await fetch(`${context.baseUrl}/regulator/reports?status=UNDER_REVIEW`, {
    headers: { Authorization: `Bearer ${regulator.token}` },
  });
  assert.equal(listResponse.status, 200);
  const reports = await listResponse.json();
  const listed = reports.find(item => item.id === report.id);
  assert.equal(listed?.reviews.length, 1);
  assert.equal(listed?.reviews[0].reviewer.email.startsWith("safety-report-"), true);
  assert.equal(listed?.reviews[0].status, "UNDER_REVIEW");

  const persisted = await prisma.safetyReport.findUnique({ where: { id: report.id } });
  assert.equal(persisted?.reviewerUserId, regulator.id);
  assert.equal(persisted?.status, "UNDER_REVIEW");
});
