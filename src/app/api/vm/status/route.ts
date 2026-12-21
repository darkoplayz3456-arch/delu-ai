import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { vmStatus } from '@/lib/sandbox';
import { nativeExecAvailable } from '@/lib/workspace';
import { vmUsedBytes, vmFileCount } from '@/lib/vmfs';
import { getSessionUser } from '@/lib/auth';
import { getDaytonaKey } from '@/lib/daytona';
import { recycleTelemetry } from '@/lib/vm-recycler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Live VM diagnostics — virtualization mode (full Linux VM vs cloud VM),
 * profile specs (16 GB RAM / 256 GB disk / 8 vCPU), persistent workspace usage
 * and the installed toolchains. The Files/Terminal panels use `mode` to decide
 * which features to show.
 *
 * Also reports which provider actually serves the user's VM requests
 * (`provider`: the Daytona cloud VM when configured and the host has no native
 * exec, otherwise the built-in local VM) plus the cloud recycle-pool telemetry.
 */
export async function GET(req: NextRequest) {
  const status = await vmStatus();
  const native = await nativeExecAvailable();
  const { source } = await getDaytonaKey().catch(() => ({ source: 'none' as const }));
  const daytonaConfigured = source !== 'none';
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
    provider: !native && daytonaConfigured ? 'daytona' : 'local',
    profile: { ramGb: 16, diskGb: 256, cores: 8 },
    vm: { usedBytes: used, files, quotaBytes: 2 * 1024 * 1024 * 1024 },
    pool: recycleTelemetry(),
  });
}
