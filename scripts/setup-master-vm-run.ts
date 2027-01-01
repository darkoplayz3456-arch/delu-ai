/**
 * Boots the Linux VM (Debian 13, real root) and runs the Master toolchain
 * installer inside it, streaming output to stdout. Long-running: designed to
 * be launched in the background while other work proceeds.
 * Run: bun scripts/setup-master-vm-run.ts
 */
import { ensureLinuxVm, vmExecLinux } from '../src/lib/linux-vm';

async function main() {
  const ok = await ensureLinuxVm();
  console.log(`[setup-master-vm] VM ensure=${ok}`);
  if (!ok) {
    console.error('[setup-master-vm] VM unavailable — aborting');
    process.exit(1);
  }
  // Push the installer into the VM filesystem, then execute it.
  const { readFileSync, writeFileSync } = await import('fs');
  const script = readFileSync('/home/z/my-project/scripts/setup-master-vm.sh', 'utf8');
  writeFileSync('/tmp/setup-master-vm.sh', script);
  const put = await vmExecLinux('mkdir -p /root && cat > /root/setup-master-vm.sh << "EOFSCRIPT"\n' + script + '\nEOFSCRIPT\nchmod +x /root/setup-master-vm.sh && echo SCRIPT_IN_PLACE', { timeoutMs: 30_000 });
  if (put.code !== 0 || !put.stdout.includes('SCRIPT_IN_PLACE')) {
    console.error('[setup-master-vm] failed to write script into VM:', put.stderr?.slice(0, 400));
    process.exit(1);
  }
  console.log('[setup-master-vm] installer staged, running (this takes many minutes)...');
  const res = await vmExecLinux('bash /root/setup-master-vm.sh 2>&1', { timeoutMs: 40 * 60_000, maxBuffer: 8 * 1024 * 1024 });
  console.log(res.stdout);
  if (res.stderr) console.error(res.stderr);
  console.log(`[setup-master-vm] exit code ${res.code}, timedOut=${res.timedOut}`);
}

void main();
