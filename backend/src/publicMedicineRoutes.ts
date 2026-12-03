import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { evaluateFabricTransaction, fabricEnabled } from './fabric.js';
import { hashAuditEvent } from './blockchain.js';

const IDENTIFIER_REGEX = /^[A-Za-z0-9._:/|\- ]{2,200}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type CachedInfo = {
  payload: unknown;
  cachedAt: number;
};

const infoCache = new Map<string, CachedInfo>();
const INFO_CACHE_TTL_MS = 30 * 60 * 1000;

function parseIdentifierInput(rawInput: string) {
  const trimmed = rawInput.trim();
  if (!IDENTIFIER_REGEX.test(trimmed)) {
    throw Object.assign(new Error('Invalid identifier format. Use letters, numbers, hyphens, or a valid QR payload.'), { statusCode: 400 });
  }

  // Handle URL QR payloads such as https://.../verify/MED-IN-AMX-001 or ?batch=...
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const qBatch = url.searchParams.get('batch') || url.searchParams.get('id');
      if (qBatch && IDENTIFIER_REGEX.test(qBatch.trim())) {
        return { lookupKey: qBatch.trim(), qrBatchHint: null, isQrStructured: true };
      }
      const lastSeg = url.pathname.split('/').filter(Boolean).pop();
      if (lastSeg && IDENTIFIER_REGEX.test(lastSeg)) {
        return { lookupKey: lastSeg, qrBatchHint: null, isQrStructured: true };
      }
    } catch {
      throw Object.assign(new Error('Malformed QR URL identifier.'), { statusCode: 400 });
    }
  }

  // Handle ANATA|v1|<serial>|<batchId>|<mfg>|<sig>
  if (trimmed.startsWith('ANATA|')) {
    const parts = trimmed.split('|');
    if (parts.length >= 4 && parts[3]) {
      return { lookupKey: parts[3].trim(), qrBatchHint: parts[2]?.trim() || null, isQrStructured: true };
    }
    throw Object.assign(new Error('Malformed ANATA QR code structure.'), { statusCode: 400 });
  }

  // Handle MED-ID|BATCH-NO format
  if (trimmed.includes('|')) {
    const [first, second] = trimmed.split('|').map(s => s.trim());
    if (!first) throw Object.assign(new Error('Malformed QR payload.'), { statusCode: 400 });
    return { lookupKey: first, qrBatchHint: second || null, isQrStructured: true };
  }

  return { lookupKey: trimmed, qrBatchHint: null, isQrStructured: false };
}

