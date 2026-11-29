import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { PLANS, type PlanTier } from '../lib/plans';
import { requireAuth, requireRole } from '../middleware/auth';
import { sanitizePlainText } from '../utils/sanitize';
import { recordAuditLog } from '../utils/audit';

const router = Router();

router.use(requireAuth);
router.use(requireRole('ADMIN', 'SUPER_ADMIN'));

const updateUserSchema = z.object({
  role: z.enum(['USER', 'ADMIN', 'SUPER_ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING']).optional(),
  planTier: z.enum(['STARTER', 'PRO', 'ENTERPRISE']).optional(),
});

const flagUpdateSchema = z.object({
  enabled: z.boolean(),
  rolloutPercent: z.number().int().min(0).max(100).optional(),
});

const inquiryStatusSchema = z.object({
  status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED']),
});

const ticketUpdateSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  adminNotes: z.string().max(1000).optional(),
});

router.get('/overview', async (_req, res, next) => {
  try {
    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      subscriptions,
      openTickets,
      newInquiries,
      recentAuditCount,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { status: 'ACTIVE' } }),
      prisma.user.count({ where: { status: 'SUSPENDED' } }),
      prisma.subscription.findMany({ where: { status: 'ACTIVE' } }),
      prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      prisma.leadInquiry.count({ where: { status: 'NEW' } }),
      prisma.auditLog.count({
        where: {
          severity: { in: ['WARN', 'CRITICAL'] },
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      }),
    ]);

    const mrrCents = subscriptions.reduce((sum: number, sub: { monthlyPriceCents: number }) => sum + sub.monthlyPriceCents, 0);

    res.json({
      success: true,
      kpis: {
        totalUsers,
        activeUsers,
        suspendedUsers,
        activeSubscriptions: subscriptions.length,
        mrrUsd: Number((mrrCents / 100).toFixed(2)),
        arrUsd: Number(((mrrCents * 12) / 100).toFixed(2)),
        openTickets,
        newInquiries,
        securityAlerts24h: recentAuditCount,
        uptimeSla: '99.98%',
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? sanitizePlainText(req.query.q, 60) : '';
    const role = typeof req.query.role === 'string' ? req.query.role : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';

    const users = await prisma.user.findMany({
      where: {
        ...(q
          ? {
              OR: [
                { name: { contains: q } },
                { email: { contains: q } },
                { companyName: { contains: q } },
              ],
            }
          : {}),
        ...(role ? { role } : {}),
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        vertical: true,
        companyName: true,
        status: true,
        lastLoginAt: true,
        createdAt: true,
        subscription: {
          select: {
            planTier: true,
            billingCycle: true,
            status: true,
            monthlyPriceCents: true,
          },
        },
      },
    });

    res.json({ success: true, users });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', async (req, res, next) => {
  try {
    const parsed = updateUserSchema.parse(req.body);
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target) {
      res.status(404).json({ success: false, error: 'Target user not found' });
      return;
    }

    if (target.id === req.user!.id && parsed.status === 'SUSPENDED') {
      res.status(400).json({ success: false, error: 'You cannot suspend your own account' });
      return;
    }

    // Only SUPER_ADMIN can assign or modify ADMIN / SUPER_ADMIN roles
    if (
      parsed.role &&
      (parsed.role !== target.role) &&
      (parsed.role === 'SUPER_ADMIN' ||
        parsed.role === 'ADMIN' ||
        target.role === 'SUPER_ADMIN' ||
        target.role === 'ADMIN') &&
      req.user!.role !== 'SUPER_ADMIN'
    ) {
      res.status(403).json({
        success: false,
        error: 'Only SUPER_ADMIN may modify administrative roles',
      });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        ...(parsed.role ? { role: parsed.role } : {}),
        ...(parsed.status ? { status: parsed.status } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        vertical: true,
        companyName: true,
        status: true,
      },
    });

    if (parsed.status === 'SUSPENDED') {
      await prisma.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    if (parsed.planTier) {
      const plan = PLANS[parsed.planTier as PlanTier];
      await prisma.subscription.upsert({
        where: { userId: target.id },
        update: {
          planTier: parsed.planTier,
          monthlyPriceCents: plan.monthlyPriceUsd * 100,
          seatsLimit: plan.seatsLimit,
          storageLimitMb: plan.storageLimitMb,
          apiCallsLimit: plan.apiCallsLimit,
          status: 'ACTIVE',
        },
        create: {
          userId: target.id,
          planTier: parsed.planTier,
          billingCycle: 'MONTHLY',
          status: 'ACTIVE',
          monthlyPriceCents: plan.monthlyPriceUsd * 100,
          seatsLimit: plan.seatsLimit,
          storageLimitMb: plan.storageLimitMb,
          apiCallsLimit: plan.apiCallsLimit,
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });
    }

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'ADMIN_USER_UPDATED',
      targetType: 'User',
      targetId: target.id,
      severity: parsed.role || parsed.status === 'SUSPENDED' ? 'WARN' : 'INFO',
      metadata: parsed,
      req,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    next(err);
  }
});

router.get('/audit-logs', async (req, res, next) => {
  try {
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';
    const logs = await prisma.auditLog.findMany({
      where: severity ? { severity } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 80,
    });
    res.json({ success: true, logs });
  } catch (err) {
    next(err);
  }
});

router.get('/flags', async (_req, res, next) => {
  try {
    const flags = await prisma.featureFlag.findMany({ orderBy: { key: 'asc' } });
    res.json({ success: true, flags });
  } catch (err) {
    next(err);
  }
});

router.patch('/flags/:key', async (req, res, next) => {
  try {
    const parsed = flagUpdateSchema.parse(req.body);
    const flag = await prisma.featureFlag.update({
      where: { key: req.params.key },
      data: {
        enabled: parsed.enabled,
        ...(parsed.rolloutPercent !== undefined ? { rolloutPercent: parsed.rolloutPercent } : {}),
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'FEATURE_FLAG_UPDATED',
      targetType: 'FeatureFlag',
      targetId: flag.key,
      severity: 'WARN',
      metadata: parsed,
      req,
    });

    res.json({ success: true, flag });
  } catch (err) {
    next(err);
  }
});

router.get('/inquiries', async (_req, res, next) => {
  try {
    const inquiries = await prisma.leadInquiry.findMany({
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    res.json({ success: true, inquiries });
  } catch (err) {
    next(err);
  }
});

router.patch('/inquiries/:id', async (req, res, next) => {
  try {
    const parsed = inquiryStatusSchema.parse(req.body);
    const inquiry = await prisma.leadInquiry.update({
      where: { id: req.params.id },
      data: { status: parsed.status },
    });
    res.json({ success: true, inquiry });
  } catch (err) {
    next(err);
  }
});

router.get('/tickets', async (_req, res, next) => {
  try {
    const tickets = await prisma.supportTicket.findMany({
      orderBy: { createdAt: 'desc' },
      take: 60,
      include: {
        user: {
          select: { name: true, email: true, companyName: true },
        },
      },
    });
    res.json({ success: true, tickets });
  } catch (err) {
    next(err);
  }
});

router.patch('/tickets/:id', async (req, res, next) => {
  try {
    const parsed = ticketUpdateSchema.parse(req.body);
    const ticket = await prisma.supportTicket.update({
      where: { id: req.params.id },
      data: {
        status: parsed.status,
        ...(parsed.adminNotes !== undefined
          ? { adminNotes: sanitizePlainText(parsed.adminNotes, 1000) }
          : {}),
      },
    });

    await recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'TICKET_TRIAGED',
      targetType: 'SupportTicket',
      targetId: ticket.id,
      req,
    });

    res.json({ success: true, ticket });
  } catch (err) {
    next(err);
  }
});

export default router;
