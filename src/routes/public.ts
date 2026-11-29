import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { PLANS } from '../lib/plans';
import { sanitizeEmail, sanitizePlainText } from '../utils/sanitize';
import { recordAuditLog } from '../utils/audit';

const router = Router();

const contactSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(254),
  phone: z.string().max(30).optional().default(''),
  company: z.string().max(120).optional().default(''),
  vertical: z
    .enum(['PHARMACY', 'SCHOOL', 'CLINIC', 'RETAIL', 'ENTERPRISE'])
    .optional()
    .default('ENTERPRISE'),
  subject: z.string().min(3).max(160),
  message: z.string().min(10).max(2000),
});

router.get('/plans', (_req, res) => {
  res.json({
    success: true,
    plans: Object.values(PLANS),
  });
});

router.get('/flags', async (_req, res, next) => {
  try {
    const flags = await prisma.featureFlag.findMany({
      select: { key: true, enabled: true, rolloutPercent: true },
    });
    res.json({ success: true, flags });
  } catch (err) {
    next(err);
  }
});

router.post('/contact', async (req, res, next) => {
  try {
    const parsed = contactSchema.parse(req.body);
    const inquiry = await prisma.leadInquiry.create({
      data: {
        name: sanitizePlainText(parsed.name, 80),
        email: sanitizeEmail(parsed.email),
        phone: parsed.phone ? sanitizePlainText(parsed.phone, 30) : null,
        company: parsed.company ? sanitizePlainText(parsed.company, 120) : null,
        vertical: parsed.vertical,
        subject: sanitizePlainText(parsed.subject, 160),
        message: sanitizePlainText(parsed.message, 2000),
        status: 'NEW',
      },
      select: {
        id: true,
        vertical: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      actorEmail: sanitizeEmail(parsed.email),
      action: 'LEAD_INQUIRY_SUBMITTED',
      targetType: 'LeadInquiry',
      targetId: inquiry.id,
      severity: 'INFO',
      req,
    });

    res.status(201).json({
      success: true,
      inquiryId: inquiry.id,
      message: 'Your inquiry has been received. Our Solutions team will respond within 24 hours.',
    });
  } catch (err) {
    next(err);
  }
});

export default router;