function extractSection(fullText: string, headings: string[]): string | null {
  if (!fullText) return null;
  for (const heading of headings) {
    const regex = new RegExp(`==+\\s*${heading}\\s*==+\\s*\\n([\\s\\S]*?)(?=\\n==+[^=]|$)`, 'i');
    const match = fullText.match(regex);
    if (match && match[1]) {
      const cleaned = match[1]
        .replace(/={2,}[^=\n]+={2,}/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (cleaned.length > 20) {
        return cleaned.slice(0, 900) + (cleaned.length > 900 ? '…' : '');
      }
    }
  }
  return null;
}

const INDIAN_REGULATIONS = [
  {
    id: 'dca-1940',
    name: 'Drugs and Cosmetics Act, 1940',
    authority: 'Ministry of Health & Family Welfare (MoHFW), Government of India',
    summary: 'The foundational statute regulating the import, manufacture, distribution, and sale of drugs and cosmetics in India to ensure safety, efficacy, and quality.',
    whyItMatters: 'Establishes legal penalties for manufacturing or selling misbranded, adulterated, or spurious (counterfeit) medicines and empowers drug inspectors to seize unsafe stock.',
    officialReferenceLabel: 'India Code — Drugs and Cosmetics Act, 1940',
    officialReferenceUrl: 'https://www.indiacode.nic.in/handle/123456789/1480',
  },
  {
    id: 'drugs-rules-1945',
    name: 'Drugs Rules, 1945 (as amended)',
    authority: 'Central Government / CDSCO',
    summary: 'Detailed operational rules under the 1940 Act covering licensing forms, Good Manufacturing Practices (Schedule M), clinical trials, testing laboratories, and retail/wholesale conditions.',
    whyItMatters: 'Requires every licensed pharmacy, wholesaler, and manufacturer to maintain batch-wise purchase/sale records and follow strict storage conditions.',
    officialReferenceLabel: 'CDSCO — Drugs & Cosmetics Act and Rules',
    officialReferenceUrl: 'https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/',
  },
  {
    id: 'cdsco',
    name: 'Central Drugs Standard Control Organisation (CDSCO)',
    authority: 'Directorate General of Health Services, MoHFW',
    summary: 'India’s national regulatory authority for pharmaceuticals and medical devices, responsible for approving new drugs, clinical trials, import registrations, and setting national drug standards.',
    whyItMatters: 'CDSCO publishes Not of Standard Quality (NSQ) alerts, spurious drug warnings, and national drug approval lists.',
    officialReferenceLabel: 'CDSCO Official Portal',
    officialReferenceUrl: 'https://cdsco.gov.in/',
  },
  {
    id: 'state-drug-control',
    name: 'State Drug Control Departments',
    authority: 'State Governments (FDA / Drug Control Administration)',
    summary: 'State-level licensing and enforcement authorities responsible for granting manufacturing, wholesale, and retail pharmacy licences and conducting inspections and sample testing.',
    whyItMatters: 'State drug inspectors handle consumer complaints about local pharmacies, counterfeit stock, and expired medicine sales.',
    officialReferenceLabel: 'CDSCO — State Drug Control Directory',
    officialReferenceUrl: 'https://cdsco.gov.in/opencms/opencms/en/About-us/State-Drugs-Control/',
  },
  {
    id: 'dcgi',
    name: 'Drug Controller General of India (DCGI)',
    authority: 'Head of CDSCO, Government of India',
    summary: 'The statutory head of CDSCO responsible for approving licences for specified categories of drugs (vaccines, blood products, r-DNA products, new molecules) and coordinating regulatory enforcement.',
    whyItMatters: 'DCGI directives govern nationwide safety restrictions, emergency authorizations, and uniform quality standards across states.',
    officialReferenceLabel: 'CDSCO — Organisational Overview',
    officialReferenceUrl: 'https://cdsco.gov.in/opencms/opencms/en/About-us/Introduction/',
  },
  {
    id: 'schedules-h-h1-x',
    name: 'Schedule H, Schedule H1, and Schedule X Medicines',
    authority: 'Drugs Rules, 1945 (Ministry of Health & Family Welfare)',
    summary: 'Prescription drug schedules classifying medicines by risk. Schedule H requires a registered medical practitioner prescription; Schedule H1 (mostly antibiotics, anti-TB, habit-forming drugs) requires a separate register and red "Rx" warning; Schedule X covers narcotic/psychotropic drugs with stricter retention of prescriptions.',
    whyItMatters: 'Prevents unsafe self-medication and antimicrobial resistance; consumers should see explicit "Rx" / "Schedule H" or "Schedule H1" warnings on packs.',
    officialReferenceLabel: 'CDSCO — Acts, Rules & Schedules',
    officialReferenceUrl: 'https://cdsco.gov.in/opencms/opencms/en/Acts-Rules/',
  },
  {
    id: 'labelling-qr',
    name: 'Labelling, Packaging & Mandatory QR Code Rules (Rule 96)',
    authority: 'Drugs Rules, 1945 (G.S.R. 20(E) / Top 300 Brands QR Mandate)',
    summary: 'Mandates clear display of generic/proper name, net content, active composition, manufacturer name & address, licence number, batch number, manufacturing & expiry dates, and QR/barcode serialization on top formulations.',
    whyItMatters: 'Gives patients transparent identification on every strip or bottle and enables QR-based verification of manufacturer and batch details.',
    officialReferenceLabel: 'Ministry of Health & Family Welfare Notifications',
    officialReferenceUrl: 'https://mohfw.gov.in/',
  },
  {
    id: 'manufacturing-licence',
    name: 'Manufacturing Licence & Schedule M (GMP) Requirements',
    authority: 'State Licensing Authorities & CDSCO',
    summary: 'No drug may be manufactured in India without a valid Form 25 / Form 28 manufacturing licence and compliance with Good Manufacturing Practices (Revised Schedule M).',
    whyItMatters: 'A missing, invalid, or mismatched "Mfg. Lic. No." on a medicine pack is a major warning sign of unauthorized production.',
    officialReferenceLabel: 'CDSCO — Manufacturing & GMP Resources',
    officialReferenceUrl: 'https://cdsco.gov.in/',
  },
  {
    id: 'expiry-batch',
    name: 'Expiry Date & Batch / Lot Number Requirements',
    authority: 'Drugs Rules, 1945 (Rule 96)',
    summary: 'Every medicine container must print a distinct Batch/Lot Number ("B. No."), Date of Manufacture ("Mfg. Date"), and Date of Expiry ("Exp. Date") in indelible ink. Sale of expired drugs is prohibited under Rule 65.',
    whyItMatters: 'Allows rapid tracing of defective lots during recalls and protects patients from degraded or ineffective medicines.',
    officialReferenceLabel: 'Indian Pharmacopoeia Commission (IPC)',
    officialReferenceUrl: 'https://ipc.gov.in/',
  },
  {
    id: 'recalls-alerts',
    name: 'Drug Recall & Safety Alert Framework (NSQ / PvPI)',
    authority: 'CDSCO & Pharmacovigilance Programme of India (PvPI / IPC)',
    summary: 'Establishes procedures for Class I/II/III recalls when a batch is Not of Standard Quality (NSQ), misbranded, or poses an adverse safety risk, supported by monthly CDSCO NSQ alerts.',
    whyItMatters: 'Enables consumers and pharmacists to stop using affected batches immediately and report adverse events to PvPI.',
    officialReferenceLabel: 'CDSCO — Drug Alerts & NSQ Notices',
    officialReferenceUrl: 'https://cdsco.gov.in/opencms/opencms/en/Notifications/Alerts/',
  },
  {
    id: 'counterfeit-spurious',
    name: 'Counterfeit, Spurious & Adulterated Drug Provisions (Section 17B & Section 27)',
    authority: 'Drugs and Cosmetics Act, 1940 (Amended 2008)',
    summary: 'Section 17B defines spurious drugs (imitations, fake manufacturer names, or lacking active ingredients). Section 27 prescribes severe imprisonment (up to life) and fines for manufacturing or selling spurious/adulterated drugs likely to cause death or grievous hurt.',
    whyItMatters: 'Provides strict criminal deterrence against counterfeit supply chains and empowers whistleblowers and pharmacies to report suspicious packs.',
    officialReferenceLabel: 'India Code — Section 17B & 27, Drugs and Cosmetics Act',
    officialReferenceUrl: 'https://www.indiacode.nic.in/handle/123456789/1480',
  },
];

export async function registerPublicMedicineRoutes(app: FastifyInstance, prisma: PrismaClient) {

  async function resolveBatchVerification(rawId: string) {
    const { lookupKey, qrBatchHint, isQrStructured } = parseIdentifierInput(rawId);

    const whereOr: Array<Record<string, unknown>> = [
      { medicineId: { equals: lookupKey, mode: 'insensitive' } },
      { batchNumber: { equals: lookupKey, mode: 'insensitive' } },
      { qrCodeValue: { equals: rawId.trim(), mode: 'insensitive' } },
    ];
    if (UUID_REGEX.test(lookupKey)) {
      whereOr.unshift({ id: lookupKey });
    }
    if (qrBatchHint) {
      whereOr.push({ batchNumber: { equals: qrBatchHint, mode: 'insensitive' } });
    }

    const batch = await prisma.batch.findFirst({
      where: { OR: whereOr },
      include: {
        manufacturer: true,
        currentHolder: true,
        medicineMaster: true,
        auditEvents: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!batch) {
      return {
        found: false,
        status: 'NOT_FOUND',
        statusLabel: 'Not Found',
        message: 'Medicine record not found in the registered database.',
        queriedIdentifier: lookupKey,
        physicalAuthenticityNotice: 'No matching record exists in the registry. Do not assume this medicine is genuine.',
        sources: ['Registered medicine database'],
      };
    }

    // Check QR hint mismatch if structured QR was scanned
    const qrMismatch = Boolean(
      isQrStructured &&
      qrBatchHint &&
      batch.batchNumber.toLowerCase() !== qrBatchHint.toLowerCase() &&
      batch.id.toLowerCase() !== qrBatchHint.toLowerCase()
    );

    const todayStr = new Date().toISOString().slice(0, 10);
    const expiryStr = batch.expiryDate.toISOString().slice(0, 10);
    const isExpired = expiryStr < todayStr;
    const isSuspicious =
      qrMismatch ||
      batch.verificationStatus === 'SUSPICIOUS' ||
      !batch.manufacturer.approved;

    let status: 'VERIFIED' | 'EXPIRED' | 'RECALLED' | 'SUSPICIOUS' = 'VERIFIED';
    let statusLabel = 'Verified';
    let statusSummary = 'Batch details match the registered medicine database and no recall or expiry issues are recorded.';

    if (batch.recalled || batch.verificationStatus === 'RECALLED') {
      status = 'RECALLED';
      statusLabel = 'Recalled';
      statusSummary = batch.recallReason || 'An official regulatory recall notice is active for this batch. Do not consume or dispense.';
    } else if (isSuspicious) {
      status = 'SUSPICIOUS';
      statusLabel = 'Suspicious';
      statusSummary = qrMismatch
        ? 'QR payload batch identifier does not match the registered batch record. Possible tampering or mislabeling.'
        : 'Flagged for data mismatch or unapproved manufacturer status. Inspect packaging carefully and verify with a pharmacist.';
    } else if (isExpired || batch.verificationStatus === 'EXPIRED') {
      status = 'EXPIRED';
      statusLabel = 'Expired';
      statusSummary = `The registered expiry date (${expiryStr}) has passed. Do not use expired medicines.`;
    }

    let fabricVerified = false;
    if (fabricEnabled()) {
      try {
        const chainBatch = await evaluateFabricTransaction('getBatch', 'default', batch.id);
        fabricVerified = Boolean(chainBatch);
      } catch {
        fabricVerified = false;
      }
    }

    const custodyHistory = batch.auditEvents.map(ev => ({
      event: ev.eventType,
      details: ev.details,
      at: ev.createdAt.toISOString(),
      chainStatus: ev.eventHash && hashAuditEvent(ev) !== ev.eventHash
        ? 'INTEGRITY_MISMATCH'
        : fabricVerified
          ? 'VERIFIED'
          : 'RECORDED',
    }));

    const sources = [
      batch.isDemoRecord ? 'Demonstration record (development registry)' : 'Registered medicine database',
      'Manufacturer-provided records',
    ];
    if (fabricVerified) sources.push('Hyperledger Fabric ledger');

    return {
      found: true,
      status,
      statusLabel,
      statusSummary,
      isDemoRecord: batch.isDemoRecord,
      qrVerificationResult: isQrStructured
        ? (qrMismatch ? 'QR identifier mismatch detected' : 'QR identifier matched registered record')
        : 'Manual ID / Batch lookup',
      physicalAuthenticityNotice:
        'Important: A verified database lookup confirms that this identifier matches a registered batch record. It does not independently prove that the physical tablet, seal, or packaging in your hand is genuine.',
      identity: {
        id: batch.id,
        medicineId: batch.medicineId || batch.medicineMaster?.medicineId || batch.id,
        medicineName: batch.medicineName,
        brandName: batch.brandName || batch.medicineMaster?.brandName || batch.medicineName,
        genericName: batch.genericName || batch.medicineMaster?.genericName || batch.medicineName,
        manufacturer: batch.manufacturer.name,
        batchNumber: batch.batchNumber,
        qrCodeValue: batch.qrCodeValue || `${batch.medicineId || batch.id}|${batch.batchNumber}`,
      },
      manufacturing: {
        manufacturingDate: batch.manufacturingDate ? batch.manufacturingDate.toISOString().slice(0, 10) : null,
        expiryDate: expiryStr,
        manufacturingAddress: batch.manufacturer.address || 'Registered facility address on file',
        manufacturingLicense: batch.manufacturer.licenseNumber,
        manufacturingCountry: batch.countryOfOrigin || batch.manufacturer.countryOfOrigin || 'India',
        marketingAuthorization: batch.marketingAuthorization || batch.medicineMaster?.marketingAuthorization || null,
        currentHolder: batch.currentHolder.name,
        quantity: batch.quantity,
      },
      composition: {
        activeIngredients: batch.composition || batch.medicineMaster?.composition || `${batch.genericName || batch.medicineName} ${batch.strength}`,
        strength: batch.strength,
        dosageForm: batch.dosageForm || batch.medicineMaster?.dosageForm || 'Not specified',
        category: batch.category || batch.medicineMaster?.category || 'Pharmaceutical formulation',
        description: batch.medicineMaster?.description || batch.commonUse || null,
      },
      recall: {
        recalled: batch.recalled,
        reason: batch.recallReason,
        severity: batch.recallSeverity,
      },
      custodyHistory,
      sources,
      updatedAt: batch.updatedAt.toISOString(),
    };
  }

  // 1. GET /api/medicine/verify/:medicine_id
  app.get('/api/medicine/verify/:medicine_id', {
    config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
  }, async (request) => {
    const { medicine_id } = z.object({ medicine_id: z.string().min(1).max(200) }).parse(request.params);
    return resolveBatchVerification(medicine_id);
  });

  // 2. GET /api/medicine/batch/:batch_id
  app.get('/api/medicine/batch/:batch_id', {
    config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
  }, async (request) => {
    const { batch_id } = z.object({ batch_id: z.string().min(1).max(200) }).parse(request.params);
    return resolveBatchVerification(batch_id);
  });

  // 3. GET /api/medicine/info/:medicine_name (Wikipedia + Wikidata + DB + Official Health Resources)
  app.get('/api/medicine/info/:medicine_name', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request) => {
    const { medicine_name } = z.object({
      medicine_name: z.string().trim().min(2).max(120).regex(/^[A-Za-z0-9\s\-()+.,/]+$/),
    }).parse(request.params);

    const cacheKey = medicine_name.toLowerCase();
    const hit = infoCache.get(cacheKey);
    if (hit && Date.now() - hit.cachedAt < INFO_CACHE_TTL_MS) {
      return hit.payload;
    }

    const localMaster = await prisma.medicineMaster.findFirst({
      where: {
        OR: [
          { medicineName: { equals: medicine_name, mode: 'insensitive' } },
          { genericName: { equals: medicine_name, mode: 'insensitive' } },
          { brandName: { contains: medicine_name, mode: 'insensitive' } },
        ],
      },
      include: { manufacturer: { select: { name: true, licenseNumber: true } } },
    });

    const queryTerm = localMaster?.genericName || localMaster?.medicineName || medicine_name;

    let wikiTitle: string | null = null;
    let wikiSummary: string | null = null;
    let wikiUrl: string | null = null;
    let wikiLastModified: string | null = null;
    let usesSection: string | null = null;
    let mechanismSection: string | null = null;
    let sideEffectsSection: string | null = null;
    let precautionsSection: string | null = null;
    let interactionsSection: string | null = null;
    let wikidataId: string | null = null;
    let wikidataDescription: string | null = null;

    try {
      const summaryRes = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(queryTerm)}`,
        { headers: { 'User-Agent': 'ANATA-Medicine-Verification/1.0' }, signal: AbortSignal.timeout(5000) },
      );
      if (summaryRes.ok) {
        const s = await summaryRes.json() as {
          title?: string; extract?: string; timestamp?: string;
          content_urls?: { desktop?: { page?: string } };
          wikibase_item?: string;
        };
        wikiTitle = s.title || queryTerm;
        wikiSummary = s.extract?.trim() || null;
        wikiUrl = s.content_urls?.desktop?.page || null;
        wikiLastModified = s.timestamp || null;
        wikidataId = s.wikibase_item || null;
      }
    } catch (err) {
      request.log.warn({ err, queryTerm }, 'Wikipedia summary fetch failed');
    }

    // Fetch structured Wikipedia sections if summary succeeded
    if (wikiTitle) {
      try {
        const extractRes = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&redirects=1&titles=${encodeURIComponent(wikiTitle)}`,
          { headers: { 'User-Agent': 'ANATA-Medicine-Verification/1.0' }, signal: AbortSignal.timeout(5000) },
        );
        if (extractRes.ok) {
          const data = await extractRes.json() as { query?: { pages?: Record<string, { extract?: string }> } };
          const pages = data.query?.pages ? Object.values(data.query.pages) : [];
          const fullText = pages[0]?.extract || '';
          usesSection = extractSection(fullText, ['Medical uses', 'Uses']);
          mechanismSection = extractSection(fullText, ['Mechanism of action', 'Pharmacology']);
          sideEffectsSection = extractSection(fullText, ['Adverse effects', 'Side effects']);
          precautionsSection = extractSection(fullText, ['Contraindications', 'Warnings', 'Precautions', 'Pregnancy']);
          interactionsSection = extractSection(fullText, ['Interactions', 'Drug interactions']);
        }
      } catch (err) {
        request.log.warn({ err, wikiTitle }, 'Wikipedia section extract fetch failed');
      }
    }

    // Query Wikidata for entity description
    try {
      const wdUrl = wikidataId
        ? `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(wikidataId)}&languages=en&props=descriptions|labels&format=json`
        : `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(queryTerm)}&language=en&limit=1&format=json`;
      const wdRes = await fetch(wdUrl, {
        headers: { 'User-Agent': 'ANATA-Medicine-Verification/1.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (wdRes.ok) {
        const wd = await wdRes.json() as {
          entities?: Record<string, { descriptions?: { en?: { value?: string } } }>;
          search?: Array<{ id?: string; description?: string }>;
        };
        if (wikidataId && wd.entities?.[wikidataId]) {
          wikidataDescription = wd.entities[wikidataId].descriptions?.en?.value || null;
        } else if (wd.search?.[0]) {
          wikidataId = wd.search[0].id || null;
          wikidataDescription = wd.search[0].description || null;
        }
      }
    } catch (err) {
      request.log.warn({ err, queryTerm }, 'Wikidata fetch failed');
    }

    const foundAny = Boolean(wikiSummary || localMaster);
    const payload = {
      query: medicine_name,
      found: foundAny,
      title: wikiTitle || localMaster?.medicineName || medicine_name,
      educationalNotice: 'Educational reference only. Not a substitute for licensed medical advice, clinical judgment, or regulatory decisions.',
      whatIsIt: wikiSummary,
      whatIsItUsedFor: usesSection || localMaster?.description || null,
      howDoesItWork: mechanismSection,
      activeIngredients: localMaster?.composition || (wikidataDescription ? `${queryTerm} (${wikidataDescription})` : null),
      commonSideEffects: sideEffectsSection,
      precautions: precautionsSection,
      drugInteractions: interactionsSection,
      registeredReference: localMaster
        ? {
            medicineId: localMaster.medicineId,
            brandName: localMaster.brandName,
            strength: localMaster.strength,
            dosageForm: localMaster.dosageForm,
            category: localMaster.category,
            manufacturer: localMaster.manufacturer.name,
            source: 'Registered medicine database (Demo)',
          }
        : null,
      sources: [
        ...(wikiUrl ? [{ name: 'Wikipedia', url: wikiUrl, lastUpdated: wikiLastModified }] : []),
        ...(wikidataId ? [{ name: 'Wikidata', url: `https://www.wikidata.org/wiki/${wikidataId}`, lastUpdated: null }] : []),
        { name: 'WHO Essential Medicines & Safety', url: 'https://www.who.int/groups/expert-committee-on-selection-and-use-of-essential-medicines', lastUpdated: null },
        { name: 'CDSCO India Official Portal', url: 'https://cdsco.gov.in/', lastUpdated: null },
        { name: 'Indian Pharmacopoeia Commission (IPC / PvPI)', url: 'https://ipc.gov.in/', lastUpdated: null },
      ],
    };

    if (infoCache.size >= 200) {
      const oldest = infoCache.keys().next().value;
      if (oldest) infoCache.delete(oldest);
    }
    infoCache.set(cacheKey, { payload, cachedAt: Date.now() });
    return payload;
  });

  // 4. GET /api/medicine/recalls/:medicine_name
  app.get('/api/medicine/recalls/:medicine_name', {
    config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
  }, async (request) => {
    const { medicine_name } = z.object({
      medicine_name: z.string().trim().min(1).max(120),
    }).parse(request.params);

    const recalls = await prisma.batch.findMany({
      where: {
        recalled: true,
        OR: [
          { medicineName: { contains: medicine_name, mode: 'insensitive' } },
          { genericName: { contains: medicine_name, mode: 'insensitive' } },
          { batchNumber: { contains: medicine_name, mode: 'insensitive' } },
          { medicineId: { contains: medicine_name, mode: 'insensitive' } },
        ],
      },
      include: { manufacturer: { select: { name: true, licenseNumber: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    });

    return {
      query: medicine_name,
      count: recalls.length,
      recalls: recalls.map(b => ({
        id: b.id,
        medicineId: b.medicineId,
        medicineName: b.medicineName,
        brandName: b.brandName,
        batchNumber: b.batchNumber,
        manufacturer: b.manufacturer.name,
        severity: b.recallSeverity || 'HIGH',
        reason: b.recallReason || 'Official recall notice active.',
        expiryDate: b.expiryDate.toISOString().slice(0, 10),
        isDemoRecord: b.isDemoRecord,
        source: b.isDemoRecord ? 'Demonstration recall notice (development registry)' : 'Registered recall database',
      })),
      officialPortals: [
        { name: 'CDSCO Not-of-Standard-Quality (NSQ) & Recall Alerts', url: 'https://cdsco.gov.in/opencms/opencms/en/Notifications/Alerts/' },
        { name: 'IPC Pharmacovigilance Programme of India (PvPI)', url: 'https://ipc.gov.in/' },
      ],
    };
  });

  // 5. GET /api/regulations
  app.get('/api/regulations', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async () => {
    return {
      country: 'India',
      title: 'Drug Regulations in India',
      disclaimer: 'This overview is provided for public consumer education only and does not constitute legal advice. Refer to the official Ministry of Health & Family Welfare and CDSCO portals for authoritative statutory texts.',
      regulations: INDIAN_REGULATIONS,
      sources: [
        'Central Drugs Standard Control Organisation (CDSCO)',
        'India Code (Legislative Department, Government of India)',
        'Ministry of Health & Family Welfare (MoHFW)',
        'Indian Pharmacopoeia Commission (IPC)',
      ],
    };
  });
}
