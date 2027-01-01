// Pro-tool live validation inside the VM: exercises the exact command shapes
// the tool registry generates. Run: bun scripts/test-pro-tools.ts
import { ensureLinuxVm, vmExecLinux } from '../src/lib/linux-vm';

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const SCRIPTS: Record<string, string> = {
  // 1. Verilog: counter + testbench → iverilog + vvp
  verilog: `
cat > counter.v << 'EOF'
module counter(input clk, input rst, output reg [3:0] count);
  always @(posedge clk or posedge rst)
    if (rst) count <= 4'd0; else count <= count + 1;
endmodule
EOF
cat > counter_tb.v << 'EOF'
module counter_tb;
  reg clk = 0; reg rst = 1; wire [3:0] count;
  counter dut(.clk(clk), .rst(rst), .count(count));
  always #5 clk = ~clk;
  initial begin
    #12 rst = 0;
    #100;
    $display("COUNT_FINAL=%0d", count);
    $finish;
  end
endmodule
EOF
iverilog -g2012 -o /tmp/sim.vvp counter.v counter_tb.v && vvp /tmp/sim.vvp | tail -3`,

  // 2. Verilator lint
  verilator: `verilator --lint-only -Wall --top-module counter counter.v 2>&1 | tail -4; echo "LINT_EXIT=$?"`,

  // 3. Yosys synth
  yosys: `yosys -p "read_verilog counter.v; synth -top counter; stat; write_json synth.json" 2>&1 | tail -6 && ls -la synth.json`,

  // 4. ngspice RC circuit
  spice: `
cat > rc.cir << 'EOF'
RC low-pass transient
V1 in 0 DC 0 PULSE(0 5 0 1u 1u 1 2)
R1 in out 1k
C1 out 0 1u
.tran 0.1m 5m
.print tran v(out)
.end
EOF
ngspice -b rc.cir 2>&1 | head -12`,

  // 5. Blender: create scene + render 1 frame 320x240
  blender: `
cat > make_scene.py << 'EOF'
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=2)
bpy.ops.object.light_add(type='SUN', location=(4, -4, 8))
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.samples = 16
sc.render.resolution_x = 320
sc.render.resolution_y = 240
sc.render.image_settings.file_format = 'PNG'
sc.render.filepath = '/root/workspace/probe_render.png'
bpy.ops.render.render(write_still=True)
print('RENDER_OK')
EOF
blender --background --python make_scene.py 2>&1 | tail -4 && ls -la probe_render.png`,

  // 6. Godot headless script
  godot: `
cat > probe.gd << 'EOF'
extends SceneTree
func _init():
    print("GODOT_SCRIPT_OK 2+2=", 2 + 2)
    quit()
EOF
godot --headless --script probe.gd 2>&1 | tail -3`,

  // 7. rojo build
  rojo: `
mkdir -p roblox/src/server roblox/src/client
cat > roblox/default.project.toml << 'EOF'
name = "probe-game"
version = "0.1.0"
[build]
out = "build.rbxlx"
[dependencies]
EOF
cat > roblox/src/server/init.server.lua << 'EOF'
print("hello from rojo server script")
EOF
rojo build roblox -o roblox/build.rbxlx 2>&1 | tail -3 && ls -la roblox/build.rbxlx`,

  // 8. lua
  lua: `lua5.4 -e 'print("LUA_OK", 7*6)' 2>&1`,

  // 9. sqlite
  sqlite: `sqlite3 probe.db "CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t(name) VALUES ('master');" && sqlite3 -json probe.db "SELECT * FROM t" | head -3`,

  // 10. graphviz + gnuplot
  diagrams: `echo 'digraph G { rankdir=LR; A -> B -> C; }' > g.dot && dot -Tpng g.dot -o g.png && echo DOT_OK && printf 'set terminal png size 320,200\nset output "p.png"\nplot sin(x)\n' > p.plt && gnuplot p.plt && echo GNUPLOT_OK`,

  // 11. OCR (render text image first via convert)
  ocr: `convert -size 320x80 xc:white -font DejaVu-Sans -point 24 -fill black -annotate +20+40 'HELLO MASTER 123' ocr.png 2>/dev/null || convert -size 320x80 xc:white -pointsize 24 -annotate +20+40 'HELLO MASTER 123' ocr.png; tesseract ocr.png stdout --psm 7 2>/dev/null | head -2`,

  // 12. ffmpeg chain
  ffmpeg: `ffmpeg -y -f lavfi -i testsrc=duration=2:size=320x240:rate=10 -f lavfi -i sine=frequency=440:duration=2 -shortest probe.mp4 2>/dev/null | tail -1; ffprobe -v error -show_entries format=duration -of json probe.mp4 | head -5 && ffmpeg -y -ss 1 -i probe.mp4 -frames:v 1 thumb.jpg 2>/dev/null && ls -la thumb.jpg`,

  // 13. PDF tools
  pdf: `echo '%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj
xref
0 4
trailer<</Size 4/Root 1 0 R>>
%%EOF' > probe.pdf; pdfinfo probe.pdf | head -4; qpdf --empty --pages probe.pdf 1 -- probe_split.pdf && echo QPDF_OK`,

  // 14. pandoc
  pandoc: `printf '# Hello Master\\n\\nWorld.\\n' > doc.md && pandoc -f md -t html -o doc.html doc.md && head -3 doc.html`,

  // 15. FPGA place and route (using yosys ice40 synth output)
  nextpnr: `yosys -p "read_verilog counter.v; synth_ice40 -top counter; write_json ice.json" 2>&1 | tail -2 && nextpnr-ice40 --ice40up5k_sg48 --json ice.json --asc placed.asc 2>&1 | tail -6 && ls -la placed.asc`,
};

async function main() {
  const ok = await ensureLinuxVm();
  if (!ok) { console.error('VM unavailable'); process.exit(1); }
  // Workspace dir
  const wsPut = await vmExecLinux('mkdir -p /root/workspace/probe && cd /root/workspace/probe && pwd', { timeoutMs: 20_000 });
  console.log('workspace:', wsPut.stdout.trim());
  let pass = 0, fail = 0;
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const res = await vmExecLinux(`cd /root/workspace/probe && bash -c ${q(script)}`, { timeoutMs: 150_000, maxBuffer: 2 * 1024 * 1024 });
    const success = res.code === 0;
    if (success) pass++; else fail++;
    console.log(`\n=== ${name}: ${success ? 'PASS' : 'FAIL'} ===`);
    console.log(res.stdout.split('\n').slice(-8).join('\n'));
    if (!success && res.stderr) console.log('ERR:', res.stderr.slice(0, 300));
  }
  console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
}

void main();
