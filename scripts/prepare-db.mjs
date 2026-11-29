import fs from 'node:fs';
import path from 'node:path';

const schemaPath = path.resolve(process.cwd(), 'prisma', 'schema.prisma');
const dbUrl = process.env.DATABASE_URL || '';
const provider =
  process.env.DATABASE_PROVIDER === 'postgresql' ||
  dbUrl.startsWith('postgres://') ||
  dbUrl.startsWith('postgresql://')
    ? 'postgresql'
    : 'sqlite';

const schema = fs.readFileSync(schemaPath, 'utf8');
const updated = schema.replace(
  /provider\s*=\s*"(sqlite|postgresql)"/,
  `provider = "${provider}"`
);

if (updated !== schema) {
  fs.writeFileSync(schemaPath, updated, 'utf8');
  console.log(`[prepare-db] Configured Prisma provider: ${provider}`);
} else {
  console.log(`[prepare-db] Prisma provider already set to: ${provider}`);
}
