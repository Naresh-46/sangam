import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { Prisma, PrismaClient, RecallSeverity, type AuditEvent, type Organization, type User } from '@prisma/client';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z, ZodError } from 'zod';
import { env } from './env.js';
import { hashAuditEvent, submitAuditEvent, submitFabricTransaction, verifyAuditHash } from './blockchain.js';
import { evaluateFabricTransaction, fabricEnabled } from './fabric.js';
import { fabricTimestamp, mirrorFabricBatch, newRegistrationId, reconcileFabricMirrors, registrationPayloadHash } from './reconciliation.js';
import { registerPublicMedicineRoutes } from './publicMedicineRoutes.js';

const prisma = new PrismaClient();
const trustedProxies = env.TRUSTED_PROXIES.split(',').map(value => value.trim()).filter(Boolean);
const app = Fastify({ logger: true, bodyLimit: 64 * 1024, trustProxy: trustedProxies.length ? trustedProxies : false });
const scrypt = promisify(scryptCallback);

declare module '@fastify/jwt' {
  interface FastifyJWT { payload: { sub: string; role: 'REGULATOR' | 'ORGANIZATION' | 'CONSUMER' }; user: { sub: string; role: 'REGULATOR' | 'ORGANIZATION' | 'CONSUMER' } }
}

await app.register(helmet, {
  frameguard: { action: 'deny' },
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
});
await app.register(cors, { origin: env.WEB_ORIGIN, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type'] });
await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
await app.register(jwt, { secret: env.JWT_SECRET, sign: { expiresIn: `${env.TOKEN_MINUTES}m` } });

app.decorate('authenticate', async (request: FastifyRequest) => {
  try { await request.jwtVerify(); }
  catch { throw Object.assign(new Error('Invalid or expired access token'), { statusCode: 401 }); }
});
declare module 'fastify' { interface FastifyInstance { authenticate: (request: FastifyRequest) => Promise<void> } }

const idSchema = z.string().uuid();
const emailSchema = z.string().email().max(254);
const strongPassword = z.string().min(12).max(128);
const orgKinds = ['MANUFACTURER', 'DISTRIBUTOR', 'PHARMACY'] as const;
const organizationSubRoles = ['ORG_ADMIN', 'OPERATOR', 'VIEWER'] as const;
const memberSubRoles = ['OPERATOR', 'VIEWER'] as const;
const parse = <T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> => schema.parse(value);
const error = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
function loginRateLimitKey(request: FastifyRequest) {
  const body = request.body;
  const email = typeof body === 'object' && body !== null && !Array.isArray(body)
    && 'email' in body && typeof body.email === 'string'
    ? body.email.trim().toLowerCase()
    : '';
  return createHash('sha256').update(request.ip).update('\0').update(email).digest('hex');
}
type MedicineInfo = { title: string; extract: string | null; url: string | null };
const medicineInfoCache = new Map<string, { data: MedicineInfo; timestamp: number }>();
const medicineInfoCacheTtl = 60 * 60 * 1000;
function fabricIdentityForOrganization(org: Organization) {
  return org.kind === 'MANUFACTURER' ? 'Org1' : 'Org2';
}
function custodyCompleteness(confirmedTransfers: number, pendingTransfers: number) {
  return Math.round(((confirmedTransfers + 1) / (confirmedTransfers + pendingTransfers + 1)) * 100);
}

async function passwordHash(password: string) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}
async function passwordMatches(password: string, encoded: string) {
  try {
    const [algorithm, saltHex, hashHex] = encoded.split('$');
    if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length) as Buffer;
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch { return false; }
}
const dummyPasswordHash = `scrypt$${randomBytes(16).toString('hex')}$${'0'.repeat(128)}`;
async function loadUser(request: FastifyRequest): Promise<User> {
  const id = request.user?.sub;
  if (!id) throw error(401, 'Sign-in required');
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user?.active) throw error(401, 'Account is inactive');
  return user;
}
async function loadOrganization(request: FastifyRequest): Promise<{ user: User; org: Organization }> {
  const user = await loadUser(request);
  if (user.role !== 'ORGANIZATION' || !user.organizationId) throw error(403, 'Organization account required');
  const org = await prisma.organization.findUnique({ where: { id: user.organizationId } });
  if (!org?.approved) throw error(403, 'Approved organization account required');
  return { user, org };
}
async function requireRegulator(request: FastifyRequest) {
  const user = await loadUser(request);
  if (user.role !== 'REGULATOR') throw error(403, 'Regulator role required');
  return user;
}
function requireOrganizationWrite(user: User) {
  if (user.role !== 'ORGANIZATION' || !['ORG_ADMIN', 'OPERATOR'].includes(user.subRole)) {
    throw error(403, 'This organization account has read-only access');
  }
}
function requireOrganizationAdmin(user: User) {
  if (user.role !== 'ORGANIZATION' || user.subRole !== 'ORG_ADMIN') {
    throw error(403, 'Organization admin role required');
  }
}
async function audit(tx: Prisma.TransactionClient, batchId: string, actorUserId: string | null,
                     eventType: string, details: string, eventId = randomUUID(), eventAt = new Date()) {
  const event = await tx.auditEvent.create({ data: { id: eventId, batchId, actorUserId, eventType, details, createdAt: eventAt } });
  const eventHash = hashAuditEvent(event);
  return tx.auditEvent.update({ where: { id: event.id }, data: { eventHash } });
}

function anchorAuditEvent(event: AuditEvent) {
  void submitAuditEvent(event, prisma).catch(err => {
    app.log.warn({ err, eventId: event.id }, 'Audit event was saved but blockchain anchoring did not complete');
  });
}

app.setErrorHandler((err, _request, reply) => {
  if (err instanceof ZodError) return reply.code(400).send({ error: 'Invalid request', details: err.flatten() });
  const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
  if (statusCode >= 500) app.log.error(err);
  const message = err instanceof Error ? err.message : 'Request failed';
  return reply.code(statusCode).send({ error: statusCode >= 500 ? 'Internal server error' : message });
});

app.get('/health', async () => ({ status: 'ok' }));

await registerPublicMedicineRoutes(app, prisma);

app.post('/reports', {
  config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
}, async (request, reply) => {
  const body = parse(z.object({
    category: z.enum(['SUSPECTED_COUNTERFEIT', 'PACKAGING_TAMPERING', 'BATCH_MISMATCH', 'RECALL_CONCERN', 'OTHER']),
    batchIdentifier: z.string().trim().max(128).optional(),
    description: z.string().trim().min(20).max(4000),
  }), request.body);
  const report = await prisma.safetyReport.create({
    data: {
      category: body.category,
      batchIdentifier: body.batchIdentifier || null,
      description: body.description,
    },
    select: { id: true, status: true, createdAt: true },
  });
  return reply.code(201).send(report);
});

