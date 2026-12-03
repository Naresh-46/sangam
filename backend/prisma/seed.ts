import 'dotenv/config';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const scrypt = promisify(scryptCallback);

async function passwordHash(password: string) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64) as Buffer;
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

async function main() {
  const password = 'AnantaDemo!2026';

  const regulator = await prisma.user.upsert({
    where: { email: 'regulator@ananta.demo' },
    update: { active: true, passwordHash: await passwordHash(password), role: 'REGULATOR' },
    create: { email: 'regulator@ananta.demo', passwordHash: await passwordHash(password), role: 'REGULATOR', subRole: 'ORG_ADMIN' },
  });

  const manufacturer = await prisma.organization.upsert({
    where: { licenseNumber: 'DEMO-MFG-001' },
    update: {
      approved: true,
      name: 'Ananta Pharmaceutical Labs Pvt. Ltd. (Demo)',
      address: 'Plot 42, Genome Valley, Biotech Park, Hyderabad, Telangana 500078, India',
      countryOfOrigin: 'India',
    },
    create: {
      id: '10000000-0000-4000-8000-000000000001',
      name: 'Ananta Pharmaceutical Labs Pvt. Ltd. (Demo)',
      kind: 'MANUFACTURER',
      licenseNumber: 'DEMO-MFG-001',
      address: 'Plot 42, Genome Valley, Biotech Park, Hyderabad, Telangana 500078, India',
      countryOfOrigin: 'India',
      approved: true,
    },
  });
  const distributor = await prisma.organization.upsert({
    where: { licenseNumber: 'DEMO-DST-001' },
    update: {
      approved: true,
      name: 'Ananta Distribution Network (Demo)',
      address: 'Logistics Hub 7, Bhiwandi, Thane, Maharashtra 421302, India',
      countryOfOrigin: 'India',
    },
    create: {
      id: '10000000-0000-4000-8000-000000000002',
      name: 'Ananta Distribution Network (Demo)',
      kind: 'DISTRIBUTOR',
      licenseNumber: 'DEMO-DST-001',
      address: 'Logistics Hub 7, Bhiwandi, Thane, Maharashtra 421302, India',
      countryOfOrigin: 'India',
      approved: true,
    },
  });
  const pharmacy = await prisma.organization.upsert({
    where: { licenseNumber: 'DEMO-PHM-001' },
    update: {
      approved: true,
      name: 'Ananta Community Pharmacy (Demo)',
      address: '18 MG Road, Indiranagar, Bengaluru, Karnataka 560001, India',
      countryOfOrigin: 'India',
    },
    create: {
      id: '10000000-0000-4000-8000-000000000003',
      name: 'Ananta Community Pharmacy (Demo)',
      kind: 'PHARMACY',
      licenseNumber: 'DEMO-PHM-001',
      address: '18 MG Road, Indiranagar, Bengaluru, Karnataka 560001, India',
      countryOfOrigin: 'India',
      approved: true,
    },
  });

  await prisma.user.upsert({
    where: { email: 'manufacturer@ananta.demo' },
    update: { active: true, passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'ORG_ADMIN', organizationId: manufacturer.id },
    create: { email: 'manufacturer@ananta.demo', passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'ORG_ADMIN', organizationId: manufacturer.id },
  });
  await prisma.user.upsert({
    where: { email: 'distributor@ananta.demo' },
    update: { active: true, passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'OPERATOR', organizationId: distributor.id },
    create: { email: 'distributor@ananta.demo', passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'OPERATOR', organizationId: distributor.id },
  });
  await prisma.user.upsert({
    where: { email: 'pharmacy@ananta.demo' },
    update: { active: true, passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'OPERATOR', organizationId: pharmacy.id },
    create: { email: 'pharmacy@ananta.demo', passwordHash: await passwordHash(password), role: 'ORGANIZATION', subRole: 'OPERATOR', organizationId: pharmacy.id },
  });

  // Medicine Master catalog (Demo records)
  const amoxMaster = await prisma.medicineMaster.upsert({
    where: { medicineId: 'MED-IN-AMX-001' },
    update: {
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      genericName: 'Amoxicillin',
      composition: 'Amoxicillin Trihydrate IP equivalent to Amoxicillin 500 mg',
      strength: '500 mg',
      dosageForm: 'Capsule',
      category: 'Antibiotic (Penicillin, Schedule H)',
      description: 'Demonstration record: Broad-spectrum beta-lactam antibiotic used to treat bacterial infections.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-101',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
    create: {
      id: '40000000-0000-4000-8000-000000000001',
      medicineId: 'MED-IN-AMX-001',
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      genericName: 'Amoxicillin',
      composition: 'Amoxicillin Trihydrate IP equivalent to Amoxicillin 500 mg',
      strength: '500 mg',
      dosageForm: 'Capsule',
      category: 'Antibiotic (Penicillin, Schedule H)',
      description: 'Demonstration record: Broad-spectrum beta-lactam antibiotic used to treat bacterial infections.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-101',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
  });

  const paraMaster = await prisma.medicineMaster.upsert({
    where: { medicineId: 'MED-IN-PAR-002' },
    update: {
      medicineName: 'Paracetamol',
      brandName: 'PyroRelief 650 (Demo)',
      genericName: 'Paracetamol',
      composition: 'Paracetamol IP 650 mg',
      strength: '650 mg',
      dosageForm: 'Tablet',
      category: 'Analgesic / Antipyretic (OTC)',
      description: 'Demonstration record: Analgesic and antipyretic tablet for fever and mild-to-moderate pain.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-102',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
    create: {
      id: '40000000-0000-4000-8000-000000000002',
      medicineId: 'MED-IN-PAR-002',
      medicineName: 'Paracetamol',
      brandName: 'PyroRelief 650 (Demo)',
      genericName: 'Paracetamol',
      composition: 'Paracetamol IP 650 mg',
      strength: '650 mg',
      dosageForm: 'Tablet',
      category: 'Analgesic / Antipyretic (OTC)',
      description: 'Demonstration record: Analgesic and antipyretic tablet for fever and mild-to-moderate pain.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-102',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
  });

  const metMaster = await prisma.medicineMaster.upsert({
    where: { medicineId: 'MED-IN-MET-003' },
    update: {
      medicineName: 'Metformin',
      brandName: 'GlycoNorm SR 500 (Demo)',
      genericName: 'Metformin',
      composition: 'Metformin Hydrochloride IP 500 mg (Sustained Release)',
      strength: '500 mg',
      dosageForm: 'Tablet (SR)',
      category: 'Antidiabetic (Biguanide, Schedule H)',
      description: 'Demonstration record: First-line oral medication for type 2 diabetes management.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2025-089',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
    create: {
      id: '40000000-0000-4000-8000-000000000003',
      medicineId: 'MED-IN-MET-003',
      medicineName: 'Metformin',
      brandName: 'GlycoNorm SR 500 (Demo)',
      genericName: 'Metformin',
      composition: 'Metformin Hydrochloride IP 500 mg (Sustained Release)',
      strength: '500 mg',
      dosageForm: 'Tablet (SR)',
      category: 'Antidiabetic (Biguanide, Schedule H)',
      description: 'Demonstration record: First-line oral medication for type 2 diabetes management.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2025-089',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
  });

  const azmMaster = await prisma.medicineMaster.upsert({
    where: { medicineId: 'MED-IN-AZM-004' },
    update: {
      medicineName: 'Azithromycin',
      brandName: 'AzithroShield 500 (Demo)',
      genericName: 'Azithromycin',
      composition: 'Azithromycin Dihydrate IP equivalent to Azithromycin 500 mg',
      strength: '500 mg',
      dosageForm: 'Film-Coated Tablet',
      category: 'Antibiotic (Macrolide, Schedule H1)',
      description: 'Demonstration record: Macrolide antibiotic used in respiratory and bacterial infections.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-104',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
    create: {
      id: '40000000-0000-4000-8000-000000000004',
      medicineId: 'MED-IN-AZM-004',
      medicineName: 'Azithromycin',
      brandName: 'AzithroShield 500 (Demo)',
      genericName: 'Azithromycin',
      composition: 'Azithromycin Dihydrate IP equivalent to Azithromycin 500 mg',
      strength: '500 mg',
      dosageForm: 'Film-Coated Tablet',
      category: 'Antibiotic (Macrolide, Schedule H1)',
      description: 'Demonstration record: Macrolide antibiotic used in respiratory and bacterial infections.',
      marketingAuthorization: 'CDSCO-MA-DEMO-2026-104',
      countryOfOrigin: 'India',
      manufacturerId: manufacturer.id,
    },
  });

  // 1. VERIFIED Demo Batch
  const batchAmx = await prisma.batch.upsert({
    where: { id: '20000000-0000-4000-8000-000000000001' },
    update: {
      medicineMasterId: amoxMaster.id,
      medicineId: 'MED-IN-AMX-001',
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      strength: '500 mg',
      composition: amoxMaster.composition,
      dosageForm: 'Capsule',
      category: amoxMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: amoxMaster.marketingAuthorization,
      batchNumber: 'ANANTA-AMX-001',
      manufacturingDate: new Date('2026-01-15'),
      expiryDate: new Date('2027-12-31'),
      quantity: 500,
      commonUse: 'Bacterial infections',
      genericName: 'Amoxicillin',
      qrCodeValue: 'MED-IN-AMX-001|ANANTA-AMX-001',
      verificationStatus: 'VERIFIED',
      isDemoRecord: true,
      recalled: false,
      manufacturerId: manufacturer.id,
      currentHolderId: distributor.id,
    },
    create: {
      id: '20000000-0000-4000-8000-000000000001',
      medicineMasterId: amoxMaster.id,
      medicineId: 'MED-IN-AMX-001',
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      strength: '500 mg',
      composition: amoxMaster.composition,
      dosageForm: 'Capsule',
      category: amoxMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: amoxMaster.marketingAuthorization,
      batchNumber: 'ANANTA-AMX-001',
      manufacturingDate: new Date('2026-01-15'),
      expiryDate: new Date('2027-12-31'),
      quantity: 500,
      commonUse: 'Bacterial infections',
      genericName: 'Amoxicillin',
      qrCodeValue: 'MED-IN-AMX-001|ANANTA-AMX-001',
      verificationStatus: 'VERIFIED',
      isDemoRecord: true,
      manufacturerId: manufacturer.id,
      currentHolderId: distributor.id,
    },
  });

  // 2. VERIFIED Paracetamol Demo Batch
  await prisma.batch.upsert({
    where: { id: '20000000-0000-4000-8000-000000000002' },
    update: {
      medicineMasterId: paraMaster.id,
      medicineId: 'MED-IN-PAR-002',
      medicineName: 'Paracetamol',
      brandName: 'PyroRelief 650 (Demo)',
      strength: '650 mg',
      composition: paraMaster.composition,
      dosageForm: 'Tablet',
      category: paraMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: paraMaster.marketingAuthorization,
      batchNumber: 'ANANTA-PAR-2026',
      manufacturingDate: new Date('2026-03-10'),
      expiryDate: new Date('2028-03-09'),
      quantity: 1000,
      commonUse: 'Fever and mild-to-moderate pain',
      genericName: 'Paracetamol',
      qrCodeValue: 'MED-IN-PAR-002|ANANTA-PAR-2026',
      verificationStatus: 'VERIFIED',
      isDemoRecord: true,
      recalled: false,
      manufacturerId: manufacturer.id,
      currentHolderId: pharmacy.id,
    },
    create: {
      id: '20000000-0000-4000-8000-000000000002',
      medicineMasterId: paraMaster.id,
      medicineId: 'MED-IN-PAR-002',
      medicineName: 'Paracetamol',
      brandName: 'PyroRelief 650 (Demo)',
      strength: '650 mg',
      composition: paraMaster.composition,
      dosageForm: 'Tablet',
      category: paraMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: paraMaster.marketingAuthorization,
      batchNumber: 'ANANTA-PAR-2026',
      manufacturingDate: new Date('2026-03-10'),
      expiryDate: new Date('2028-03-09'),
      quantity: 1000,
      commonUse: 'Fever and mild-to-moderate pain',
      genericName: 'Paracetamol',
      qrCodeValue: 'MED-IN-PAR-002|ANANTA-PAR-2026',
      verificationStatus: 'VERIFIED',
      isDemoRecord: true,
      manufacturerId: manufacturer.id,
      currentHolderId: pharmacy.id,
    },
  });

  // 3. EXPIRED Demo Batch
  await prisma.batch.upsert({
    where: { id: '20000000-0000-4000-8000-000000000003' },
    update: {
      medicineMasterId: metMaster.id,
      medicineId: 'MED-IN-MET-003',
      medicineName: 'Metformin',
      brandName: 'GlycoNorm SR 500 (Demo)',
      strength: '500 mg',
      composition: metMaster.composition,
      dosageForm: 'Tablet (SR)',
      category: metMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: metMaster.marketingAuthorization,
      batchNumber: 'ANANTA-MET-EXP01',
      manufacturingDate: new Date('2023-05-01'),
      expiryDate: new Date('2025-04-30'),
      quantity: 200,
      commonUse: 'Type 2 diabetes management',
      genericName: 'Metformin',
      qrCodeValue: 'MED-IN-MET-003|ANANTA-MET-EXP01',
      verificationStatus: 'EXPIRED',
      isDemoRecord: true,
      recalled: false,
      manufacturerId: manufacturer.id,
      currentHolderId: pharmacy.id,
    },
    create: {
      id: '20000000-0000-4000-8000-000000000003',
      medicineMasterId: metMaster.id,
      medicineId: 'MED-IN-MET-003',
      medicineName: 'Metformin',
      brandName: 'GlycoNorm SR 500 (Demo)',
      strength: '500 mg',
      composition: metMaster.composition,
      dosageForm: 'Tablet (SR)',
      category: metMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: metMaster.marketingAuthorization,
      batchNumber: 'ANANTA-MET-EXP01',
      manufacturingDate: new Date('2023-05-01'),
      expiryDate: new Date('2025-04-30'),
      quantity: 200,
      commonUse: 'Type 2 diabetes management',
      genericName: 'Metformin',
      qrCodeValue: 'MED-IN-MET-003|ANANTA-MET-EXP01',
      verificationStatus: 'EXPIRED',
      isDemoRecord: true,
      manufacturerId: manufacturer.id,
      currentHolderId: pharmacy.id,
    },
  });

  // 4. RECALLED Demo Batch
  await prisma.batch.upsert({
    where: { id: '20000000-0000-4000-8000-000000000004' },
    update: {
      medicineMasterId: azmMaster.id,
      medicineId: 'MED-IN-AZM-004',
      medicineName: 'Azithromycin',
      brandName: 'AzithroShield 500 (Demo)',
      strength: '500 mg',
      composition: azmMaster.composition,
      dosageForm: 'Film-Coated Tablet',
      category: azmMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: azmMaster.marketingAuthorization,
      batchNumber: 'ANANTA-AZM-RCL01',
      manufacturingDate: new Date('2026-02-01'),
      expiryDate: new Date('2028-01-31'),
      quantity: 300,
      commonUse: 'Bacterial respiratory tract infections',
      genericName: 'Azithromycin',
      qrCodeValue: 'MED-IN-AZM-004|ANANTA-AZM-RCL01',
      verificationStatus: 'RECALLED',
      isDemoRecord: true,
      recalled: true,
      recallReason: 'Demonstration recall notice: Packaging seal integrity mismatch detected during routine quality audit.',
      recallSeverity: 'HIGH',
      manufacturerId: manufacturer.id,
      currentHolderId: distributor.id,
    },
    create: {
      id: '20000000-0000-4000-8000-000000000004',
      medicineMasterId: azmMaster.id,
      medicineId: 'MED-IN-AZM-004',
      medicineName: 'Azithromycin',
      brandName: 'AzithroShield 500 (Demo)',
      strength: '500 mg',
      composition: azmMaster.composition,
      dosageForm: 'Film-Coated Tablet',
      category: azmMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: azmMaster.marketingAuthorization,
      batchNumber: 'ANANTA-AZM-RCL01',
      manufacturingDate: new Date('2026-02-01'),
      expiryDate: new Date('2028-01-31'),
      quantity: 300,
      commonUse: 'Bacterial respiratory tract infections',
      genericName: 'Azithromycin',
      qrCodeValue: 'MED-IN-AZM-004|ANANTA-AZM-RCL01',
      verificationStatus: 'RECALLED',
      isDemoRecord: true,
      recalled: true,
      recallReason: 'Demonstration recall notice: Packaging seal integrity mismatch detected during routine quality audit.',
      recallSeverity: 'HIGH',
      manufacturerId: manufacturer.id,
      currentHolderId: distributor.id,
    },
  });

  // 5. SUSPICIOUS Mismatch Demo Batch
  await prisma.batch.upsert({
    where: { id: '20000000-0000-4000-8000-000000000005' },
    update: {
      medicineMasterId: amoxMaster.id,
      medicineId: 'MED-IN-SUS-005',
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      strength: '500 mg',
      composition: amoxMaster.composition,
      dosageForm: 'Capsule',
      category: amoxMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: amoxMaster.marketingAuthorization,
      batchNumber: 'ANANTA-SUS-005',
      manufacturingDate: new Date('2026-04-01'),
      expiryDate: new Date('2028-03-31'),
      quantity: 120,
      commonUse: 'Bacterial infections',
      genericName: 'Amoxicillin',
      qrCodeValue: 'MED-IN-SUS-005|ANANTA-SUS-005',
      verificationStatus: 'SUSPICIOUS',
      isDemoRecord: true,
      recalled: false,
      manufacturerId: manufacturer.id,
      currentHolderId: manufacturer.id,
    },
    create: {
      id: '20000000-0000-4000-8000-000000000005',
      medicineMasterId: amoxMaster.id,
      medicineId: 'MED-IN-SUS-005',
      medicineName: 'Amoxicillin',
      brandName: 'AmoxCare 500 (Demo)',
      strength: '500 mg',
      composition: amoxMaster.composition,
      dosageForm: 'Capsule',
      category: amoxMaster.category,
      countryOfOrigin: 'India',
      marketingAuthorization: amoxMaster.marketingAuthorization,
      batchNumber: 'ANANTA-SUS-005',
      manufacturingDate: new Date('2026-04-01'),
      expiryDate: new Date('2028-03-31'),
      quantity: 120,
      commonUse: 'Bacterial infections',
      genericName: 'Amoxicillin',
      qrCodeValue: 'MED-IN-SUS-005|ANANTA-SUS-005',
      verificationStatus: 'SUSPICIOUS',
      isDemoRecord: true,
      manufacturerId: manufacturer.id,
      currentHolderId: manufacturer.id,
    },
  });

  // Ensure initial audit event for Amoxicillin demo batch
  const existingEvents = await prisma.auditEvent.count({ where: { batchId: batchAmx.id } });
  if (existingEvents === 0) {
    await prisma.auditEvent.create({
      data: {
        batchId: batchAmx.id,
        eventType: 'REGISTERED',
        details: 'Demonstration batch registered by Ananta Pharmaceutical Labs Pvt. Ltd.',
      },
    });
  }

  await prisma.safetyReport.upsert({
    where: { id: '30000000-0000-4000-8000-000000000001' },
    update: { status: 'OPEN', batchIdentifier: 'ANANTA-AMX-001' },
    create: {
      id: '30000000-0000-4000-8000-000000000001',
      category: 'PACKAGING_TAMPERING',
      batchIdentifier: 'ANANTA-AMX-001',
      description: 'Demo report: the outer package seal appears damaged and should be inspected.',
      status: 'OPEN',
      reviewerUserId: regulator.id,
    },
  });

  console.log('Seeded demo accounts and demonstration medicine verification records:');
  console.log('  Verified Demo ID : MED-IN-AMX-001 / ANANTA-AMX-001');
  console.log('  Verified Demo ID : MED-IN-PAR-002 / ANANTA-PAR-2026');
  console.log('  Expired Demo ID  : MED-IN-MET-003 / ANANTA-MET-EXP01');
  console.log('  Recalled Demo ID : MED-IN-AZM-004 / ANANTA-AZM-RCL01');
  console.log('  Suspicious Demo  : MED-IN-SUS-005 / ANANTA-SUS-005');
}

main()
  .catch(error => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => prisma.$disconnect());
