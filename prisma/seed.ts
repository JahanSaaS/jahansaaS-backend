import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding JahanSaaS Solutions database...');

  const flags = [
    {
      key: 'webgl_3d_hero',
      name: '3D WebGL Hero Engine',
      description: 'Interactive Three.js hero visualization for supported GPUs',
      enabled: true,
      rolloutPercent: 100,
    },
    {
      key: 'ai_expiry_alerts',
      name: 'Predictive Pharmacy Expiry Alerts',
      description: 'Automated 30/60/90 day stock expiry forecasting',
      enabled: true,
      rolloutPercent: 100,
    },
    {
      key: 'rbac_strict_audit',
      name: 'Strict RBAC Security Telemetry',
      description: 'Log every privilege change and key creation to immutable audit log',
      enabled: true,
      rolloutPercent: 100,
    },
    {
      key: 'beta_school_lms',
      name: 'Next-Gen School LMS Sync',
      description: 'Real-time parent portal & live classroom attendance webhooks',
      enabled: false,
      rolloutPercent: 25,
    },
  ];

  for (const flag of flags) {
    await prisma.featureFlag.upsert({
      where: { key: flag.key },
      update: flag,
      create: flag,
    });
  }

  const demoAccounts = [
    {
      name: 'Basit Ali Jahan',
      email: 'superadmin@jahansaas.com',
      password: 'DemoPassword123!',
      role: 'SUPER_ADMIN',
      vertical: 'ENTERPRISE',
      companyName: 'JahanSaaS Solutions HQ',
      planTier: 'ENTERPRISE',
      monthlyPriceCents: 19900,
      seatsLimit: 250,
      storageLimitMb: 102400,
      apiCallsLimit: 2500000,
    },
    {
      name: 'Jannat Jahan',
      email: 'admin@jahansaas.com',
      password: 'DemoPassword123!',
      role: 'ADMIN',
      vertical: 'ENTERPRISE',
      companyName: 'JahanSaaS Operations',
      planTier: 'PRO',
      monthlyPriceCents: 4900,
      seatsLimit: 25,
      storageLimitMb: 10240,
      apiCallsLimit: 250000,
    },
    {
      name: 'Fasih Abbas',
      email: 'user@jahansaas.com',
      password: 'DemoPassword123!',
      role: 'USER',
      vertical: 'PHARMACY',
      companyName: 'Crescent Care Pharmacy',
      planTier: 'PRO',
      monthlyPriceCents: 4900,
      seatsLimit: 25,
      storageLimitMb: 10240,
      apiCallsLimit: 250000,
    },
    {
      name: 'Irshad Ahmed',
      email: 'school@jahansaas.com',
      password: 'DemoPassword123!',
      role: 'USER',
      vertical: 'SCHOOL',
      companyName: 'Jinnah Jam-e Model School',
      planTier: 'STARTER',
      monthlyPriceCents: 0,
      seatsLimit: 3,
      storageLimitMb: 500,
      apiCallsLimit: 10000,
    },
  ];

  for (const acct of demoAccounts) {
    const existing = await prisma.user.findUnique({ where: { email: acct.email } });
    if (existing) continue;

    const passwordHash = await bcrypt.hash(acct.password, 12);
    const created = await prisma.user.create({
      data: {
        name: acct.name,
        email: acct.email,
        passwordHash,
        role: acct.role,
        vertical: acct.vertical,
        companyName: acct.companyName,
        phone: '+92 318 1819605',
        status: 'ACTIVE',
        emailVerified: true,
        lastLoginAt: new Date(),
        subscription: {
          create: {
            planTier: acct.planTier,
            billingCycle: 'MONTHLY',
            status: 'ACTIVE',
            monthlyPriceCents: acct.monthlyPriceCents,
            seatsLimit: acct.seatsLimit,
            storageLimitMb: acct.storageLimitMb,
            apiCallsLimit: acct.apiCallsLimit,
            currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          },
        },
        usageMetric: {
          create: {
            apiCallsUsed: acct.role === 'USER' ? 48200 : 112500,
            storageUsedMb: acct.role === 'USER' ? 1420 : 8400,
            activeSeats: acct.role === 'USER' ? 8 : 19,
            recordsCount: 4,
          },
        },
        invoices: {
          create: [
            {
              invoiceNumber: `INV-2026-${Math.floor(1000 + Math.random() * 9000)}`,
              amountCents: acct.monthlyPriceCents,
              currency: 'USD',
              status: 'PAID',
              description: `JahanSaaS ${acct.planTier} Monthly Subscription`,
              paidAt: new Date(),
            },
          ],
        },
        notifications: {
          create: [
            {
              title: 'Security Hardening Active',
              message: 'HttpOnly JWT rotation and CSRF protection are enabled on your tenant.',
              type: 'SECURITY',
            },
            {
              title: 'Workspace Synced',
              message: `${acct.companyName} telemetry is operational across all nodes.`,
              type: 'SUCCESS',
            },
          ],
        },
      },
    });

    if (acct.email === 'user@jahansaas.com') {
      await prisma.workspaceRecord.createMany({
        data: [
          {
            userId: created.id,
            vertical: 'PHARMACY',
            title: 'Amoxicillin 500mg Batch #A84',
            code: 'MED-1042',
            status: 'ACTIVE',
            metricLabel: 'Stock Level',
            metricValue: '1,450 Units',
            notes: 'Cold storage verified, expires Nov 2027',
          },
          {
            userId: created.id,
            vertical: 'PHARMACY',
            title: 'Insulin Glargine Pens',
            code: 'MED-2089',
            status: 'ALERT',
            metricLabel: 'Expiry Window',
            metricValue: '24 Days Left',
            notes: 'Automated reorder triggered',
          },
          {
            userId: created.id,
            vertical: 'CLINIC',
            title: 'Outpatient Cardiology Queue',
            code: 'CLN-092',
            status: 'ACTIVE',
            metricLabel: 'Wait Time',
            metricValue: '11 mins',
            notes: '18 appointments checked in',
          },
        ],
      });

      await prisma.supportTicket.create({
        data: {
          userId: created.id,
          subject: 'POS Barcode Scanner Webhook Setup',
          category: 'TECHNICAL',
          priority: 'MEDIUM',
          status: 'OPEN',
          description: 'Need guidance connecting our Zebra USB scanner to the JahanSaaS POS webhook.',
        },
      });
    }
  }

  const inquiryCount = await prisma.leadInquiry.count();
  if (inquiryCount === 0) {
    await prisma.leadInquiry.createMany({
      data: [
        {
          name: 'Dr. Kamran Tariq',
          email: 'kamran@shifaclinic.pk',
          phone: '+92 300 5550192',
          company: 'Shifa Medical Center',
          vertical: 'CLINIC',
          subject: 'Multi-branch Clinic & Pharmacy Deployment',
          message: 'Interested in Growth Pro for 3 outpatient clinics and an integrated pharmacy.',
          status: 'QUALIFIED',
        },
        {
          name: 'Ayesha Siddiqui',
          email: 'ayesha@beaconhigh.edu.pk',
          company: 'Beacon High Academy',
          vertical: 'SCHOOL',
          subject: 'Annual School ERP Quote for 1,800 Students',
          message: 'Looking for automated fee vouchers, attendance SMS, and parent portal access.',
          status: 'NEW',
        },
      ],
    });
  }

  const auditCount = await prisma.auditLog.count();
  if (auditCount === 0) {
    await prisma.auditLog.createMany({
      data: [
        {
          actorEmail: 'superadmin@jahansaas.com',
          action: 'SYSTEM_SEED_COMPLETED',
          targetType: 'System',
          severity: 'INFO',
          ipAddress: '127.0.0.1',
        },
        {
          actorEmail: 'admin@jahansaas.com',
          action: 'SECURITY_HEADERS_VERIFIED',
          targetType: 'Platform',
          severity: 'INFO',
          ipAddress: '127.0.0.1',
        },
      ],
    });
  }

  console.log('✅ Seed complete.');
}

main()
  .catch((e) => {
    console.error('❌ Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
