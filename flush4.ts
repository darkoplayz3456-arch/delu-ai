import { PrismaClient } from '@prisma/client';
import { flushDbNow } from './src/lib/dbsync';
async function main() {
  const db = new PrismaClient({ datasourceUrl: 'file:/tmp/delu-data/custom.db', log: ['error'] });
  await flushDbNow(db as never, '/tmp/delu-data/custom.db');
  console.log('FLUSHED');
  await db.$disconnect();
  process.exit(0);
}
void main();
