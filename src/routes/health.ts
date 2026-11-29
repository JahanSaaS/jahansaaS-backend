import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';

const router = Router();

router.get('/', async (_req, res) => {
  const start = Date.now();
  let dbStatus: 'connected' | 'disconnected' = 'disconnected';

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = 'connected';
  } catch {
    dbStatus = 'disconnected';
  }

  const mem = process.memoryUsage();
  const statusCode = dbStatus === 'connected' ? 200 : 503;

  res.status(statusCode).json({
    status: dbStatus === 'connected' ? 'OK' : 'DEGRADED',
    service: 'jahansaas-api',
    version: '2.0.0',
    environment: env.NODE_ENV,
    database: dbStatus,
    latencyMs: Date.now() - start,
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMb: Number((mem.heapUsed / 1024 / 1024).toFixed(2)),
    timestamp: new Date().toISOString(),
  });
});

export default router;
