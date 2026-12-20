import { NextResponse } from 'next/server';
import { vmStatus } from '@/lib/sandbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Live VM diagnostics for the Android Agent runtime — same data the agent's
 * vm_status tool reports: virtualization mode, RAM/disk (profile vs actual
 * host), persistent workspace usage and installed toolchains.
 */
export async function GET() {
  try {
    const status = await vmStatus();
    return NextResponse.json(status);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'vm status failed' },
      { status: 500 },
    );
  }
}