app.get('/regulator/reports', { preHandler: [app.authenticate] }, async request => {
  await requireRegulator(request);
  const query = parse(z.object({
    status: z.enum(['OPEN', 'UNDER_REVIEW', 'REFERRED', 'CLOSED']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }), request.query);
  return prisma.safetyReport.findMany({
    where: query.status ? { status: query.status } : undefined,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit,
    select: {
      id: true,
      category: true,
      batchIdentifier: true,
      description: true,
      status: true,
      reviewerNotes: true,
      reviewedAt: true,
      createdAt: true,
      reviewer: { select: { email: true } },
      reviews: {
        orderBy: { reviewedAt: 'asc' },
        select: {
          status: true,
          notes: true,
          reviewedAt: true,
          reviewer: { select: { email: true } },
        },
      },
    },
  });
});

app.patch('/regulator/reports/:reportId', { preHandler: [app.authenticate] }, async request => {
  const reviewer = await requireRegulator(request);
  const { reportId } = parse(z.object({ reportId: idSchema }), request.params);
  const body = parse(z.object({
    status: z.enum(['OPEN', 'UNDER_REVIEW', 'REFERRED', 'CLOSED']),
    reviewerNotes: z.string().trim().min(10).max(2000),
  }), request.body);
  const allowedTransitions: Record<string, string[]> = {
    OPEN: ['UNDER_REVIEW'],
    UNDER_REVIEW: ['REFERRED', 'CLOSED'],
    REFERRED: ['UNDER_REVIEW', 'CLOSED'],
    CLOSED: [],
  };
  return prisma.$transaction(async tx => {
    const existing = await tx.safetyReport.findUnique({
      where: { id: reportId },
      select: { id: true, status: true },
    });
    if (!existing) throw error(404, 'Safety report not found');
    if (existing.status !== body.status && !allowedTransitions[existing.status].includes(body.status)) {
      throw error(409, `Cannot transition safety report from ${existing.status} to ${body.status}`);
    }
    const update = await tx.safetyReport.updateMany({
      where: { id: reportId, status: existing.status },
      data: {
        status: body.status,
        reviewerNotes: body.reviewerNotes,
        reviewerUserId: reviewer.id,
        reviewedAt: new Date(),
      },
    });
    if (update.count !== 1) throw error(409, 'Safety report changed during review; reload and try again');
    await tx.safetyReportReview.create({
      data: {
        safetyReportId: reportId,
        reviewerUserId: reviewer.id,
        status: body.status,
        notes: body.reviewerNotes,
      },
    });
    return tx.safetyReport.findUniqueOrThrow({
      where: { id: reportId },
      select: {
        id: true,
        status: true,
        reviewerNotes: true,
        reviewedAt: true,
        reviewer: { select: { email: true } },
      },
    });
  });
});

app.post('/auth/bootstrap', { config: { rateLimit: { max: 3, timeWindow: '1 hour' } } }, async (request, reply) => {
  const body = parse(z.object({ email: emailSchema, password: strongPassword, bootstrapToken: z.string().min(1) }), request.body);
  const expected = Buffer.from(env.BOOTSTRAP_TOKEN);
  const received = Buffer.from(body.bootstrapToken);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw error(403, 'Invalid bootstrap token');
  let user: User;
  try {
    user = await prisma.$transaction(async tx => {
      if (await tx.user.count() > 0) throw error(409, 'Bootstrap has already been completed');
      return tx.user.create({ data: { email: body.email.toLowerCase(), passwordHash: await passwordHash(body.password), role: 'REGULATOR' } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 409) throw err;
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(err.code)) {
      throw error(409, 'Bootstrap has already been completed or the email is already registered');
    }
    throw err;
  }
  return reply.code(201).send({ id: user.id, email: user.email, role: user.role });
});

app.post('/auth/login', {
  config: { rateLimit: { max: 10, timeWindow: '15 minutes', hook: 'preHandler', keyGenerator: loginRateLimitKey } },
}, async (request) => {
  const body = parse(z.object({ email: emailSchema, password: z.string().min(1).max(128) }), request.body);
  const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
  const passwordIsValid = await passwordMatches(body.password, user?.passwordHash ?? dummyPasswordHash);
  if (!user?.active || !passwordIsValid) throw error(401, 'Invalid email or password');
  const accessToken = app.jwt.sign({ sub: user.id, role: user.role });
  return { accessToken, tokenType: 'Bearer', expiresIn: env.TOKEN_MINUTES * 60,
    user: { role: user.role } };
});

app.post('/auth/google/callback', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
  if (env.GOOGLE_AUTH_ENABLED !== 'true') {
    throw error(503, 'Google sign-in is temporarily unavailable');
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw error(503, 'Google sign-in is not configured');
  }
  const { code, codeVerifier } = parse(z.object({
    code: z.string().min(1).max(2048),
    codeVerifier: z.string().min(43).max(128).regex(/^[A-Za-z0-9._~-]+$/),
  }), request.body);
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenResponse.ok) {
    app.log.warn({ status: tokenResponse.status }, 'Google authorization code exchange failed');
    throw error(401, 'Google sign-in could not be completed');
  }
  const tokens: unknown = await tokenResponse.json();
  const accessToken = z.object({ access_token: z.string().min(1) }).safeParse(tokens);
  if (!accessToken.success) throw error(401, 'Google sign-in returned an invalid token response');

  const profileResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken.data.access_token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!profileResponse.ok) {
    app.log.warn({ status: profileResponse.status }, 'Google user profile verification failed');
    throw error(401, 'Google account could not be verified');
  }
  const profile = z.object({
    sub: z.string().min(1),
    email: emailSchema,
    email_verified: z.boolean(),
    name: z.string().trim().min(1).max(160).optional(),
  }).safeParse(await profileResponse.json());
  if (!profile.success || !profile.data.email_verified) {
    throw error(401, 'Google account email is not verified');
  }

  const email = profile.data.email.toLowerCase();
  try {
    const user = await prisma.$transaction(async tx => {
      const byGoogleId = await tx.user.findUnique({ where: { googleId: profile.data.sub } });
      if (byGoogleId) {
        if (!byGoogleId.active) throw error(403, 'Account is inactive');
        return byGoogleId;
      }

      const byEmail = await tx.user.findUnique({ where: { email } });
      if (byEmail) {
        if (!byEmail.active) throw error(403, 'Account is inactive');
        return tx.user.update({
          where: { id: byEmail.id },
          data: { googleId: profile.data.sub, name: byEmail.name ?? profile.data.name },
        });
      }

      return tx.user.create({
        data: {
          email,
          name: profile.data.name,
          googleId: profile.data.sub,
          passwordHash: null,
          role: 'CONSUMER',
        },
      });
    });
    const token = app.jwt.sign({ sub: user.id, role: user.role });
    return reply.send({
      token,
      expiresIn: env.TOKEN_MINUTES * 60,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw error(409, 'This Google account is already linked to another user');
    }
    throw err;
  }
});

app.get('/auth/me', { preHandler: [app.authenticate] }, async (request) => {
  const user = await loadUser(request);
  const org = user.organizationId ? await prisma.organization.findUnique({ where: { id: user.organizationId } }) : null;
  return { id: user.id, email: user.email, name: user.name, role: user.role, subRole: user.subRole,
    organization: org ? { id: org.id, name: org.name, kind: org.kind, approved: org.approved } : null };
});

app.post('/organizations', { preHandler: [app.authenticate] }, async (request, reply) => {
  const actor = await requireRegulator(request);
  const body = parse(z.object({ name: z.string().trim().min(2).max(160), kind: z.enum(orgKinds),
    licenseNumber: z.string().trim().min(2).max(100), adminEmail: emailSchema,
    adminPassword: strongPassword }), request.body);
  try {
    const organization = await prisma.organization.create({ data: {
      name: body.name, kind: body.kind, licenseNumber: body.licenseNumber,
      users: { create: { email: body.adminEmail.toLowerCase(), passwordHash: await passwordHash(body.adminPassword), role: 'ORGANIZATION', subRole: 'ORG_ADMIN' } },
    }, include: { users: { select: { id: true, email: true } } } });
    if (fabricEnabled()) {
      await submitFabricTransaction(
        'registerOrganization',
        'REGULATOR',
        JSON.stringify({
          organizationId: organization.id,
          name: organization.name,
          kind: organization.kind,
          ledgerMspId: organization.kind === 'MANUFACTURER' ? 'Org1MSP' : 'Org2MSP',
        }),
      );
      await submitFabricTransaction(
        'approveOrganization',
        'REGULATOR',
        organization.id,
      );
    }
    return reply.code(201).send({ id: organization.id, name: organization.name, kind: organization.kind,
      approved: organization.approved, account: organization.users[0] });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw error(409, 'Email or license is already registered');
    throw err;
  }
});

app.post('/organizations/:organizationId/approve', { preHandler: [app.authenticate] }, async (request) => {
  await requireRegulator(request);
  const { organizationId } = parse(z.object({ organizationId: idSchema }), request.params);
  const updated = await prisma.organization.update({ where: { id: organizationId }, data: { approved: true } }).catch(() => null);
  if (!updated) throw error(404, 'Organization not found');
  if (fabricEnabled()) {
    await submitFabricTransaction(
      'approveOrganization',
      'REGULATOR',
      organizationId,
    );
  }
  return { id: updated.id, approved: updated.approved };
});

app.get('/organizations', { preHandler: [app.authenticate] }, async (request) => {
  await requireRegulator(request);
  return prisma.organization.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, approved: true, licenseNumber: true } });
});

app.get('/organizations/active', { preHandler: [app.authenticate] }, async (request) => {
  const { org } = await loadOrganization(request);
  return prisma.organization.findMany({ where: { approved: true, id: { not: org.id } },
    orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } });
});

app.get('/admin/organizations/:organizationId/users', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { organizationId } = parse(z.object({ organizationId: idSchema }), request.params);
  if (organizationId !== org.id) throw error(403, 'Organization access denied');
  requireOrganizationAdmin(user);
  return prisma.user.findMany({
    where: { organizationId: org.id, role: 'ORGANIZATION' },
    orderBy: [{ createdAt: 'asc' }, { email: 'asc' }],
    select: { id: true, name: true, email: true, subRole: true, active: true },
  });
});

app.patch('/admin/organizations/:organizationId', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { organizationId } = parse(z.object({ organizationId: idSchema }), request.params);
  if (organizationId !== org.id) throw error(403, 'Organization access denied');
  requireOrganizationAdmin(user);
  const { name } = parse(z.object({ name: z.string().trim().min(2).max(160) }), request.body);
  return prisma.organization.update({
    where: { id: org.id },
    data: { name },
    select: { id: true, name: true, kind: true, approved: true },
  });
});

app.post('/admin/organizations/:organizationId/users', { preHandler: [app.authenticate] }, async (request, reply) => {
  const { user, org } = await loadOrganization(request);
  const { organizationId } = parse(z.object({ organizationId: idSchema }), request.params);
  if (organizationId !== org.id) throw error(403, 'Organization access denied');
  requireOrganizationAdmin(user);
  const body = parse(z.object({
    email: emailSchema,
    name: z.string().trim().min(1).max(160),
    subRole: z.enum(memberSubRoles),
  }), request.body);
  const temporaryPassword = randomBytes(24).toString('base64url');
  try {
    const member = await prisma.user.create({
      data: {
        email: body.email.toLowerCase(),
        name: body.name,
        passwordHash: await passwordHash(temporaryPassword),
        role: 'ORGANIZATION',
        subRole: body.subRole,
        organizationId: org.id,
      },
      select: { id: true, name: true, email: true, subRole: true, active: true },
    });
    return reply.code(201).send({ ...member, temporaryPassword });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw error(409, 'Email is already registered');
    }
    throw err;
  }
});

