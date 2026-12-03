import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes, scryptSync } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.includes("phase73_local_dev_")) {
  throw new Error("Safety report integration tests require an isolated phase73_local_dev_ database");
}

export const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate a local test port");
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

export async function createSafetyReportTestContext() {
  const port = await unusedPort();
  const app = spawn(process.execPath, ["dist/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      WEB_ORIGIN: "http://localhost:3001",
      JWT_SECRET: randomBytes(48).toString("base64url"),
      BOOTSTRAP_TOKEN: randomBytes(32).toString("base64url"),
      FABRIC_ENABLED: "false",
      GOOGLE_AUTH_ENABLED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  app.stdout.setEncoding("utf8").on("data", chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  app.stderr.setEncoding("utf8").on("data", chunk => { logs = `${logs}${chunk}`.slice(-8000); });
  const baseUrl = `http://127.0.0.1:${port}`;
  const reportIds = new Set();
  const userIds = new Set();
  let ready = false;

  for (let attempt = 0; attempt < 150 && app.exitCode === null; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch { }
    await delay(100);
  }
  if (!ready) {
    app.kill("SIGTERM");
    throw new Error(`Test API did not become ready.\n${logs}`);
  }

  return {
    baseUrl,
    reportIds,
    async createReport(overrides = {}) {
      const response = await fetch(`${baseUrl}/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "SUSPECTED_COUNTERFEIT",
          description: "The package seal looks broken and its printed batch details differ from the traceability record.",
          ...overrides,
        }),
      });
      const report = await response.json();
      if (response.ok && report.id) reportIds.add(report.id);
      return { response, report };
    },
    async createUser(role) {
      const email = `safety-report-${randomBytes(8).toString("hex")}@example.test`;
      const password = randomBytes(24).toString("base64url");
      const salt = randomBytes(16);
      const hash = scryptSync(password, salt, 64);
      const user = await prisma.user.create({
        data: {
          email,
          role,
          passwordHash: `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`,
        },
        select: { id: true },
      });
      userIds.add(user.id);
      const response = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.accessToken) throw new Error("Could not authenticate the seeded integration-test user");
      return { id: user.id, token: payload.accessToken };
    },
    async close() {
      await prisma.safetyReport.deleteMany({ where: { id: { in: [...reportIds] } } });
      await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } });
      app.kill("SIGTERM");
      if (app.exitCode === null) {
        await new Promise(resolve => {
          app.once("exit", resolve);
          setTimeout(resolve, 3000).unref();
        });
      }
    },
  };
}
