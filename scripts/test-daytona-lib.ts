/**
 * E2E test of the rewritten Daytona integration through the app's own libs.
 * Run: DELU_QUIET_DB=1 bun scripts/test-daytona-lib.ts
 */
process.env.DELU_QUIET_DB = '1';

async function main() {
  const { daytonaShell, daytonaRunCode, daytonaStatus } = await import('../src/lib/daytona');
  const userId = process.argv[2] || 'cmwzvgjfd0001oyhs9nro231w';

  console.log('— status —');
  console.log(await daytonaStatus(userId));

  console.log('\n— shell: probe environment —');
  const r1 = await daytonaShell(userId, 'whoami && pwd && uname -a | cut -c1-80 && node --version && python3 --version');
  console.log('used:', r1.used, 'ok:', r1.ok, '\n' + (r1.output || r1.error || '').slice(0, 500));

  console.log('\n— shell: INSTALL things (pip + npm) —');
  const r2 = await daytonaShell(userId, 'pip3 install --quiet cowsay 2>&1 | tail -1; python3 -c "import cowsay; cowsay.cow(\'pip works\')" 2>&1 | head -3; npm install --silent left-pad 2>&1 | tail -1; node -e "console.log(\'npm pkg version:\', require(\'left-pad\')(\'x\',5,\'.\'))"');
  console.log('used:', r2.used, 'ok:', r2.ok, '\n' + (r2.output || r2.error || '').slice(0, 600));

  console.log('\n— runCode: node —');
  const r3 = await daytonaRunCode(userId, 'javascript', 'const fs=require("fs"); fs.writeFileSync("hello-from-cloud.txt","written by cloud VM\\n"); console.log("node exec OK, files:", fs.readdirSync(".").slice(0,6).join(", "))');
  console.log('used:', r3.used, 'ok:', r3.ok, '\n' + (r3.output || r3.error || '').slice(0, 400));

  console.log('\n— runCode: python —');
  const r4 = await daytonaRunCode(userId, 'python', 'import sys, requests\nprint("python exec OK", sys.version.split()[0])');
  console.log('used:', r4.used, 'ok:', r4.ok, '\n' + (r4.output || r4.error || '').slice(0, 400));

  console.log('\n— sync check: did files flow back to VFS? —');
  const { vmReadText } = await import('../src/lib/vmfs');
  const back = await vmReadText(userId, 'hello-from-cloud.txt');
  console.log('hello-from-cloud.txt in VFS:', back.ok ? JSON.stringify(back.text) : '(not synced)');

  console.log('\nDAYTONA LIB E2E COMPLETE');
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