app.patch('/admin/organizations/:organizationId/users/:userId', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { organizationId, userId } = parse(z.object({ organizationId: idSchema, userId: idSchema }), request.params);
  if (organizationId !== org.id) throw error(403, 'Organization access denied');
  const target = await prisma.user.findFirst({ where: { id: userId, organizationId: org.id, role: 'ORGANIZATION' } });
  if (!target) throw error(404, 'Organization member not found');
  requireOrganizationAdmin(user);
  const { subRole } = parse(z.object({ subRole: z.enum(organizationSubRoles) }), request.body);
  try {
    return await prisma.$transaction(async tx => {
      if (target.active && target.subRole === 'ORG_ADMIN' && subRole !== 'ORG_ADMIN') {
        const adminCount = await tx.user.count({ where: { organizationId: org.id, role: 'ORGANIZATION', subRole: 'ORG_ADMIN', active: true } });
        if (adminCount <= 1) throw error(409, 'An organization must have at least one active Org Admin');
      }
      return tx.user.update({
        where: { id: target.id },
        data: { subRole },
        select: { id: true, name: true, email: true, subRole: true, active: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
      throw error(409, 'Concurrent team update; retry the request');
    }
    throw err;
  }
});

app.delete('/admin/organizations/:organizationId/users/:userId', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { organizationId, userId } = parse(z.object({ organizationId: idSchema, userId: idSchema }), request.params);
  if (organizationId !== org.id) throw error(403, 'Organization access denied');
  const target = await prisma.user.findFirst({ where: { id: userId, organizationId: org.id, role: 'ORGANIZATION' } });
  if (!target) throw error(404, 'Organization member not found');
  requireOrganizationAdmin(user);
  try {
    return await prisma.$transaction(async tx => {
      if (target.active && target.subRole === 'ORG_ADMIN') {
        const adminCount = await tx.user.count({ where: { organizationId: org.id, role: 'ORGANIZATION', subRole: 'ORG_ADMIN', active: true } });
        if (adminCount <= 1) throw error(409, 'An organization must have at least one active Org Admin');
      }
      await tx.user.delete({ where: { id: target.id } });
      return { id: target.id, removed: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') {
      throw error(409, 'Concurrent team update; retry the request');
    }
    throw err;
  }
});

app.get('/regulator/batches', { preHandler: [app.authenticate] }, async (request) => {
  await requireRegulator(request);
  const rows = await prisma.batch.findMany({ orderBy: { createdAt: 'desc' }, include: {
    manufacturer: { select: { name: true } }, currentHolder: { select: { name: true } },
    transfers: { where: { status: { in: ['CONFIRMED', 'PENDING'] } }, select: { status: true } },
  } });
  return rows.map(b => ({ id: b.id, medicineName: b.medicineName, batchNumber: b.batchNumber,
    expiryDate: b.expiryDate.toISOString().slice(0, 10), manufacturer: b.manufacturer.name,
    currentHolder: b.currentHolder.name, recalled: b.recalled,
    custodyCompleteness: custodyCompleteness(
      b.transfers.filter(transfer => transfer.status === 'CONFIRMED').length,
      b.transfers.filter(transfer => transfer.status === 'PENDING').length,
    ),
    pendingTransfers: b.transfers.filter(transfer => transfer.status === 'PENDING').length }));
});

app.get('/admin/dashboard', { preHandler: [app.authenticate] }, async (request) => {
  await requireRegulator(request);
  const now = new Date();
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const thirtyDaysFromToday = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000);

  const [totalBatches, batchesThisMonth, totalOrganizations, approvedOrganizations,
    pendingApprovals, activeRecallCount, transferCount, organizationGroups,
    batchesInWindow, recallRows, recentEvents, organizations, batches,
    recentTransfers, nearExpiryBatches] = await Promise.all([
    prisma.batch.count(),
    prisma.batch.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.organization.count(),
    prisma.organization.count({ where: { approved: true } }),
    prisma.organization.count({ where: { approved: false } }),
    prisma.batch.count({ where: { recalled: true } }),
    prisma.transfer.count(),
    prisma.organization.groupBy({ by: ['kind'], _count: { _all: true } }),
    prisma.batch.findMany({ where: { createdAt: { gte: ninetyDaysAgo } }, select: { createdAt: true } }),
    prisma.batch.findMany({ where: { recalled: true }, orderBy: { createdAt: 'desc' },
      include: {
        manufacturer: { select: { name: true } },
        recallAcknowledgments: { select: { status: true } },
      } }),
    prisma.auditEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 10, include: {
      actor: { select: { email: true } }, batch: { select: { batchNumber: true, medicineName: true } },
    } }),
    prisma.organization.findMany({ orderBy: { name: 'asc' }, select: {
      id: true, name: true, kind: true, approved: true, licenseNumber: true,
    } }),
    prisma.batch.findMany({ orderBy: { createdAt: 'desc' }, include: {
      manufacturer: { select: { name: true } }, currentHolder: { select: { name: true } },
      transfers: { where: { status: { in: ['CONFIRMED', 'PENDING'] } }, select: { status: true } },
    } }),
    prisma.transfer.findMany({ orderBy: { offeredAt: 'desc' }, take: 5, include: {
      batch: { select: { batchNumber: true, medicineName: true } },
      fromOrganization: { select: { name: true } }, toOrganization: { select: { name: true } },
    } }),
    prisma.batch.count({ where: { recalled: false, expiryDate: { gte: today, lte: thirtyDaysFromToday } } }),
  ]);

  const monthlyCounts = new Map<string, number>();
  for (const batch of batchesInWindow) {
    const month = batch.createdAt.toISOString().slice(0, 7);
    monthlyCounts.set(month, (monthlyCounts.get(month) ?? 0) + 1);
  }
  const batchFlow: { month: string; count: number }[] = [];
  const cursor = new Date(Date.UTC(ninetyDaysAgo.getUTCFullYear(), ninetyDaysAgo.getUTCMonth(), 1));
  while (cursor <= now) {
    const key = cursor.toISOString().slice(0, 7);
    batchFlow.push({ month: cursor.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }), count: monthlyCounts.get(key) ?? 0 });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  const alerts = [
    ...(activeRecallCount ? [{ type: 'recall', severity: 'warning', message: `${activeRecallCount} active recall${activeRecallCount === 1 ? '' : 's'} need review.` }] : []),
    ...(nearExpiryBatches ? [{ type: 'expiry', severity: 'warning', message: `${nearExpiryBatches} batch${nearExpiryBatches === 1 ? '' : 'es'} expire within 30 days.` }] : []),
    ...(pendingApprovals ? [{ type: 'approval', severity: 'info', message: `${pendingApprovals} organization${pendingApprovals === 1 ? '' : 's'} await approval.` }] : []),
  ];

  const activeBatches = batches.filter(batch => !batch.recalled);
  const batchCompleteness = (batch: typeof batches[number]) => custodyCompleteness(
    batch.transfers.filter(transfer => transfer.status === 'CONFIRMED').length,
    batch.transfers.filter(transfer => transfer.status === 'PENDING').length,
  );
  const averageCustodyCompleteness = activeBatches.length
    ? Math.round(activeBatches.reduce((sum, batch) => sum + batchCompleteness(batch), 0) / activeBatches.length)
    : null;

  return {
    kpis: { totalBatches, batchesThisMonth, totalOrganizations, approvedOrganizations,
      pendingApprovals, activeRecalls: activeRecallCount, transferRecords: transferCount },
    batchFlow,
    orgDistribution: organizationGroups.map(group => ({ kind: group.kind, count: group._count._all })),
    activeRecalls: recallRows.map(batch => ({ id: batch.id, batchNumber: batch.batchNumber,
      medicineName: batch.medicineName, manufacturer: batch.manufacturer.name,
      expiryDate: batch.expiryDate.toISOString().slice(0, 10), quantity: batch.quantity,
      reason: batch.recallReason,
      severity: batch.recallSeverity ?? 'CRITICAL',
      totalDownstream: batch.recallAcknowledgments.length,
      acknowledgedCount: batch.recallAcknowledgments.filter(item => item.status === 'ACKNOWLEDGED').length })),
    recentEvents: recentEvents.map(event => ({ id: event.id, type: event.eventType,
      actor: event.actor?.email ?? 'System', batchNumber: event.batch.batchNumber,
      medicineName: event.batch.medicineName, details: event.details, createdAt: event.createdAt })),
    custodyActivity: recentTransfers.map(transfer => ({ id: transfer.id,
      batchNumber: transfer.batch.batchNumber, medicineName: transfer.batch.medicineName,
      from: transfer.fromOrganization.name, to: transfer.toOrganization.name,
      status: transfer.status, offeredAt: transfer.offeredAt })),
    chainStatus: null,
    recallProgressAvailable: false,
    custodyCompletenessAvailable: true,
    averageCustodyCompleteness,
    alerts,
    organizations,
    batches: batches.map(batch => ({ id: batch.id, medicineName: batch.medicineName,
      batchNumber: batch.batchNumber, createdAt: batch.createdAt,
      expiryDate: batch.expiryDate.toISOString().slice(0, 10),
      manufacturer: batch.manufacturer.name, currentHolder: batch.currentHolder.name,
      recalled: batch.recalled, custodyCompleteness: batchCompleteness(batch),
      pendingTransfers: batch.transfers.filter(transfer => transfer.status === 'PENDING').length })),
  };
});

