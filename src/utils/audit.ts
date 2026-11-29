import type { Request } from 'express';
import { prisma } from '../lib/prisma';

export interface AuditInput {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  severity?: 'INFO' | 'WARN' | 'CRITICAL';
  metadata?: Record<string, unknown>;
  req?: Request;
}

export async function recordAuditLog(input: AuditInput): Promise<void> {
  try {
    const ipAddress = input.req
      ? (input.req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ??
        input.req.ip ??
        'unknown')
      : undefined;
    const userAgent = input.req?.headers['user-agent']?.toString().slice(0, 250);

    await prisma.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        severity: input.severity ?? 'INFO',
        ipAddress: ipAddress ?? null,
        userAgent: userAgent ?? null,
        metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
      },
    });
  } catch (err) {
    console.error('[audit] Failed to write audit log:', err);
  }
}
