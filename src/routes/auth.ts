import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { PLANS, type RoleType } from '../lib/plans';
import { requireAuth } from '../middleware/auth';
import { sanitizeEmail, sanitizePlainText } from '../utils/sanitize';
import { recordAuditLog } from '../utils/audit';
import {
  clearAuthCookies,
  generateCsrfToken,
  hashToken,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  setCsrfCookie,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/tokens';

const router = Router();

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[0-9]/, 'Password must include a number');

const registerSchema = z.object({
  name: z.string().min(2).max(60),
  email: z.string().email().max(254),
  password: passwordSchema,
  companyName: z.string().min(2).max(100),
  vertical: z
    .enum(['PHARMACY', 'SCHOOL', 'CLINIC', 'RETAIL', 'ENTERPRISE'])
    .default('ENTERPRISE'),
  phone: z.string().max(30).optional(),
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

async function issueSessionAndCookies(
  user: { id: string; email: string; role: string },
  req: Parameters<typeof recordAuditLog>[0]['req'],
  res: import('express').Response
) {
  const expiresAt = new Date(
    Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000
  );

  // Create session first with a temporary unique placeholder, then update with hash
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash: `pending_${cryptoRandom()}`,
      userAgent: req?.headers['user-agent']?.toString().slice(0, 250) ?? null,
      ipAddress:
        req?.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ??
        req?.ip ??
        null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role as RoleType,
  });
  const refreshToken = signRefreshToken({
    sub: user.id,
    sid: session.id,
  });

  await prisma.session.update({
    where: { id: session.id },
    data: { refreshTokenHash: hashToken(refreshToken) },
  });

  setAuthCookies(res, accessToken, refreshToken);
  const csrfToken = generateCsrfToken();
  setCsrfCookie(res, csrfToken);

  return { csrfToken };
}