app.post('/batches', { preHandler: [app.authenticate] }, async (request, reply) => {
  const { user, org } = await loadOrganization(request);
  if (org.kind !== 'MANUFACTURER') throw error(403, 'Only manufacturers can register batches');
  requireOrganizationWrite(user);
  const body = parse(z.object({ medicineName: z.string().trim().min(1).max(160), strength: z.string().trim().min(1).max(80),
    batchNumber: z.string().trim().min(1).max(100), expiryDate: z.coerce.date(), quantity: z.number().int().positive(),
    commonUse: z.string().trim().optional(),
    genericName: z.string().trim().max(160).optional(),
    documentSha256: z.string().regex(/^[a-f\d]{64}$/i).optional() }), request.body);
  if (body.expiryDate < new Date(new Date().toISOString().slice(0, 10))) throw error(422, 'Expiry date must be today or later');
  const payload = {
    medicineName: body.medicineName,
    strength: body.strength,
    batchNumber: body.batchNumber,
    expiryDate: body.expiryDate.toISOString().slice(0, 10),
    quantity: body.quantity,
    commonUse: body.commonUse ?? null,
    genericName: body.genericName ?? null,
    documentSha256: body.documentSha256 ?? null,
  };
  const requestHash = registrationPayloadHash(payload);
  const suppliedKey = request.headers['idempotency-key'];
  if (Array.isArray(suppliedKey)) throw error(400, 'Provide one Idempotency-Key value');
  const idempotencyKey = suppliedKey?.trim() || `batch:${body.batchNumber.toLocaleLowerCase()}`;
  if (idempotencyKey.length > 128) throw error(400, 'Idempotency-Key cannot exceed 128 characters');
  const registrationKey = body.batchNumber.toLowerCase();

  let operation = await prisma.batchRegistrationOperation.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: org.id, idempotencyKey } },
  });
  if (operation && operation.requestHash !== requestHash) {
    throw error(409, 'Idempotency-Key was already used with a different batch registration');
  }
  if (!operation) {
    try {
      operation = await prisma.batchRegistrationOperation.create({
        data: {
          organizationId: org.id,
          idempotencyKey,
          registrationKey,
          requestHash,
          batchId: newRegistrationId(),
          status: 'PREPARED',
        },
      });
    } catch (cause) {
      if (!(cause instanceof Prisma.PrismaClientKnownRequestError) || cause.code !== 'P2002') throw cause;
      operation = await prisma.batchRegistrationOperation.findUnique({
        where: { organizationId_idempotencyKey: { organizationId: org.id, idempotencyKey } },
      }) ?? await prisma.batchRegistrationOperation.findUnique({
        where: { organizationId_registrationKey: { organizationId: org.id, registrationKey } },
      });
      if (!operation) throw cause;
      if (operation.requestHash !== requestHash) {
        throw error(409, operation.idempotencyKey === idempotencyKey
          ? 'Idempotency-Key was already used with a different batch registration'
          : 'Batch number is already reserved for different registration data');
      }
    }
  }

  const fabricBatchMatches = (candidate: {
    manufacturerId: string; medicineName: string; strength: string; batchNumber: string;
    expiryDate: string; quantity: number; commonUse?: string | null;
    genericName?: string | null; documentSha256?: string | null;
  }) => candidate.manufacturerId === org.id &&
    candidate.medicineName === payload.medicineName &&
    candidate.strength === payload.strength &&
    candidate.batchNumber === payload.batchNumber &&
    candidate.expiryDate === payload.expiryDate &&
    candidate.quantity === payload.quantity &&
    (candidate.commonUse ?? null) === payload.commonUse &&
    (candidate.genericName ?? null) === payload.genericName &&
    (candidate.documentSha256 ?? null) === payload.documentSha256;

  const findLedgerBatchById = async (batchId: string) => {
    try {
      return await evaluateFabricTransaction('getBatch', fabricIdentityForOrganization(org), batchId) as {
        batchId: string; medicineName: string; strength: string; batchNumber: string;
        expiryDate: string; quantity: number; commonUse?: string | null;
        genericName?: string | null; documentSha256?: string | null;
        manufacturerId: string; currentHolderId: string;
      };
    } catch (cause) {
      if (cause instanceof Error && cause.message.includes('Batch not found')) return null;
      throw cause;
    }
  };

  const findLedgerBatchByNumber = async () => {
    const candidates = await evaluateFabricTransaction(
      'getBatchByNumber',
      fabricIdentityForOrganization(org),
      payload.batchNumber,
    ) as Array<{
      batchId: string; medicineName: string; strength: string; batchNumber: string;
      expiryDate: string; quantity: number; commonUse?: string | null;
      genericName?: string | null; documentSha256?: string | null;
      manufacturerId: string; currentHolderId: string;
    }>;
    return candidates.find(candidate => candidate.manufacturerId === org.id) ?? null;
  };
  const registeredLedgerTransactionId = async (batchId: string) => {
    const history = await evaluateFabricTransaction(
      'getBatchHistory',
      fabricIdentityForOrganization(org),
      batchId,
    ) as Array<{ eventType: string; ledgerTxId?: string }>;
    return history.find(event => event.eventType === 'REGISTERED')?.ledgerTxId;
  };

  const saveCommittedMirror = async (
    ledgerBatch: NonNullable<Awaited<ReturnType<typeof findLedgerBatchById>>>,
    transactionId?: string,
    blockNumber?: string,
  ) => {
    let synchronizationPending = false;
    try {
      await prisma.batchRegistrationOperation.update({
        where: { id: operation.id },
        data: {
          batchId: ledgerBatch.batchId,
          status: 'COMMITTED',
          ...(transactionId ?? operation.transactionId
            ? { transactionId: transactionId ?? operation.transactionId }
            : {}),
          ...(blockNumber ? { blockNumber: BigInt(blockNumber) } : {}),
        },
      });
    } catch (cause) {
      synchronizationPending = true;
      request.log.warn({ cause, batchId: ledgerBatch.batchId }, 'Fabric registration committed but operation mirror update is pending');
    }
    try {
      await mirrorFabricBatch(prisma, ledgerBatch, transactionId);
    } catch (cause) {
      synchronizationPending = true;
      request.log.warn({ cause, batchId: ledgerBatch.batchId }, 'Fabric registration committed but batch mirror update is pending');
    }
    return synchronizationPending;
  };

  if (fabricEnabled()) {
    let ledgerBatch = await findLedgerBatchById(operation.batchId);
    if (ledgerBatch && !fabricBatchMatches(ledgerBatch)) {
      throw error(409, 'Idempotent batch ID conflicts with an existing Fabric registration');
    }
    if (!ledgerBatch) {
      ledgerBatch = await findLedgerBatchByNumber();
      if (ledgerBatch && !fabricBatchMatches(ledgerBatch)) {
        throw error(409, 'Batch number is already registered with different batch data');
      }
    }
    if (ledgerBatch) {
      const transactionId = operation.transactionId ?? await registeredLedgerTransactionId(ledgerBatch.batchId);
      const synchronizationPending = await saveCommittedMirror(
        ledgerBatch,
        transactionId,
        operation.blockNumber?.toString(),
      );
      return reply.code(200).send({
        id: ledgerBatch.batchId,
        medicineName: ledgerBatch.medicineName,
        batchNumber: ledgerBatch.batchNumber,
        expiryDate: ledgerBatch.expiryDate,
        quantity: ledgerBatch.quantity,
        commonUse: ledgerBatch.commonUse ?? null,
        genericName: ledgerBatch.genericName ?? null,
        duplicate: true,
        transaction: {
          ...(transactionId ? { transactionId } : {}),
          ...(operation.blockNumber ? { blockNumber: operation.blockNumber.toString() } : {}),
          status: synchronizationPending ? 'Synchronization pending' : 'Committed',
        },
      });
    }

    let fabricResult: Awaited<ReturnType<typeof submitFabricTransaction>>;
    try {
      fabricResult = await submitFabricTransaction(
        'registerBatch',
        fabricIdentityForOrganization(org),
        operation.batchId,
        JSON.stringify(payload),
      );
    } catch (cause) {
      try {
        ledgerBatch = await findLedgerBatchById(operation.batchId) ?? await findLedgerBatchByNumber();
      } catch {
        throw cause;
      }
      if (!ledgerBatch) throw cause;
      if (!fabricBatchMatches(ledgerBatch)) {
        throw error(409, 'Batch number is already registered with different batch data');
      }
      const transactionId = operation.transactionId ?? await registeredLedgerTransactionId(ledgerBatch.batchId);
      const synchronizationPending = await saveCommittedMirror(ledgerBatch, transactionId);
      return reply.code(200).send({
        id: ledgerBatch.batchId,
        medicineName: ledgerBatch.medicineName,
        batchNumber: ledgerBatch.batchNumber,
        expiryDate: ledgerBatch.expiryDate,
        quantity: ledgerBatch.quantity,
        duplicate: true,
        transaction: {
          status: synchronizationPending ? 'Synchronization pending' : 'Committed',
          ...(transactionId ? { transactionId } : {}),
        },
      });
    }

    ledgerBatch = await findLedgerBatchById(operation.batchId);
    if (!ledgerBatch || !fabricBatchMatches(ledgerBatch)) {
      throw Object.assign(new Error('Fabric commit succeeded but the registered batch could not be verified by read-back'), { statusCode: 503 });
    }
    const synchronizationPending = await saveCommittedMirror(
      ledgerBatch,
      fabricResult.transactionId,
      fabricResult.blockNumber,
    );
    return reply.code(201).send({
      id: ledgerBatch.batchId,
      medicineName: ledgerBatch.medicineName,
      batchNumber: ledgerBatch.batchNumber,
      expiryDate: ledgerBatch.expiryDate,
      quantity: ledgerBatch.quantity,
      commonUse: ledgerBatch.commonUse ?? null,
      genericName: ledgerBatch.genericName ?? null,
      duplicate: false,
      transaction: {
        transactionId: fabricResult.transactionId,
        blockNumber: fabricResult.blockNumber,
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    });
  }

  const existingBatch = await prisma.batch.findFirst({
    where: { manufacturerId: org.id, batchNumber: payload.batchNumber },
  });
  if (existingBatch) {
    const matches = existingBatch.medicineName === payload.medicineName &&
      existingBatch.strength === payload.strength &&
      existingBatch.expiryDate.toISOString().slice(0, 10) === payload.expiryDate &&
      existingBatch.quantity === payload.quantity &&
      existingBatch.commonUse === payload.commonUse &&
      existingBatch.genericName === payload.genericName &&
      existingBatch.documentSha256 === payload.documentSha256;
    if (!matches) throw error(409, 'Batch number is already registered with different batch data');
    return reply.code(200).send({ id: existingBatch.id, duplicate: true, transaction: { status: 'Submitted' } });
  }
  const created = await prisma.$transaction(async tx => {
    const batch = await tx.batch.create({ data: {
      id: operation.batchId,
      ...body,
      manufacturerId: org.id,
      currentHolderId: org.id,
    } });
    const auditEvent = await audit(tx, batch.id, user.id, 'REGISTERED', `Registered by ${org.name}`);
    return { batch, auditEvent };
  });
  await prisma.batchRegistrationOperation.update({
    where: { id: operation.id },
    data: { status: 'COMMITTED' },
  });
  anchorAuditEvent(created.auditEvent);
  return reply.code(201).send({ id: created.batch.id, medicineName: created.batch.medicineName,
    batchNumber: created.batch.batchNumber, expiryDate: created.batch.expiryDate.toISOString().slice(0, 10),
    quantity: created.batch.quantity, commonUse: created.batch.commonUse, genericName: created.batch.genericName,
    duplicate: false, transaction: { status: 'Submitted' } });
});

app.get('/batches', { preHandler: [app.authenticate] }, async (request) => {
  const { org } = await loadOrganization(request);
  if (fabricEnabled()) {
    const rows = await evaluateFabricTransaction(
      'getBatchesByHolder',
      fabricIdentityForOrganization(org),
      org.id,
    ) as Array<{ batchId: string; medicineName: string; batchNumber: string; expiryDate: string; quantity: number; manufacturerId: string }>;
    return Promise.all(rows.map(async b => {
      const manufacturer = await prisma.organization.findUnique({ where: { id: b.manufacturerId }, select: { name: true } });
      const transfers = await evaluateFabricTransaction(
        'getTransfersByBatch',
        fabricIdentityForOrganization(org),
        b.batchId,
      ) as Array<{ status: string }>;
      let recalled = false;
      try {
        await evaluateFabricTransaction('getRecall', fabricIdentityForOrganization(org), b.batchId);
        recalled = true;
      } catch {}
      return {
        id: b.batchId,
        medicineName: b.medicineName,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        manufacturer: manufacturer?.name ?? 'Recorded organization',
        quantity: b.quantity,
        recalled,
        custodyCompleteness: custodyCompleteness(
          transfers.filter(t => t.status === 'CONFIRMED').length,
          transfers.filter(t => t.status === 'PENDING').length,
        ),
        pendingTransfers: transfers.filter(t => t.status === 'PENDING').length,
      };
    }));
  }
  const rows = await prisma.batch.findMany({ where: { currentHolderId: org.id }, orderBy: { createdAt: 'desc' },
    include: {
      manufacturer: { select: { name: true } },
      transfers: { where: { status: { in: ['CONFIRMED', 'PENDING'] } }, select: { status: true } },
    } });
  return rows.map(b => ({ id: b.id, medicineName: b.medicineName, batchNumber: b.batchNumber,
    expiryDate: b.expiryDate.toISOString().slice(0, 10), manufacturer: b.manufacturer.name,
    quantity: b.quantity, recalled: b.recalled,
    custodyCompleteness: custodyCompleteness(
      b.transfers.filter(transfer => transfer.status === 'CONFIRMED').length,
      b.transfers.filter(transfer => transfer.status === 'PENDING').length,
    ),
    pendingTransfers: b.transfers.filter(transfer => transfer.status === 'PENDING').length }));
});

