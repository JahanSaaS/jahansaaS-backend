import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import type { RoleType } from '../lib/plans';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../utils/tokens';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: RoleType;
  vertical: string;
  companyName: string;
  status: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;

    const token = cookieToken || bearerToken;
    if (!token) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    const decoded = verifyAccessToken(token);
    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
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

    if (!user) {
      res.status(401).json({ success: false, error: 'Account no longer exists' });
      return;
    }

    if (user.status === 'SUSPENDED') {
      res.status(403).json({
        success: false,
        error: 'Account suspended. Contact JahanSaaS security support.',
      });
      return;
    }

    req.user = {
      ...user,
      role: user.role as RoleType,
    };
    next();
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired session token' });
  }
}

export function requireRole(...allowedRoles: RoleType[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        error: 'Insufficient permissions for this resource',
      });
      return;
    }

    next();
  };
}
