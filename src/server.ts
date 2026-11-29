import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './lib/prisma';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`🚀 JahanSaaS API v2.0 running on port ${env.PORT} (${env.NODE_ENV})`);
  console.log(`❤️ Health Check: http://localhost:${env.PORT}/api/health`);
});

async function shutdown(signal: string) {
  console.log(`[server] Received ${signal}. Closing HTTP server...`);
  server.close(async () => {
    await prisma.$disconnect();
    console.log('[server] Clean shutdown complete.');
    process.exit(0);
  });

  setTimeout(() => {
    console.error('[server] Forced shutdown after timeout.');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