app.get('/batches/:batchId', { preHandler: [app.authenticate] }, async request => {
  const user = await loadUser(request);
  if (user.role !== 'REGULATOR' && user.role !== 'ORGANIZATION') {
    throw error(403, 'Regulator or organization account required');
  }
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  if (fabricEnabled()) {
    let identityName = 'REGULATOR';
    if (user.role === 'ORGANIZATION') {
      const { org } = await loadOrganization(request);
      identityName = fabricIdentityForOrganization(org);
    }
    let batch: {
      batchId: string; medicineName: string; batchNumber: string; expiryDate: string;
      manufacturerId: string; currentHolderId: string;
    };
    try {
      batch = await evaluateFabricTransaction(
        'getBatch',
        identityName,
        batchId,
      );
    } catch (err) {
      throw err instanceof Error && err.message.includes('Batch not found') ? error(404, 'Batch not found') : err;
    }
    if (user.role === 'ORGANIZATION') {
      const { org } = await loadOrganization(request);
      if (batch.manufacturerId !== org.id && batch.currentHolderId !== org.id) {
        const transfers = await evaluateFabricTransaction('getTransfersByBatch', fabricIdentityForOrganization(org), batchId) as Array<{ fromOrganizationId: string; toOrganizationId: string; status: string }>;
        if (!transfers.some(t => t.status === 'CONFIRMED' && (t.fromOrganizationId === org.id || t.toOrganizationId === org.id))) {
          throw error(403, 'Batch is outside your organization’s custody chain');
        }
      }
    }
    const [manufacturer, currentHolder] = await Promise.all([
      prisma.organization.findUnique({ where: { id: batch.manufacturerId }, select: { id: true, name: true, kind: true } }),
      prisma.organization.findUnique({ where: { id: batch.currentHolderId }, select: { id: true, name: true, kind: true } }),
    ]);
    const transfers = await evaluateFabricTransaction(
      'getTransfersByBatch',
      identityName,
      batchId,
    ) as Array<{ status: string }>;
    let recalled = false;
    try {
      await evaluateFabricTransaction('getRecall', identityName, batchId);
      recalled = true;
    } catch {}
    return {
      id: batch.batchId,
      medicineName: batch.medicineName,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      manufacturer,
      currentHolder,
      recalled,
      custodyCompleteness: custodyCompleteness(
        transfers.filter(t => t.status === 'CONFIRMED').length,
        transfers.filter(t => t.status === 'PENDING').length,
      ),
      pendingTransfers: transfers.filter(t => t.status === 'PENDING').length,
    };
  }
  const batch = await prisma.batch.findUnique({
    where: { id: batchId },
    include: {
      manufacturer: { select: { id: true, name: true, kind: true } },
      currentHolder: { select: { id: true, name: true, kind: true } },
      transfers: { where: { status: { in: ['CONFIRMED', 'PENDING'] } }, select: { status: true } },
    },
  });
  if (!batch) throw error(404, 'Batch not found');
  if (user.role === 'ORGANIZATION') {
    const { org } = await loadOrganization(request);
    const belongsToOrg = batch.manufacturerId === org.id ||
      batch.currentHolderId === org.id ||
      await prisma.transfer.findFirst({
        where: {
          batchId,
          status: 'CONFIRMED',
          OR: [{ fromOrganizationId: org.id }, { toOrganizationId: org.id }],
        },
        select: { id: true },
      }) !== null;
    if (!belongsToOrg) throw error(403, 'Batch is outside your organization’s custody chain');
  }
  const confirmedTransfers = batch.transfers.filter(transfer => transfer.status === 'CONFIRMED').length;
  const pendingTransfers = batch.transfers.filter(transfer => transfer.status === 'PENDING').length;
  return {
    id: batch.id,
    medicineName: batch.medicineName,
    batchNumber: batch.batchNumber,
    expiryDate: batch.expiryDate.toISOString().slice(0, 10),
    manufacturer: batch.manufacturer,
    currentHolder: batch.currentHolder,
    recalled: batch.recalled,
    custodyCompleteness: custodyCompleteness(confirmedTransfers, pendingTransfers),
    pendingTransfers,
  };
});

