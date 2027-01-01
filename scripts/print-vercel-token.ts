import { getSecret } from '../src/lib/secrets';
const t = getSecret('VERCEL_TOKEN') ?? '';
if (!t) throw new Error('VERCEL_TOKEN not found in vault');
process.stdout.write(t);
