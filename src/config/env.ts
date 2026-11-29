import dotenv from 'dotenv';
import crypto from 'node:crypto';
import { z } from 'zod';

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  DATABASE_URL: z.string().min(1).default('file:./dev.db'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(isProd ? 32 : 16)
    .default(
      isProd ? '' : crypto.createHash('sha256').update('jahansaas-dev-access-secret').digest('hex')
    ),
  JWT_REFRESH_SECRET: z
    .string()
    .min(isProd ? 32 : 16)
    .default(
      isProd ? '' : crypto.createHash('sha256').update('jahansaas-dev-refresh-secret').digest('hex')
    ),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  CSRF_SECRET: z
    .string()
    .min(isProd ? 24 : 12)
    .default(isProd ? '' : 'jahansaas-dev-csrf-secret-key'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:3000'),
  FRONTEND_URL: z.string().optional().default(''),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default(isProd ? 'none' : 'lax'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  SEED_DEMO_DATA: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  allowedOrigins: [
    ...parsed.data.CORS_ORIGINS.split(','),
    ...(parsed.data.FRONTEND_URL ? parsed.data.FRONTEND_URL.split(',') : []),
  ]
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
};
