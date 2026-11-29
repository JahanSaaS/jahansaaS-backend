import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { getPlanPriceCents, PLANS, type BillingCycle, type PlanTier } from '../lib/plans';
import { requireAuth } from '../middleware/auth';
import { sanitizePlainText } from '../utils/sanitize';
import { recordAuditLog } from '../utils/audit';
import { hashToken } from '../utils/tokens';

const router = Router();
router.use(requireAuth);

const profileSchema = z.object({
  name: z.string().min(2).max(60),
  companyName: z.string().min(2).max(100),
  phone: z.string().max(30).optional().nullable(),
  vertical: z.enum(['PHARMACY', 'SCHOOL', 'CLINIC', 'RETAIL', 'ENTERPRISE']),
});

const planChangeSchema = z.object({
  planTier: z.enum(['STARTER', 'PRO', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
});

const apiKeyCreateSchema = z.object({
  name: z.string().min(2).max(50),
  scopes: z.enum(['read', 'read,write', 'full']).default('read,write'),
});

const ticketCreateSchema = z.object({
  subject: z.string().min(4).max(120),
  category: z.enum(['BILLING', 'TECHNICAL', 'SECURITY', 'FEATURE']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  description: z.string().min(10).max(2000),
});

const recordCreateSchema = z.object({
  vertical: z.enum(['PHARMACY', 'SCHOOL', 'CLINIC', 'RETAIL', 'ENTERPRISE']),
  title: z.string().min(2).max(100),
  code: z.string().min(2).max(32),
  status: z.enum(['ACTIVE', 'ALERT', 'PENDING', 'COMPLETED']).default('ACTIVE'),
  metricLabel: z.string().min(2).max(40),
  metricValue: z.string().min(1).max(40),
  notes: z.string().max(300).optional(),
});

router.get('/overview', async (req, res, next) => {
  try {
    const userId = req.user!.id;

    const [user, invoices, apiKeys, notifications, tickets, records] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          vertical: true,
          companyName: true,
          phone: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
          subscription: true,
          usageMetric: true,
        },
      }),
      prisma.invoice.findMany({
        where: { userId },
        orderBy: { issuedAt: 'desc' },
        take: 12,
      }),
      prisma.apiKey.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          lastUsedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      }),
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.supportTicket.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.workspaceRecord.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);

    res.json({
      success: true,
      profile: user,
      invoices,
      apiKeys,
      notifications,
      tickets,
      records,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/profile', async (req, res, next) => {
  try {
    const parsed = profileSchema.parse(req.body);
    const updated = await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        name: sanitizePlainText(parsed.name, 60),
        companyName: sanitizePlainText(parsed.companyName, 100),
        phone: parsed.phone ? sanitizePlainText(parsed.phone, 30) : null,
        vertical: parsed.vertical,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        vertical: true,
        companyName: true,
        phone: true,
        status: true,
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'PROFILE_UPDATED',
      targetType: 'User',
      targetId: req.user!.id,
      req,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/subscription', async (req, res, next) => {
  try {
    const parsed = planChangeSchema.parse(req.body);
    const plan = PLANS[parsed.planTier as PlanTier];
    const amountCents = getPlanPriceCents(
      parsed.planTier as PlanTier,
      parsed.billingCycle as BillingCycle
    );
    const periodDays = parsed.billingCycle === 'ANNUAL' ? 365 : 30;
    const periodEnd = new Date(Date.now() + periodDays * 24 * 60 * 60 * 1000);

    const subscription = await prisma.subscription.upsert({
      where: { userId: req.user!.id },
      update: {
        planTier: parsed.planTier,
        billingCycle: parsed.billingCycle,
        status: 'ACTIVE',
        monthlyPriceCents:
          (parsed.billingCycle === 'ANNUAL'
            ? plan.annualMonthlyPriceUsd
            : plan.monthlyPriceUsd) * 100,
        seatsLimit: plan.seatsLimit,
        storageLimitMb: plan.storageLimitMb,
        apiCallsLimit: plan.apiCallsLimit,
        currentPeriodStart: new Date(),
        currentPeriodEnd: periodEnd,
      },
      create: {
        userId: req.user!.id,
        planTier: parsed.planTier,
        billingCycle: parsed.billingCycle,
        status: 'ACTIVE',
        monthlyPriceCents:
          (parsed.billingCycle === 'ANNUAL'
            ? plan.annualMonthlyPriceUsd
            : plan.monthlyPriceUsd) * 100,
        seatsLimit: plan.seatsLimit,
        storageLimitMb: plan.storageLimitMb,
        apiCallsLimit: plan.apiCallsLimit,
        currentPeriodEnd: periodEnd,
      },
    });

    const invoice = await prisma.invoice.create({
      data: {
        userId: req.user!.id,
        invoiceNumber: `INV-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`,
        amountCents,
        currency: 'USD',
        status: 'PAID',
        description: `JahanSaaS ${plan.name} (${parsed.billingCycle.toLowerCase()})`,
        paidAt: new Date(),
      },
    });

    await prisma.notification.create({
      data: {
        userId: req.user!.id,
        title: `Plan Updated to ${plan.name}`,
        message: `Your subscription is active on ${parsed.billingCycle.toLowerCase()} billing.`,
        type: 'SUCCESS',
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'SUBSCRIPTION_CHANGED',
      targetType: 'Subscription',
      targetId: subscription.id,
      metadata: { planTier: parsed.planTier, billingCycle: parsed.billingCycle },
      req,
    });

    res.json({ success: true, subscription, invoice });
  } catch (err) {
    next(err);
  }
});

router.post('/api-keys', async (req, res, next) => {
  try {
    const parsed = apiKeyCreateSchema.parse(req.body);
    const activeCount = await prisma.apiKey.count({
      where: { userId: req.user!.id, revokedAt: null },
    });
    if (activeCount >= 5) {
      res.status(400).json({
        success: false,
        error: 'Maximum of 5 active API keys allowed per workspace',
      });
      return;
    }

    const rawSecret = `js_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = rawSecret.slice(0, 15);

    const apiKey = await prisma.apiKey.create({
      data: {
        userId: req.user!.id,
        name: sanitizePlainText(parsed.name, 50),
        keyPrefix,
        keyHash: hashToken(rawSecret),
        scopes: parsed.scopes,
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'API_KEY_CREATED',
      targetType: 'ApiKey',
      targetId: apiKey.id,
      severity: 'WARN',
      req,
    });

    res.status(201).json({
      success: true,
      apiKey,
      plainTextKey: rawSecret,
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/api-keys/:id', async (req, res, next) => {
  try {
    const key = await prisma.apiKey.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
    });
    if (!key) {
      res.status(404).json({ success: false, error: 'API key not found' });
      return;
    }

    await prisma.apiKey.update({
      where: { id: key.id },
      data: { revokedAt: new Date() },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'API_KEY_REVOKED',
      targetType: 'ApiKey',
      targetId: key.id,
      severity: 'INFO',
      req,
    });

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.patch('/notifications/:id/read', async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.user!.id },
      data: { read: true },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/tickets', async (req, res, next) => {
  try {
    const parsed = ticketCreateSchema.parse(req.body);
    const ticket = await prisma.supportTicket.create({
      data: {
        userId: req.user!.id,
        subject: sanitizePlainText(parsed.subject, 120),
        category: parsed.category,
        priority: parsed.priority,
        description: sanitizePlainText(parsed.description, 2000),
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'SUPPORT_TICKET_CREATED',
      targetType: 'SupportTicket',
      targetId: ticket.id,
      req,
    });

    res.status(201).json({ success: true, ticket });
  } catch (err) {
    next(err);
  }
});

router.post('/records', async (req, res, next) => {
  try {
    const parsed = recordCreateSchema.parse(req.body);
    const record = await prisma.workspaceRecord.create({
      data: {
        userId: req.user!.id,
        vertical: parsed.vertical,
        title: sanitizePlainText(parsed.title, 100),
        code: sanitizePlainText(parsed.code, 32).toUpperCase(),
        status: parsed.status,
        metricLabel: sanitizePlainText(parsed.metricLabel, 40),
        metricValue: sanitizePlainText(parsed.metricValue, 40),
        notes: parsed.notes ? sanitizePlainText(parsed.notes, 300) : null,
      },
    });

    await prisma.usageMetric.updateMany({
      where: { userId: req.user!.id },
      data: {
        recordsCount: { increment: 1 },
        apiCallsUsed: { increment: 1 },
      },
    });

    res.status(201).json({ success: true, record });
  } catch (err) {
    next(err);
  }
});

router.delete('/records/:id', async (req, res, next) => {
  try {
    const deleted = await prisma.workspaceRecord.deleteMany({
      where: { id: req.params.id, userId: req.user!.id },
    });
    if (deleted.count === 0) {
      res.status(404).json({ success: false, error: 'Record not found' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