function cryptoRandom(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

router.get('/csrf', (req, res) => {
  const existing = req.cookies?.jahansaas_csrf;
  const token = typeof existing === 'string' && existing.length >= 32 ? existing : generateCsrfToken();
  setCsrfCookie(res, token);
  res.json({ success: true, csrfToken: token });
});

router.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.parse(req.body);
    const email = sanitizeEmail(parsed.email);

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      res.status(409).json({ success: false, error: 'An account with this email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.password, 12);
    const starter = PLANS.STARTER;
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const user = await prisma.user.create({
      data: {
        name: sanitizePlainText(parsed.name, 60),
        email,
        passwordHash,
        role: 'USER', // Strictly enforce USER on self-registration
        vertical: parsed.vertical,
        companyName: sanitizePlainText(parsed.companyName, 100),
        phone: parsed.phone ? sanitizePlainText(parsed.phone, 30) : null,
        status: 'ACTIVE',
        emailVerified: true,
        subscription: {
          create: {
            planTier: 'STARTER',
            billingCycle: 'MONTHLY',
            status: 'ACTIVE',
            monthlyPriceCents: 0,
            seatsLimit: starter.seatsLimit,
            storageLimitMb: starter.storageLimitMb,
            apiCallsLimit: starter.apiCallsLimit,
            currentPeriodEnd: periodEnd,
          },
        },
        usageMetric: {
          create: {
            apiCallsUsed: 120,
            storageUsedMb: 12,
            activeSeats: 1,
            recordsCount: 1,
          },
        },
        notifications: {
          create: {
            title: 'Welcome to JahanSaaS Solutions',
            message: `Your ${parsed.vertical.toLowerCase()} workspace is provisioned with Starter tier security defaults.`,
            type: 'SUCCESS',
          },
        },
        workspaceRecords: {
          create: {
            vertical: parsed.vertical,
            title: `${sanitizePlainText(parsed.companyName, 60)} Primary Branch`,
            code: `BR-${Math.floor(1000 + Math.random() * 9000)}`,
            status: 'ACTIVE',
            metricLabel: 'Health Score',
            metricValue: '99.8%',
            notes: 'Initial tenant branch initialized on signup.',
          },
        },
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

    const { csrfToken } = await issueSessionAndCookies(user, req, res);

    await recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      action: 'USER_REGISTERED',
      targetType: 'User',
      targetId: user.id,
      severity: 'INFO',
      req,
    });

    res.status(201).json({
      success: true,
      user,
      csrfToken,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const email = sanitizeEmail(parsed.email);

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      await recordAuditLog({
        actorEmail: email,
        action: 'LOGIN_FAILED_UNKNOWN_EMAIL',
        targetType: 'Auth',
        severity: 'WARN',
        req,
      });
      res.status(401).json({ success: false, error: 'Invalid email or password' });
      return;
    }

    if (user.status === 'SUSPENDED') {
      res.status(403).json({
        success: false,
        error: 'Account suspended. Contact an administrator.',
      });
      return;
    }

    if (user.lockUntil && user.lockUntil > new Date()) {
      const minutesLeft = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
      res.status(423).json({
        success: false,
        error: `Account temporarily locked due to failed logins. Retry in ${minutesLeft} minute(s).`,
      });
      return;
    }

    const isMatch = await bcrypt.compare(parsed.password, user.passwordHash);
    if (!isMatch) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= 5;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockUntil: shouldLock ? new Date(Date.now() + 15 * 60 * 1000) : null,
        },
      });

      await recordAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        action: shouldLock ? 'ACCOUNT_LOCKED_BRUTE_FORCE' : 'LOGIN_FAILED_BAD_PASSWORD',
        targetType: 'User',
        targetId: user.id,
        severity: shouldLock ? 'CRITICAL' : 'WARN',
        req,
      });

      res.status(401).json({ success: false, error: 'Invalid email or password' });
      return;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockUntil: null,
        lastLoginAt: new Date(),
      },
    });

    const { csrfToken } = await issueSessionAndCookies(user, req, res);

    await recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      action: 'LOGIN_SUCCESS',
      targetType: 'User',
      targetId: user.id,
      severity: 'INFO',
      req,
    });

    res.json({
      success: true,
      csrfToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        vertical: user.vertical,
        companyName: user.companyName,
        status: user.status,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!refreshToken) {
      res.status(401).json({ success: false, error: 'Refresh token missing' });
      return;
    }

    const decoded = verifyRefreshToken(refreshToken);
    const tokenHash = hashToken(refreshToken);

    const session = await prisma.session.findUnique({
      where: { id: decoded.sid },
      include: { user: true },
    });

    if (
      !session ||
      session.revokedAt ||
      session.expiresAt < new Date() ||
      session.refreshTokenHash !== tokenHash ||
      session.user.status === 'SUSPENDED'
    ) {
      clearAuthCookies(res);
      res.status(401).json({ success: false, error: 'Session expired or revoked' });
      return;
    }

    const newAccessToken = signAccessToken({
      sub: session.user.id,
      email: session.user.email,
      role: session.user.role as RoleType,
    });
    const newRefreshToken = signRefreshToken({
      sub: session.user.id,
      sid: session.id,
    });

    await prisma.session.update({
      where: { id: session.id },
      data: {
        refreshTokenHash: hashToken(newRefreshToken),
        expiresAt: new Date(
          Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000
        ),
      },
    });

    setAuthCookies(res, newAccessToken, newRefreshToken);
    const csrfToken = generateCsrfToken();
    setCsrfCookie(res, csrfToken);

    res.json({
      success: true,
      csrfToken,
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
        vertical: session.user.vertical,
        companyName: session.user.companyName,
        status: session.user.status,
      },
    });
  } catch {
    clearAuthCookies(res);
    res.status(401).json({ success: false, error: 'Invalid refresh token' });
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        vertical: true,
        companyName: true,
        phone: true,
        status: true,
        emailVerified: true,
        lastLoginAt: true,
        createdAt: true,
        subscription: true,
      },
    });
    res.json({ success: true, user });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const parsed = changePasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }

    const ok = await bcrypt.compare(parsed.currentPassword, user.passwordHash);
    if (!ok) {
      res.status(400).json({ success: false, error: 'Current password is incorrect' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.newPassword, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      action: 'PASSWORD_CHANGED',
      targetType: 'User',
      targetId: user.id,
      severity: 'INFO',
      req,
    });

    res.json({ success: true, message: 'Password updated securely' });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof refreshToken === 'string' && refreshToken) {
    await prisma.session
      .updateMany({
        where: { refreshTokenHash: hashToken(refreshToken) },
        data: { revokedAt: new Date() },
      })
      .catch(() => undefined);
  }
  clearAuthCookies(res);
  res.json({ success: true, message: 'Signed out cleanly' });
});

export default router;
