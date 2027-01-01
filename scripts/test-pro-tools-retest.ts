// Re-test the 6 previously failing tool categories with corrected command shapes.
import { ensureLinuxVm, vmExecLinux } from '../src/lib/linux-vm';

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const SCRIPTS: Record<string, string> = {
  blender: `
cat > make_scene.py << 'EOF'
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=2)
bpy.ops.object.light_add(type='SUN', location=(4, -4, 8))
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = 16
sc.render.resolution_x = 320
sc.render.resolution_y = 240
sc.render.image_settings.file_format = 'PNG'
sc.render.filepath = '/root/workspace/probe/renders/frame'
bpy.ops.render.render(write_still=True)
print('RENDER_DONE')
EOF
mkdir -p renders && blender --background --python make_scene.py 2>&1 | grep -E 'Saved|Error|RENDER_DONE' | tail -4 && ls -la renders/`,

  rojo: `
rm -rf roblox && mkdir -p roblox/src/server
cat > roblox/default.project.toml << 'EOF'
name = "probe-game"
version = "0.1.0"
[build]
out = "build.rbxlx"
EOF
cat > roblox/src/server/init.server.lua << 'EOF'
print("hello from rojo server script")
EOF
PROJ=roblox; [ -f "$PROJ" ] || PROJ=$(find roblox -maxdepth 2 \( -name 'default.project.toml' -o -name '*.project.toml' \) | head -1); rojo build "$PROJ" -o roblox/build.rbxlx 2>&1 | tail -3 && ls -la roblox/build.rbxlx`,

  pdf: `convert -size 612x792 xc:white -pointsize 24 -fill black -annotate +50+100 'Probe PDF page' probe.pdf 2>&1 | tail -2; pdfinfo probe.pdf | head -5; qpdf --empty --pages probe.pdf 1 -- probe_split.pdf 2>&1 | tail -2; ls -la probe_split.pdf`,

  pandoc: `pandoc -f markdown -t html -o doc.html doc.md 2>&1 | tail -3; head -4 doc.html`,

  nextpnr: `yosys -p "read_verilog counter.v; synth_ice40 -top counter; write_json ice.json" 2>&1 | tail -2 && nextpnr-ice40 --up5k --package sg48 --json ice.json --asc placed.asc 2>&1 | grep -E 'Max frequency|ERROR|Program finished' | tail -4 && ls -la placed.asc`,

  arduino: `arduino-cli version | head -1 && arduino-cli core update-index 2>&1 | tail -2`,
};

async function main() {
  const ok = await ensureLinuxVm();
  if (!ok) { console.error('VM unavailable'); process.exit(1); }
  let pass = 0, fail = 0;
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const res = await vmExecLinux(`cd /root/workspace/probe && bash -c ${q(script)}`, { timeoutMs: 300_000, maxBuffer: 2 * 1024 * 1024 });
    const success = res.code === 0;
    if (success) pass++; else fail++;
    console.log(`\n=== ${name}: ${success ? 'PASS' : 'FAIL'} ===`);
    console.log(res.stdout.split('\n').slice(-10).join('\n'));
    if (!success && res.stderr) console.log('ERR:', res.stderr.slice(0, 300));
  }
  console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
}

void main();