async function offerTransfer(request: FastifyRequest, reply: FastifyReply) {
  const { user, org } = await loadOrganization(request);
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  if (fabricEnabled()) {
    requireOrganizationWrite(user);
    const { recipientOrganizationId } = parse(
      z.object({ recipientOrganizationId: idSchema }),
      request.body,
    );
    const recipient = await prisma.organization.findUnique({ where: { id: recipientOrganizationId } });
    if (!recipient?.approved || recipient.id === org.id) {
      throw error(422, 'Recipient must be a different approved organization');
    }
    const fabricBatch = await evaluateFabricTransaction(
      'getBatch',
      fabricIdentityForOrganization(org),
      batchId,
    ) as {
      batchId: string; medicineName: string; strength: string; batchNumber: string;
      expiryDate: string; quantity: number; commonUse?: string | null;
      genericName?: string | null; documentSha256?: string | null;
      manufacturerId: string; currentHolderId: string;
    };
    if (fabricBatch.currentHolderId !== org.id) {
      throw error(403, 'Only the current holder can transfer this batch');
    }
    try {
      await evaluateFabricTransaction('getRecall', fabricIdentityForOrganization(org), batchId);
      throw error(409, 'Recalled batches cannot be transferred');
    } catch (cause) {
      if ((cause as { statusCode?: number }).statusCode === 409) throw cause;
      if (!(cause instanceof Error) || !cause.message.includes('Recall not found')) throw cause;
    }
    const transfers = await evaluateFabricTransaction(
      'getTransfersByBatch',
      fabricIdentityForOrganization(org),
      batchId,
    ) as Array<{ status: string }>;
    if (transfers.some(transfer => transfer.status === 'PENDING')) {
      throw error(409, 'Batch already has a pending transfer');
    }

    const transferId = randomUUID();
    const transferResult = await submitFabricTransaction(
      'offerTransfer',
      fabricIdentityForOrganization(org),
      transferId,
      batchId,
      JSON.stringify({ toOrganizationId: recipient.id }),
    );
    const transfer = transferResult as {
      transferId: string; batchId: string; fromOrganizationId: string;
      toOrganizationId: string; status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
      offeredAt: string; confirmedAt: string | null;
    };
    let synchronizationPending = false;
    try {
      await mirrorFabricBatch(prisma, fabricBatch);
      await prisma.$transaction(async tx => {
        await tx.transfer.upsert({
          where: { id: transfer.transferId },
          create: {
            id: transfer.transferId,
            batchId: transfer.batchId,
            fromOrganizationId: transfer.fromOrganizationId,
            toOrganizationId: transfer.toOrganizationId,
            status: transfer.status,
            offeredAt: fabricTimestamp(transfer.offeredAt),
            confirmedAt: transfer.confirmedAt ? fabricTimestamp(transfer.confirmedAt) : null,
          },
          update: {
            status: transfer.status,
            offeredAt: fabricTimestamp(transfer.offeredAt),
            confirmedAt: transfer.confirmedAt ? fabricTimestamp(transfer.confirmedAt) : null,
          },
        });
      });
    } catch (cause) {
      synchronizationPending = true;
      request.log.warn({ cause, transferId: transfer.transferId }, 'Fabric transfer committed but PostgreSQL mirror update is pending');
    }
    return reply.code(201).send({
      id: transfer.transferId,
      batchId,
      recipientOrganizationId: transfer.toOrganizationId,
      status: transfer.status,
      transaction: {
        transactionId: transferResult.transactionId,
        blockNumber: transferResult.blockNumber,
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    });
  }

  try {
    const eventId = randomUUID();
    const eventAt = new Date();
    const created = await prisma.$transaction(async tx => {
      const batch = await tx.batch.findUnique({ where: { id: batchId } });
      if (!batch) throw error(404, 'Batch not found');
      if (batch.currentHolderId !== org.id) throw error(403, 'Only the current holder can transfer this batch');
      requireOrganizationWrite(user);
      const { recipientOrganizationId } = parse(z.object({ recipientOrganizationId: idSchema }), request.body);
      if (batch.recalled) throw error(409, 'Recalled batches cannot be transferred');
      const recipient = await tx.organization.findUnique({ where: { id: recipientOrganizationId } });
      if (!recipient?.approved || recipient.id === org.id) throw error(422, 'Recipient must be a different approved organization');
      const pending = await tx.transfer.findFirst({ where: { batchId, status: 'PENDING' } });
      if (pending) throw error(409, 'Batch already has a pending transfer');
      const transfer = await tx.transfer.create({ data: { batchId, fromOrganizationId: org.id, toOrganizationId: recipient.id } });
      const auditEvent = await audit(tx, batchId, user.id, 'TRANSFER_OFFERED', `Transfer offered to ${recipient.name}`, eventId, eventAt);
      return { transfer, auditEvent };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    let fabricResult: Awaited<ReturnType<typeof submitFabricTransaction>> | null = null;
    if (fabricEnabled()) {
      const transfer = created.transfer;
      fabricResult = await submitFabricTransaction('offerTransfer', fabricIdentityForOrganization(org), transfer.id, batchId, JSON.stringify({
        fromOrganizationId: transfer.fromOrganizationId,
        toOrganizationId: transfer.toOrganizationId,
        offeredAt: transfer.offeredAt.toISOString(),
      }));
    }
    anchorAuditEvent(created.auditEvent);
    return reply.code(201).send({ id: created.transfer.id, batchId,
      recipientOrganizationId: created.transfer.toOrganizationId, status: created.transfer.status,
      transaction: fabricResult ? {
        transactionId: fabricResult.transactionId,
        status: 'Committed',
        blockNumber: fabricResult.blockNumber,
      } : { status: 'Submitted' } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(err.code)) {
      throw error(409, 'Batch already has a pending transfer');
    }
    throw err;
  }
}

app.post('/batches/:batchId/offer', { preHandler: [app.authenticate] }, offerTransfer);
// Kept while the workspace UI moves to the /offer endpoint in its next section.
app.post('/batches/:batchId/transfers', { preHandler: [app.authenticate] }, offerTransfer);

app.get('/transfers/incoming', { preHandler: [app.authenticate] }, async (request) => {
  const { org } = await loadOrganization(request);
  if (fabricEnabled()) {
    const transfers = await evaluateFabricTransaction(
      'getPendingTransfersByRecipient',
      fabricIdentityForOrganization(org),
      org.id,
    ) as Array<{ transferId: string; batchId: string; offeredAt: string; fromOrganizationId: string }>;
    return Promise.all(transfers.map(async transfer => {
      const batch = await evaluateFabricTransaction('getBatch', fabricIdentityForOrganization(org), transfer.batchId) as { batchNumber: string; medicineName: string };
      const fromOrganization = await prisma.organization.findUnique({ where: { id: transfer.fromOrganizationId }, select: { name: true, kind: true } });
      return {
        id: transfer.transferId,
        batchId: transfer.batchId,
        offeredAt: transfer.offeredAt,
        batch: { batchNumber: batch.batchNumber, medicineName: batch.medicineName },
        fromOrganization,
      };
    }));
  }
  return prisma.transfer.findMany({ where: { toOrganizationId: org.id, status: 'PENDING' }, orderBy: { offeredAt: 'asc' },
    select: { id: true, batchId: true, offeredAt: true,
      batch: { select: { batchNumber: true, medicineName: true } },
      fromOrganization: { select: { name: true, kind: true } } } });
});

async function confirmTransfer(transferId: string, user: User, org: Organization) {
  if (fabricEnabled()) {
    requireOrganizationWrite(user);
    const pending = await evaluateFabricTransaction(
      'getTransfer',
      fabricIdentityForOrganization(org),
      transferId,
    ) as {
      transferId: string; batchId: string; fromOrganizationId: string;
      toOrganizationId: string; status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
      offeredAt: string; confirmedAt: string | null;
    };
    if (pending.toOrganizationId !== org.id) throw error(404, 'Incoming transfer not found');
    let result: Awaited<ReturnType<typeof submitFabricTransaction>> | null = null;
    if (pending.status === 'PENDING') {
      result = await submitFabricTransaction(
        'confirmTransfer',
        fabricIdentityForOrganization(org),
        transferId,
        '{}',
      );
    } else if (pending.status !== 'CONFIRMED') {
      throw error(409, 'Transfer is no longer pending');
    }
    const confirmed = result
      ? await evaluateFabricTransaction(
        'getTransfer',
        fabricIdentityForOrganization(org),
        transferId,
      ) as typeof pending
      : pending;
    if (confirmed.status !== 'CONFIRMED') {
      throw Object.assign(new Error('Fabric transfer confirmation did not pass read-back verification'), { statusCode: 503 });
    }

    let synchronizationPending = false;
    try {
      const batch = await evaluateFabricTransaction(
        'getBatch',
        fabricIdentityForOrganization(org),
        pending.batchId,
      ) as {
        batchId: string; medicineName: string; strength: string; batchNumber: string;
        expiryDate: string; quantity: number; commonUse?: string | null;
        genericName?: string | null; documentSha256?: string | null;
        manufacturerId: string; currentHolderId: string;
      };
      await mirrorFabricBatch(prisma, batch);
      await prisma.transfer.upsert({
        where: { id: pending.transferId },
        create: {
          id: pending.transferId,
          batchId: pending.batchId,
          fromOrganizationId: pending.fromOrganizationId,
          toOrganizationId: pending.toOrganizationId,
          status: confirmed.status,
          offeredAt: fabricTimestamp(pending.offeredAt),
          confirmedAt: confirmed.confirmedAt ? fabricTimestamp(confirmed.confirmedAt) : null,
        },
        update: {
          status: confirmed.status,
          confirmedAt: confirmed.confirmedAt ? fabricTimestamp(confirmed.confirmedAt) : null,
        },
      });
    } catch (cause) {
      synchronizationPending = true;
      app.log.warn({ cause, transferId }, 'Fabric transfer confirmation committed but PostgreSQL mirror update is pending');
    }
    return {
      transferId,
      batchId: pending.batchId,
      status: 'CONFIRMED',
      transaction: {
        ...(result ? {
          transactionId: result.transactionId,
          blockNumber: result.blockNumber,
        } : {}),
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    };
  }

  try {
    requireOrganizationWrite(user);
    const eventId = randomUUID();
    const eventAt = new Date();
    const pending = await prisma.transfer.findUnique({ where: { id: transferId } });
    if (!pending || pending.toOrganizationId !== org.id) throw error(404, 'Incoming transfer not found');
    if (pending.status !== 'PENDING') throw error(409, 'Transfer is no longer pending');
    let fabricResult: Awaited<ReturnType<typeof submitFabricTransaction>> | null = null;
    if (fabricEnabled()) {
      fabricResult = await submitFabricTransaction(
        'confirmTransfer',
        fabricIdentityForOrganization(org),
        transferId,
        '{}',
      );
    }
    const confirmed = await prisma.$transaction(async tx => {
      const transfer = await tx.transfer.findUnique({ where: { id: transferId } });
      if (!transfer || transfer.toOrganizationId !== org.id) throw error(404, 'Incoming transfer not found');
      requireOrganizationWrite(user);
      const batch = await tx.batch.findUnique({ where: { id: transfer.batchId } });
      if (!batch || transfer.status !== 'PENDING' || batch.currentHolderId !== transfer.fromOrganizationId) throw error(409, 'Transfer is no longer valid');
      if (batch.recalled) throw error(409, 'Recalled batches cannot be confirmed');
      await tx.transfer.update({ where: { id: transfer.id }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
      await tx.batch.update({ where: { id: batch.id }, data: { currentHolderId: org.id } });
      const auditEvent = await audit(tx, batch.id, user.id, 'TRANSFER_CONFIRMED', `Transfer confirmed by ${org.name}`, eventId, eventAt);
      return { response: { transferId, batchId: batch.id, status: 'CONFIRMED' }, auditEvent };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    anchorAuditEvent(confirmed.auditEvent);
    return {
      ...confirmed.response,
      transaction: fabricResult ? {
        transactionId: fabricResult.transactionId,
        status: 'Committed',
        blockNumber: fabricResult.blockNumber,
      } : { status: 'Submitted' },
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') throw error(409, 'Concurrent transfer update; retry the request');
    throw err;
  }
}

app.post('/batches/:batchId/accept', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  if (fabricEnabled()) {
    const transfers = await evaluateFabricTransaction(
      'getTransfersByBatch',
      fabricIdentityForOrganization(org),
      batchId,
    ) as Array<{ transferId: string; toOrganizationId: string; status: string }>;
    const transfer = transfers.find(item => item.toOrganizationId === org.id && item.status === 'PENDING');
    if (!transfer) throw error(404, 'Incoming transfer not found');
    return confirmTransfer(transfer.transferId, user, org);
  }
  const transfer = await prisma.transfer.findFirst({ where: { batchId, status: 'PENDING' } });
  if (!transfer || transfer.toOrganizationId !== org.id) throw error(404, 'Incoming transfer not found');
  return confirmTransfer(transfer.id, user, org);
});

// Kept while the workspace UI moves to the batch-scoped route in its next section.
app.post('/transfers/:transferId/accept', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { transferId } = parse(z.object({ transferId: idSchema }), request.params);
  return confirmTransfer(transferId, user, org);
});

app.post('/batches/:batchId/reject', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  if (fabricEnabled()) {
    requireOrganizationWrite(user);
    const pending = await evaluateFabricTransaction(
      'getTransfersByBatch',
      fabricIdentityForOrganization(org),
      batchId,
    ) as Array<{
      transferId: string; batchId: string; fromOrganizationId: string;
      toOrganizationId: string; status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
      offeredAt: string; confirmedAt: string | null;
    }>;
    const transfer = pending.find(item => item.toOrganizationId === org.id && item.status === 'PENDING');
    if (!transfer) throw error(404, 'Incoming transfer not found');
    const fabricResult = await submitFabricTransaction(
      'rejectTransfer',
      fabricIdentityForOrganization(org),
      transfer.transferId,
      '{}',
    );
    const rejected = await evaluateFabricTransaction(
      'getTransfer',
      fabricIdentityForOrganization(org),
      transfer.transferId,
    ) as typeof transfer;
    if (rejected.status !== 'REJECTED') {
      throw Object.assign(new Error('Fabric transfer rejection did not pass read-back verification'), { statusCode: 503 });
    }

    let synchronizationPending = false;
    try {
      const batch = await evaluateFabricTransaction(
        'getBatch',
        fabricIdentityForOrganization(org),
        batchId,
      ) as {
        batchId: string; medicineName: string; strength: string; batchNumber: string;
        expiryDate: string; quantity: number; commonUse?: string | null;
        genericName?: string | null; documentSha256?: string | null;
        manufacturerId: string; currentHolderId: string;
      };
      await mirrorFabricBatch(prisma, batch);
      await prisma.transfer.upsert({
        where: { id: rejected.transferId },
        create: {
          id: rejected.transferId,
          batchId: rejected.batchId,
          fromOrganizationId: rejected.fromOrganizationId,
          toOrganizationId: rejected.toOrganizationId,
          status: rejected.status,
          offeredAt: fabricTimestamp(rejected.offeredAt),
          confirmedAt: rejected.confirmedAt ? fabricTimestamp(rejected.confirmedAt) : null,
        },
        update: { status: rejected.status },
      });
    } catch (cause) {
      synchronizationPending = true;
      request.log.warn({ cause, transferId: rejected.transferId }, 'Fabric transfer rejection committed but PostgreSQL mirror update is pending');
    }
    return {
      transferId: rejected.transferId,
      batchId,
      status: rejected.status,
      transaction: {
        transactionId: fabricResult.transactionId,
        blockNumber: fabricResult.blockNumber,
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    };
  }

  const eventId = randomUUID();
  const eventAt = new Date();
  const rejected = await prisma.$transaction(async tx => {
    const transfer = await tx.transfer.findFirst({ where: { batchId, status: 'PENDING' } });
    if (!transfer || transfer.toOrganizationId !== org.id) throw error(404, 'Incoming transfer not found');
    requireOrganizationWrite(user);
    await tx.transfer.update({ where: { id: transfer.id }, data: { status: 'REJECTED' } });
    const auditEvent = await audit(tx, batchId, user.id, 'TRANSFER_REJECTED', 'Transfer rejected by recipient', eventId, eventAt);
    return { transfer, auditEvent };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  let fabricResult: Awaited<ReturnType<typeof submitFabricTransaction>> | null = null;
  if (fabricEnabled()) {
    fabricResult = await submitFabricTransaction(
      'rejectTransfer',
      fabricIdentityForOrganization(org),
      rejected.transfer.id,
      '{}',
    );
  }
  anchorAuditEvent(rejected.auditEvent);
  return { transferId: rejected.transfer.id, batchId, status: 'REJECTED',
    transaction: fabricResult ? {
      transactionId: fabricResult.transactionId,
      status: 'Committed',
      blockNumber: fabricResult.blockNumber,
    } : { status: 'Submitted' } };
});

app.get('/batches/:batchId/transfers', { preHandler: [app.authenticate] }, async request => {
  const user = await loadUser(request);
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  if (fabricEnabled()) {
    let identityName = 'REGULATOR';
    if (user.role === 'ORGANIZATION') {
      const { org } = await loadOrganization(request);
      identityName = fabricIdentityForOrganization(org);
    }
    const transfers = await evaluateFabricTransaction(
      'getTransfersByBatch',
      identityName,
      batchId,
    ) as Array<{ transferId: string; status: string; offeredAt: string; confirmedAt: string | null; fromOrganizationId: string; toOrganizationId: string }>;
    return Promise.all(transfers.map(async transfer => {
      const [fromOrganization, toOrganization] = await Promise.all([
        prisma.organization.findUnique({ where: { id: transfer.fromOrganizationId }, select: { id: true, name: true, kind: true } }),
        prisma.organization.findUnique({ where: { id: transfer.toOrganizationId }, select: { id: true, name: true, kind: true } }),
      ]);
      return {
        id: transfer.transferId,
        status: transfer.status,
        offeredAt: transfer.offeredAt,
        confirmedAt: transfer.confirmedAt,
        fromOrganization,
        toOrganization,
      };
    }));
  }
  const batch = await prisma.batch.findUnique({ where: { id: batchId }, select: { id: true } });
  if (!batch) throw error(404, 'Batch not found');
  const where: Prisma.TransferWhereInput = { batchId };
  if (user.role !== 'REGULATOR') {
    const { org } = await loadOrganization(request);
    where.OR = [{ fromOrganizationId: org.id }, { toOrganizationId: org.id }];
  }
  return prisma.transfer.findMany({ where, orderBy: { offeredAt: 'asc' }, include: {
    fromOrganization: { select: { id: true, name: true, kind: true } },
    toOrganization: { select: { id: true, name: true, kind: true } },
  } });
});

async function createRecall(
  batchId: string,
  reason: string,
  severity: RecallSeverity,
  actor: User,
) {
  if (fabricEnabled()) {
    const fabricResult = await submitFabricTransaction(
      'initiateRecall',
      'REGULATOR',
      batchId,
      JSON.stringify({ reason, severity }),
    );
    const recall = await evaluateFabricTransaction('getRecall', 'REGULATOR', batchId) as {
      batchId: string; reason: string; severity: string;
    };
    if (recall.reason !== reason || recall.severity !== severity) {
      throw Object.assign(new Error('Fabric recall did not pass read-back verification'), { statusCode: 503 });
    }
    let synchronizationPending = false;
    try {
      await reconcileFabricMirrors(prisma, app.log);
    } catch (cause) {
      synchronizationPending = true;
      app.log.warn({ cause, batchId }, 'Fabric recall committed but PostgreSQL mirror update is pending');
    }
    return {
      id: batchId,
      recalled: true,
      transaction: {
        transactionId: fabricResult.transactionId,
        blockNumber: fabricResult.blockNumber,
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    };
  }

  const eventId = randomUUID();
  const eventAt = new Date();
  const result = await prisma.$transaction(async tx => {
    const batch = await tx.batch.findUnique({
      where: { id: batchId },
      include: {
        transfers: {
          where: { status: 'CONFIRMED' },
          select: { fromOrganizationId: true, toOrganizationId: true },
        },
      },
    });
    if (!batch) throw error(404, 'Batch not found');
    if (batch.recalled) throw error(409, 'Batch is already recalled');

    const organizationIds = new Set([
      batch.manufacturerId,
      batch.currentHolderId,
      ...batch.transfers.flatMap(transfer => [
        transfer.fromOrganizationId,
        transfer.toOrganizationId,
      ]),
    ]);

    const updated = await tx.batch.update({
      where: { id: batchId },
      data: { recalled: true, recallReason: reason, recallSeverity: severity },
    });
    await tx.recallAcknowledgment.createMany({
      data: [...organizationIds].map(orgId => ({ recallId: batchId, orgId })),
    });
    const auditEvent = await audit(tx, batchId, actor.id, 'RECALLED', reason, eventId, eventAt);
    return { batch: updated, auditEvent };
  });
  anchorAuditEvent(result.auditEvent);
  return { id: result.batch.id, recalled: result.batch.recalled,
    transaction: { status: 'Submitted' } };
}

app.post('/recalls', { preHandler: [app.authenticate] }, async request => {
  const actor = await requireRegulator(request);
  const { batchId, reason, severity } = parse(z.object({
    batchId: idSchema,
    reason: z.string().trim().min(4).max(2000),
    severity: z.nativeEnum(RecallSeverity).default('CRITICAL'),
  }), request.body);
  return createRecall(batchId, reason, severity, actor);
});

app.post('/batches/:batchId/recall', { preHandler: [app.authenticate] }, async request => {
  const actor = await requireRegulator(request);
  const { batchId } = parse(z.object({ batchId: idSchema }), request.params);
  const { reason, severity } = parse(z.object({
    reason: z.string().trim().min(4).max(2000),
    severity: z.nativeEnum(RecallSeverity).default('CRITICAL'),
  }), request.body);
  return createRecall(batchId, reason, severity, actor);
});

app.get('/recalls/active', { preHandler: [app.authenticate] }, async request => {
  const { org } = await loadOrganization(request);
  if (fabricEnabled()) {
    const acknowledgments = await evaluateFabricTransaction(
      'getRecallAcknowledgmentsByOrganization',
      fabricIdentityForOrganization(org),
      org.id,
    ) as Array<{ batchId: string; status: 'PENDING' | 'ACKNOWLEDGED'; acknowledgedAt: string | null }>;
    return Promise.all(acknowledgments.map(async acknowledgment => {
      const recall = await evaluateFabricTransaction(
        'getRecall',
        fabricIdentityForOrganization(org),
        acknowledgment.batchId,
      ) as { batchId: string; reason: string; severity: string };
      const batch = await prisma.batch.findUnique({
        where: { id: acknowledgment.batchId },
        select: { batchNumber: true, medicineName: true },
      });
      return {
        id: acknowledgment.batchId,
        batchNumber: batch?.batchNumber ?? '',
        medicineName: batch?.medicineName ?? '',
        reason: recall.reason,
        severity: recall.severity,
        status: acknowledgment.status,
        acknowledgedAt: acknowledgment.acknowledgedAt,
      };
    }));
  }
  const acknowledgments = await prisma.recallAcknowledgment.findMany({
    where: { orgId: org.id, recall: { recalled: true } },
    orderBy: { createdAt: 'desc' },
    select: {
      recallId: true,
      status: true,
      acknowledgedAt: true,
      recall: {
        select: {
          batchNumber: true,
          medicineName: true,
          recallReason: true,
          recallSeverity: true,
        },
      },
    },
  });
  return acknowledgments.map(item => ({
    id: item.recallId,
    batchNumber: item.recall.batchNumber,
    medicineName: item.recall.medicineName,
    reason: item.recall.recallReason,
    severity: item.recall.recallSeverity ?? 'CRITICAL',
    status: item.status,
    acknowledgedAt: item.acknowledgedAt,
  }));
});

app.get('/recalls/:recallId', { preHandler: [app.authenticate] }, async request => {
  const user = await loadUser(request);
  const { recallId } = parse(z.object({ recallId: idSchema }), request.params);
  if (fabricEnabled()) {
    let identityName = 'REGULATOR';
    if (user.role === 'ORGANIZATION') {
      const { org } = await loadOrganization(request);
      identityName = fabricIdentityForOrganization(org);
    }
    let recall: { batchId: string; reason: string; severity: string };
    try {
      recall = await evaluateFabricTransaction('getRecall', identityName, recallId);
    } catch (err) {
      throw err instanceof Error && err.message.includes('Recall not found') ? error(404, 'Recall not found') : err;
    }
    const batch = await prisma.batch.findUnique({
      where: { id: recallId },
      select: { medicineName: true, batchNumber: true },
    });
    let acknowledgments: Array<{ batchId: string; organizationId: string; status: string; acknowledgedAt: string | null }> = [];
    if (user.role === 'ORGANIZATION' && user.organizationId) {
      acknowledgments = await evaluateFabricTransaction(
        'getRecallAcknowledgmentsByOrganization',
        identityName,
        user.organizationId,
      ) as Array<{ batchId: string; organizationId: string; status: string; acknowledgedAt: string | null }>;
      if (!acknowledgments.some(item => item.batchId === recallId)) {
        throw error(403, 'Recall is not in your organization’s custody chain');
      }
    }
    return {
      id: recall.batchId,
      medicineName: batch?.medicineName ?? '',
      batchNumber: batch?.batchNumber ?? '',
      reason: recall.reason,
      severity: recall.severity,
      acknowledgments: acknowledgments.filter(item => item.batchId === recallId),
    };
  }
  const recall = await prisma.batch.findUnique({
    where: { id: recallId },
    select: {
      id: true,
      recalled: true,
      recallReason: true,
      recallSeverity: true,
      medicineName: true,
      batchNumber: true,
      recallAcknowledgments: {
        orderBy: { createdAt: 'asc' },
        include: { organization: { select: { id: true, name: true, kind: true } } },
      },
    },
  });
  if (!recall?.recalled) throw error(404, 'Recall not found');
  if (user.role === 'ORGANIZATION' &&
      !recall.recallAcknowledgments.some(item => item.orgId === user.organizationId)) {
    throw error(403, 'Recall is not in your organization’s custody chain');
  }
  if (user.role !== 'REGULATOR' && user.role !== 'ORGANIZATION') {
    throw error(403, 'Regulator or organization account required');
  }
  return {
    id: recall.id,
    medicineName: recall.medicineName,
    batchNumber: recall.batchNumber,
    reason: recall.recallReason,
    severity: recall.recallSeverity ?? 'CRITICAL',
    acknowledgments: recall.recallAcknowledgments.map(item => ({
      orgId: item.orgId,
      organization: item.organization,
      status: item.status,
      acknowledgedAt: item.acknowledgedAt,
    })),
  };
});

app.post('/recalls/:recallId/acknowledge', { preHandler: [app.authenticate] }, async request => {
  const { user, org } = await loadOrganization(request);
  const { recallId } = parse(z.object({ recallId: idSchema }), request.params);
  if (fabricEnabled()) {
    requireOrganizationWrite(user);
    const acknowledgments = await evaluateFabricTransaction(
      'getRecallAcknowledgmentsByOrganization',
      fabricIdentityForOrganization(org),
      org.id,
    ) as Array<{ batchId: string; organizationId: string; status: 'PENDING' | 'ACKNOWLEDGED'; acknowledgedAt: string | null }>;
    const acknowledgment = acknowledgments.find(item => item.batchId === recallId);
    if (!acknowledgment) throw error(404, 'Pending recall acknowledgment not found for this organization');

    let fabricResult: Awaited<ReturnType<typeof submitFabricTransaction>> | null = null;
    if (acknowledgment.status === 'PENDING') {
      fabricResult = await submitFabricTransaction(
        'acknowledgeRecall',
        fabricIdentityForOrganization(org),
        recallId,
        '{}',
      );
    }
    const verifiedAcknowledgments = await evaluateFabricTransaction(
      'getRecallAcknowledgmentsByOrganization',
      fabricIdentityForOrganization(org),
      org.id,
    ) as typeof acknowledgments;
    const verified = verifiedAcknowledgments.find(item => item.batchId === recallId);
    if (!verified || verified.status !== 'ACKNOWLEDGED') {
      throw Object.assign(new Error('Fabric recall acknowledgment did not pass read-back verification'), { statusCode: 503 });
    }

    let synchronizationPending = false;
    try {
      await reconcileFabricMirrors(prisma, app.log);
    } catch (cause) {
      synchronizationPending = true;
      app.log.warn({ cause, recallId }, 'Fabric recall acknowledgment committed but PostgreSQL mirror update is pending');
    }
    return {
      id: recallId,
      orgId: org.id,
      status: verified.status,
      acknowledgedAt: verified.acknowledgedAt,
      transaction: {
        ...(fabricResult ? {
          transactionId: fabricResult.transactionId,
          blockNumber: fabricResult.blockNumber,
        } : {}),
        status: synchronizationPending ? 'Synchronization pending' : 'Committed',
      },
    };
  }

  const eventId = randomUUID();
  const eventAt = new Date();
  const result = await prisma.$transaction(async tx => {
    const acknowledgment = await tx.recallAcknowledgment.findFirst({
      where: { recallId, orgId: org.id, status: 'PENDING' },
    });
    if (!acknowledgment) {
      throw error(404, 'Pending recall acknowledgment not found for this organization');
    }
    requireOrganizationWrite(user);
    const updated = await tx.recallAcknowledgment.update({
      where: { id: acknowledgment.id },
      data: { status: 'ACKNOWLEDGED', acknowledgedAt: new Date() },
      include: { organization: { select: { id: true, name: true } } },
    });
    const auditEvent = await audit(
      tx,
      recallId,
      user.id,
      'RECALL_ACKNOWLEDGED',
      `${org.name} acknowledged the recall`,
      eventId,
      eventAt,
    );
    return { acknowledgment: updated, auditEvent };
  });
  anchorAuditEvent(result.auditEvent);
  return {
    ...result.acknowledgment,
    transaction: { status: 'Submitted' },
  };
});

app.get('/medicine-info/:name', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async request => {
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(160) }), request.params);
  const key = name.toLocaleLowerCase();
  const cached = medicineInfoCache.get(key);
  if (cached && Date.now() - cached.timestamp < medicineInfoCacheTtl) return cached.data;

  const fallback: MedicineInfo = { title: name, extract: null, url: null };
  let data = fallback;
  try {
    const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`, {
      headers: { 'User-Agent': 'SANGAM-Tracker/1.0' },
      signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) {
      const summary: unknown = await response.json();
      const parsed = z.object({
        title: z.string().optional(),
        extract: z.string().nullable().optional(),
        content_urls: z.object({
          desktop: z.object({ page: z.string().url().optional() }).optional(),
          mobile: z.object({ page: z.string().url().optional() }).optional(),
        }).optional(),
      }).safeParse(summary);
      if (parsed.success) {
        data = {
          title: parsed.data.title?.trim() || name,
          extract: parsed.data.extract?.trim() || null,
          url: parsed.data.content_urls?.desktop?.page ?? parsed.data.content_urls?.mobile?.page ?? null,
        };
      }
    }
  } catch (err) {
    request.log.warn({ err, name }, 'Wikipedia medicine summary lookup failed');
  }

  if (medicineInfoCache.size >= 500) {
    const oldestKey = medicineInfoCache.keys().next().value;
    if (oldestKey) medicineInfoCache.delete(oldestKey);
  }
  medicineInfoCache.set(key, { data, timestamp: Date.now() });
  return data;
});

app.get('/verify/:batchId', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
  const { batchId: identifier } = parse(z.object({
    batchId: z.string().trim().min(2).max(200).regex(/^[A-Za-z0-9._:/|\- ]+$/),
  }), request.params);
  const isUuid = z.string().uuid().safeParse(identifier).success;
  const matches = await prisma.batch.findMany({
    where: {
      OR: [
        ...(isUuid ? [{ id: identifier }] : []),
        { batchNumber: { equals: identifier, mode: 'insensitive' } },
        { medicineId: { equals: identifier, mode: 'insensitive' } },
        { qrCodeValue: { equals: identifier, mode: 'insensitive' } },
      ],
    },
    include: {
      manufacturer: { select: { name: true, address: true, licenseNumber: true, countryOfOrigin: true } },
      currentHolder: { select: { name: true } },
      medicineMaster: {
        select: { medicineId: true, genericName: true, marketingAuthorization: true, description: true },
      },
      auditEvents: { orderBy: { createdAt: 'asc' }, select: {
        id: true, batchId: true, actorUserId: true, eventType: true, details: true,
        createdAt: true, eventHash: true,
      } },
    },
    take: 2,
  });
  if (matches.length > 1) {
    return {
      status: 'AMBIGUOUS_IDENTIFIER',
      message: 'More than one registered batch matches this identifier. Enter the complete batch number or scan its QR code.',
    };
  }
  const batch = matches[0];
  if (!batch) {
    return { status: 'INVALID_IDENTIFIER', message: 'No registered batch matches this identifier.' };
  }

  type LedgerBatch = {
    medicineName: string;
    strength: string;
    commonUse?: string | null;
    genericName?: string | null;
    batchNumber: string;
    expiryDate: string;
    manufacturerId: string;
    currentHolderId: string;
  };
  let ledgerStatus: 'MATCHED' | 'NOT_FOUND' | 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'MISMATCH' =
    'NOT_CONFIGURED';
  let ledgerBatch: LedgerBatch | null = null;
  let fabricEvents: Array<{
    eventType: string;
    details: string;
    recordedAt: string;
    eventHash?: string;
  }> = [];
  let ledgerRecall = false;

  if (fabricEnabled()) {
    try {
      ledgerBatch = await evaluateFabricTransaction('getBatch', 'default', batch.id);
      if (!ledgerBatch) {
        throw new Error('Fabric returned an empty batch record');
      }
      const ledgerExpiry = ledgerBatch.expiryDate.slice(0, 10);
      const databaseExpiry = batch.expiryDate.toISOString().slice(0, 10);
      const matchesDatabase =
        ledgerBatch.medicineName === batch.medicineName &&
        ledgerBatch.strength === batch.strength &&
        ledgerBatch.batchNumber.toLowerCase() === batch.batchNumber.toLowerCase() &&
        ledgerExpiry === databaseExpiry &&
        ledgerBatch.manufacturerId === batch.manufacturerId &&
        ledgerBatch.currentHolderId === batch.currentHolderId;
      ledgerStatus = matchesDatabase ? 'MATCHED' : 'MISMATCH';

      if (matchesDatabase) {
        fabricEvents = await evaluateFabricTransaction(
          'getBatchHistory',
          'default',
          batch.id,
        );
        try {
          await evaluateFabricTransaction('getRecall', 'default', batch.id);
          ledgerRecall = true;
        } catch (err) {
          if (!(err instanceof Error) || !err.message.includes('Recall not found')) {
            ledgerStatus = 'UNAVAILABLE';
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('Batch not found')) {
        ledgerStatus = 'NOT_FOUND';
      } else if (batch.isDemoRecord) {
        ledgerStatus = 'UNAVAILABLE';
      } else {
        throw err;
      }
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const expiryDate = batch.expiryDate.toISOString().slice(0, 10);
  const recalled = batch.recalled || ledgerRecall;
  const expired = expiryDate < today;
  const status = recalled
    ? 'RECALLED'
    : ledgerStatus === 'MISMATCH'
      ? 'SUSPICIOUS'
      : expired
        ? 'EXPIRED'
        : 'RECORDED';

  const relevantEvents = batch.auditEvents.filter(event =>
    ['REGISTERED', 'TRANSFER_ACCEPTED', 'TRANSFER_CONFIRMED', 'RECALLED'].includes(event.eventType),
  );
  const custodyHistory = fabricEvents.length
    ? fabricEvents.map(event => ({
      event: event.eventType,
      details: event.details,
      at: fabricTimestamp(event.recordedAt).toISOString(),
      chainStatus: event.eventHash ? 'VERIFIED' : 'PENDING',
    }))
    : relevantEvents.map(event => ({
      event: event.eventType,
      details: event.details,
      at: event.createdAt,
      chainStatus: event.eventHash && hashAuditEvent(event) !== event.eventHash
        ? 'INTEGRITY_MISMATCH'
        : 'PENDING',
    }));

  const notice = batch.isDemoRecord
    ? ledgerStatus === 'MATCHED'
      ? 'Demonstration record loaded from Neon and matched with its Fabric batch record. This demo does not prove the physical medicine pack is genuine.'
      : `Demonstration record loaded from Neon. Fabric status: ${ledgerStatus.toLowerCase().replaceAll('_', ' ')}. This demo does not prove the physical medicine pack is genuine.`
    : ledgerStatus === 'MATCHED'
      ? 'Neon batch details match the Fabric record. This database and ledger check does not prove the physical medicine pack is genuine.'
      : `A Neon registry record was found, but Fabric status is ${ledgerStatus.toLowerCase().replaceAll('_', ' ')}. Do not treat this as blockchain-verified.`;

  return {
    status,
    isDemoRecord: batch.isDemoRecord,
    recordSource: batch.isDemoRecord ? 'Neon demonstration database' : 'Neon registered medicine database',
    ledgerStatus,
    medicineName: batch.medicineName,
    strength: batch.strength,
    commonUse: batch.commonUse,
    genericName: batch.genericName || batch.medicineMaster?.genericName || null,
    medicineId: batch.medicineId || batch.medicineMaster?.medicineId || null,
    batchNumber: batch.batchNumber,
    expiryDate,
    manufacturingDate: batch.manufacturingDate?.toISOString().slice(0, 10) ?? null,
    manufacturer: batch.manufacturer.name,
    manufacturerAddress: batch.manufacturer.address,
    manufacturerLicense: batch.manufacturer.licenseNumber,
    manufacturingCountry: batch.countryOfOrigin || batch.manufacturer.countryOfOrigin,
    marketingAuthorization: batch.marketingAuthorization || batch.medicineMaster?.marketingAuthorization || null,
    composition: batch.composition || null,
    dosageForm: batch.dosageForm || null,
    category: batch.category || null,
    currentHolder: batch.currentHolder.name,
    recalled,
    recallReason: batch.recallReason,
    custodyHistory,
    notice,
  };
});

app.addHook('onClose', async () => {
  if (fabricReconciliationTimer) clearInterval(fabricReconciliationTimer);
  await prisma.$disconnect();
  const { closeFabricGateway } = await import('./fabric.js');
  await closeFabricGateway();
});
let fabricReconciliationTimer: NodeJS.Timeout | undefined;
try {
  await app.listen({ port: env.PORT, host: env.HOST });
  if (fabricEnabled()) {
    let running = false;
    const reconcile = async () => {
      if (running) return;
      running = true;
      try {
        const result = await reconcileFabricMirrors(prisma, app.log);
        app.log.info({ result }, 'Fabric mirror reconciliation completed');
      } catch (cause) {
        app.log.warn({ cause }, 'Fabric mirror reconciliation will retry');
      } finally {
        running = false;
      }
    };
    void reconcile();
    fabricReconciliationTimer = setInterval(() => void reconcile(), 60_000);
    fabricReconciliationTimer.unref();
  }
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
