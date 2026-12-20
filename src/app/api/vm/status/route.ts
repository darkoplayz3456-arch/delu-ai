import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { vmStatus } from '@/lib/sandbox';
import { nativeExecAvailable } from '@/lib/workspace';
import { vmUsedBytes, vmFileCount } from '@/lib/vmfs';
import { getSessionUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Live VM diagnostics — virtualization mode (native engine vs cloud VM),
 * profile specs (16 GB RAM / 50 GB disk), persistent workspace usage and the
 * installed toolchains. The Files/Terminal panels use `mode` to decide which
 * features to show.
 */
export async function GET(req: NextRequest) {
  const status = await vmStatus();
  const native = await nativeExecAvailable();
  let used = 0;
  let files = 0;
  try {
    const user = await getSessionUser(req);
    if (user) {
      used = await vmUsedBytes(user.id);
      files = await vmFileCount(user.id);
    }
  } catch { /* guest */ }
  return NextResponse.json({
    ...status,
    mode: native ? 'native' : 'cloud',
    profile: { ramGb: 16, diskGb: 50, cores: 8 },
    vm: { usedBytes: used, files, quotaBytes: 500 * 1024 * 1024 },
  });
}
