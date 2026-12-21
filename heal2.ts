import { PrismaClient } from '@prisma/client';
import { patchSchemaAtBoot } from './src/lib/dbsync';
import { flushDbNow } from './src/lib/dbsync';

async function main() {
  const db = new PrismaClient({ datasourceUrl: 'file:/tmp/delu-data/custom.db', log: ['error'] });
  const changed = await patchSchemaAtBoot(db as never);
  console.log('HEALED:', changed);
  const admins = await db.$queryRawUnsafe<{ id: string; email: string; role: string; plan: string }[]>(
    "SELECT id, email, role, plan FROM User WHERE email = 'darkoplayz3456@gmail.com'",
  );
  console.log('ADMIN ROWS:', JSON.stringify(admins));
  await flushDbNow(db as never, '/tmp/delu-data/custom.db');
  console.log('FLUSHED');
  await db.$disconnect();
}
void main();
