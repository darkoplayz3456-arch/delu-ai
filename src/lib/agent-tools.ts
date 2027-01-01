import { execFile } from 'child_process';
import path from 'path';
import { runShell } from './sandbox';
import { nativeExecAvailable, syncDbToDisk, syncDiskToDb } from './workspace';
import { mkdir } from 'fs/promises';
import type { ToolDef } from './types';

/**
 * MASTER'S PRO TOOLBELT — the deep tool registry that pushes the agent past
 * 100 real tools. Every tool here maps to a REAL binary verified inside the
 * Debian VM (or on the host for the couple of host-only paths). No stubs: if
 * the binary is missing, the tool says so honestly.
 *
 * Execution model: shell-wrapped tools run via runShell (the Debian VM chroot
 * as real root, cwd = workspace), with the DB VFS synced down before and back
 * after so every file tool sees the same persistent workspace.
 */

const MAX_OUTPUT = 12_000;
const DEFAULT_TIMEOUT = 300_000;

// ---------------- helpers ----------------

function safeRel(value: unknown): string | null {
  const s = String(value ?? '').trim();
  if (!s || s.startsWith('/') || s.split('/').includes('..')) return null;
  return s;
}

function need(value: unknown, label: string): string {
  const s = String(value ?? '').trim();
  if (!s) throw new Error(`Missing required parameter: ${label}`);
  return s;
}

function shQuote(s: string): string {
  // Single-quote safely for bash -c contexts.
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

async function runInWorkspace(
  userId: string,
  command: string,
  timeoutMs = DEFAULT_TIMEOUT,
): Promise<{ ok: boolean; output: string }> {
  const root = userId ? await syncDbToDisk(userId) : undefined;
  const started = Date.now();
  const r = await runShell(command, { hostWorkspace: root });
  if (userId && (await nativeExecAvailable())) {
    await syncDiskToDb(userId, started - 500).catch(() => undefined);
  }
  const body = [r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join('\n');
  const output = (body || r.error || (r.ok ? '(no output)' : 'command failed')).slice(0, MAX_OUTPUT);
  return { ok: Boolean(r.ok) && !r.timedOut, output };
}

async function hostRun(bin: string, args: string[], cwd?: string, timeoutMs = 180_000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = `${stderr || stdout || err.message}`.slice(0, MAX_OUTPUT);
        resolve({ ok: false, output: msg });
        return;
      }
      resolve({ ok: true, output: `${stdout || ''}${stderr ? `\n${stderr}` : ''}`.trim().slice(0, MAX_OUTPUT) });
    });
  });
}

interface ExtraTool {
  def: ToolDef;
  run: (args: Record<string, unknown>, userId: string) => Promise<{ ok: boolean; output: string }>;
}

/** Shell-wrapper builder: params → validated bash command in the workspace. */
function sh(
  name: string,
  description: string,
  params: Record<string, unknown>,
  required: string[],
  build: (a: Record<string, unknown>) => Promise<string> | string,
): ExtraTool {
  return {
    def: { name, description, parameters: { type: 'object', properties: params, required } },
    run: async (a, userId) => runInWorkspace(userId, await build(a)),
  };
}

const str = (d: string) => ({ type: 'string', description: d });
const num = (d: string) => ({ type: 'number', description: d });
const bool = (d: string) => ({ type: 'boolean', description: d });

// ---------------- the registry ----------------

export const EXTRA_TOOLS: ExtraTool[] = [
  // ============ 3D & ANIMATION — Blender + Godot ============
  sh('blender_run_script',
    'Run a headless Blender (bpy) Python script inside Blender 4.x. The script receives a fully scriptable bpy context. Use for modeling, rigging, animation, materials, modifiers, scene setup. The script file must be saved in the workspace first (write_file). Returns stdout. Blender runs with --background (no GUI).',
    { script: str('Path to the .py file in the workspace (uses bpy)'), blend: str('Optional .blend file to open first') },
    ['script'],
    (a) => {
      const s = safeRel(a.script);
      if (!s) throw new Error('script must be a relative workspace path');
      const b = safeRel(a.blend);
      return `blender --background ${b ? shQuote(b) : ''} --python ${shQuote(s)} 2>&1 | tail -60`;
    }),
  sh('blender_render',
    'Render frames from a .blend file with Blender headless (Cycles or Eevee). Writes PNGs into the workspace output folder and returns the render log. Set engine to CYCLES or BLENDER_EEVEE_NEXT, resolution in px, frame range for animation.',
    { blend: str('.blend file path in the workspace'), engine: str('CYCLES (default) or BLENDER_EEVEE_NEXT'), width: num('Horizontal resolution px (default 1920)'), height: num('Vertical resolution px (default 1080)'), frame_start: num('First frame (default 1)'), frame_end: num('Last frame (default 1 — still render)'), output: str('Output folder in workspace (default renders/)') },
    ['blend'],
    (a) => {
      const b = safeRel(a.blend);
      if (!b) throw new Error('blend must be a relative workspace path');
      const engine = String(a.engine ?? 'CYCLES') === 'BLENDER_EEVEE_NEXT' ? 'BLENDER_EEVEE_NEXT' : 'CYCLES';
      const w = Math.min(3840, Math.max(64, Number(a.width ?? 1920)));
      const h = Math.min(2160, Math.max(64, Number(a.height ?? 1080)));
      const f0 = Math.max(0, Number(a.frame_start ?? 1));
      const f1 = Math.max(f0, Number(a.frame_end ?? f0));
      const out = safeRel(a.output ?? 'renders') ?? 'renders';
      const py = `import bpy, math;sc=bpy.context.scene;sc.render.engine='${engine}';${engine === 'CYCLES' ? "sc.cycles.device='CPU';sc.cycles.use_denoising=False;" : ''}sc.render.resolution_x=${w};sc.render.resolution_y=${h};sc.render.image_settings.file_format='PNG';sc.frame_start=${f0};sc.frame_end=${f1}\ncam=[o for o in bpy.data.objects if o.type=='CAMERA']\nif not cam:\n bpy.ops.object.camera_add(location=(6,-6,5),rotation=(math.radians(65),0,math.radians(45)));sc.camera=bpy.context.object\nif not [o for o in bpy.data.objects if o.type=='LIGHT']:\n bpy.ops.object.light_add(type='SUN',location=(4,-4,8))\nsc.render.filepath='/root/workspace/${out}/frame';bpy.ops.render.render(animation=${f1 > f0 ? 'True' : 'False'}, write_still=True)`;
      return `mkdir -p ${shQuote(out)} && blender --background ${shQuote(b)} --python-expr ${shQuote(py)} 2>&1 | grep -E 'Saved:|Error|Fra:' | tail -20 && ls -la ${shQuote(out)} | tail -20`;
    }),
  sh('blender_info',
    'Inspect a .blend (or any 3D) file with Blender headless: lists objects, mesh/vert counts, materials, animation data, render settings. Read-only — use before editing to understand a scene.',
    { blend: str('.blend or 3D file path in the workspace') },
    ['blend'],
    (a) => {
      const b = safeRel(a.blend);
      if (!b) throw new Error('blend must be a relative workspace path');
      const py = `import bpy;[print(f'{o.name}: type={o.type}', f'verts={len(o.data.vertices)}' if o.type=='MESH' else '', f'mats={[m.name for m in o.data.materials] if hasattr(o.data,\"materials\") else []}') for o in bpy.data.objects]`;
      return `blender --background ${shQuote(b)} --python-expr ${shQuote(py)} 2>&1 | tail -50`;
    }),
  sh('blender_convert',
    'Convert/repair 3D formats via Blender: import and re-export between glTF (.glb/.gltf), FBX, OBJ, STL, PLY, USD. Useful to fix broken FBX, extract meshes, or produce web-ready glTF.',
    { input: str('Source 3D file in the workspace'), format: str('Target format: GLB | GLTF | FBX | OBJ | STL | PLY'), output: str('Output file path in the workspace') },
    ['input', 'format', 'output'],
    (a) => {
      const i = safeRel(a.input);
      const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? 'GLB').toUpperCase();
      const ops: Record<string, string> = {
        GLB: `bpy.ops.export_scene.gltf(filepath='/root/workspace/${o}', export_format='GLB')`,
        GLTF: `bpy.ops.export_scene.gltf(filepath='/root/workspace/${o}', export_format='GLTF_SEPARATE')`,
        FBX: `bpy.ops.export_scene.fbx(filepath='/root/workspace/${o}')`,
        OBJ: `bpy.ops.wm.obj_export(filepath='/root/workspace/${o}')`,
        STL: `bpy.ops.export_mesh.stl(filepath='/root/workspace/${o}')`,
        PLY: `bpy.ops.export_mesh.ply(filepath='/root/workspace/${o}')`,
      };
      const op = ops[fmt];
      if (!op) throw new Error(`Unsupported target format: ${fmt} (use GLB|GLTF|FBX|OBJ|STL|PLY)`);
      return `blender --background ${shQuote(i)} --python-expr ${shQuote(`import bpy;${op}`)} 2>&1 | tail -20 && ls -la ${shQuote(path.dirname(o))} | tail -10`;
    }),
  sh('godot_run_script',
    'Run a GDScript headless with Godot 4.3. Use for game logic tests, scene generation, project automation. The script needs `extends SceneTree` (or MainLoop) to run standalone. Workspace is cwd.',
    { script: str('Path to the .gd script in the workspace'), project: str('Optional Godot project folder (project.godot) in the workspace') },
    ['script'],
    (a) => {
      const s = safeRel(a.script);
      if (!s) throw new Error('script must be a relative workspace path');
      const p = safeRel(a.project);
      return `godot --headless ${p ? `--path ${shQuote(p)} ` : ''}--script ${shQuote(s)} 2>&1 | tail -40`;
    }),
  sh('godot_project_check',
    'Validate a Godot project headless: imports all resources and reports script/scene errors without launching the editor. Run this after generating or editing game files.',
    { project: str('Godot project folder (contains project.godot) in the workspace') },
    ['project'],
    (a) => {
      const p = safeRel(a.project);
      if (!p) throw new Error('project must be a relative workspace folder');
      return `godot --headless --path ${shQuote(p)} --import 2>&1 | tail -40 && echo EXIT_CODE=$?`;
    }),

  // ============ HARDWARE / EDA — FPGA + SPICE + embedded ============
  sh('verilog_simulate',
    'Compile and simulate Verilog with Icarus Verilog. Provide the top module name and one or more source files (testbench included). Returns the simulation output. The canonical hardware-verification loop: write testbench → simulate → inspect.',
    { files: { type: 'array', items: { type: 'string' }, description: 'Verilog source files in the workspace (design + testbench)' }, top: str('Top module name (usually the testbench)'), plusargs: str('Optional extra vvp plusargs, e.g. +vcd=wave.vcd') },
    ['files', 'top'],
    (a) => {
      const files = (Array.isArray(a.files) ? a.files : [a.files]).map((f) => safeRel(f)).filter(Boolean) as string[];
      if (!files.length) throw new Error('files must list at least one relative workspace path');
      const top = String(a.top ?? files[0]!.replace(/\.v$/i, '_tb')).replace(/[^A-Za-z0-9_$]/g, '');
      const plus = a.plusargs ? String(a.plusargs).replace(/[^A-Za-z0-9+=_.]/g, '') : '';
      return `iverilog -g2012 -o /tmp/sim.vvp ${files.map((f) => shQuote(f)).join(' ')} && vvp /tmp/sim.vvp ${plus ? `-${plus.replace(/^/, '')}` : ''} 2>&1 | tail -60`;
    }),
  sh('verilog_lint',
    'Lint Verilog/SystemVerilog with Verilator (--lint-only): catches width mismatches, undeclared signals, sensitivity-list bugs — fast static check before simulation.',
    { files: { type: 'array', items: { type: 'string' }, description: 'Verilog files in the workspace' }, top: str('Top module name') },
    ['files', 'top'],
    (a) => {
      const files = (Array.isArray(a.files) ? a.files : [a.files]).map((f) => safeRel(f)).filter(Boolean) as string[];
      if (!files.length) throw new Error('files must list at least one relative workspace path');
      const top = String(a.top ?? '').replace(/[^A-Za-z0-9_$]/g, '');
      return `verilator --lint-only -Wall ${top ? `--top-module ${shQuote(top)} ` : ''}${files.map((f) => shQuote(f)).join(' ')} 2>&1 | tail -50`;
    }),
  sh('yosys_synth',
    'Synthesize Verilog with Yosys: elaborates the design, reports cell/area stats, and writes a synthesized netlist. target "generic" runs plain synth; target "ice40" runs synth_ice40 (what nextpnr-ice40 needs). Output format follows extension: .json → JSON, else Verilog.',
    { files: { type: 'array', items: { type: 'string' }, description: 'Verilog files in the workspace' }, top: str('Top module name'), target: str('generic (default) | ice40'), output: str('Output netlist path (e.g. synth.json or synth.v). Format follows extension: .json → JSON, else Verilog') },
    ['files', 'top'],
    (a) => {
      const files = (Array.isArray(a.files) ? a.files : [a.files]).map((f) => safeRel(f)).filter(Boolean) as string[];
      if (!files.length) throw new Error('files must list at least one relative workspace path');
      const top = String(a.top ?? '').replace(/[^A-Za-z0-9_$]/g, '');
      const out = safeRel(a.output ?? 'synth.json');
      const writeCmd = out && out.endsWith('.json') ? `write_json ${shQuote(out)}` : `write_verilog ${shQuote(out ?? 'synth.v')}`;
      return `yosys -p \"read_verilog ${files.map((f) => shQuote(f)).join(' ')}; ${String(a.target ?? 'generic').toLowerCase() === 'ice40' ? 'synth_ice40 -top' : 'synth -top'} ${top}; stat; ${writeCmd}\" 2>&1 | tail -60`;
    }),
  sh('fpga_place_route',
    'Place-and-route a synthesized design onto a real Lattice iCE40 FPGA with nextpnr-ice40. Takes Yosys JSON (synth_ice40 output) + an optional PCF pin-constraints file, produces the .asc. Devices: up5k (package sg48), hx8k (ct256), lp384 (qn32), lp1k (qn84).',
    { json: str('Synthesized JSON netlist (from yosys_synth with synth_ice40)'), pcf: str('Optional pin-constraint .pcf file'), device: str('up5k (default) | hx8k | lp384 | lp1k'), package: str('Package: sg48/ct256/qn32/qn84 (per-device default)'), output: str('Output .asc path (default placed.asc)') },
    ['json'],
    (a) => {
      const j = safeRel(a.json);
      if (!j) throw new Error('json must be a relative workspace path');
      const dev = String(a.device ?? 'up5k').toLowerCase().replace(/[^a-z0-9]/g, '');
      const devFlag: Record<string, { flag: string; pkg: string }> = {
        up5k: { flag: '--up5k', pkg: 'sg48' },
        ice40up5k: { flag: '--up5k', pkg: 'sg48' },
        hx8k: { flag: '--hx8k', pkg: 'ct256' },
        ice40hx8k: { flag: '--hx8k', pkg: 'ct256' },
        lp384: { flag: '--lp384', pkg: 'qn32' },
        lp1k: { flag: '--lp1k', pkg: 'qn84' },
      };
      const spec = devFlag[dev] ?? devFlag['up5k']!;
      const pkg = String(a.package ?? '').replace(/[^a-z0-9]/g, '') || spec.pkg;
      const pcf = safeRel(a.pcf);
      const out = safeRel(a.output ?? 'placed.asc') ?? 'placed.asc';
      return `nextpnr-ice40 ${spec.flag} --package ${pkg} ${pcf ? `--pcf ${shQuote(pcf)} ` : ''}--json ${shQuote(j)} --asc ${shQuote(out)} 2>&1 | grep -E 'Max frequency|Device utilisation|ERROR|Program finished' | tail -14 && ls -la ${shQuote(out)}`;
    }),
  sh('spice_simulate',
    'Run a SPICE circuit simulation with ngspice (batch mode). Write a .cir/.sp deck (write_file) with sources, components, .tran/.ac/.dc analyses and .print/.plot directives; returns the numeric results.',
    { deck: str('SPICE deck (.cir/.sp) path in the workspace') },
    ['deck'],
    (a) => {
      const d = safeRel(a.deck);
      if (!d) throw new Error('deck must be a relative workspace path');
      return `ngspice -b ${shQuote(d)} 2>&1 | tail -80`;
    }),
  sh('arduino_compile',
    'Compile an embedded sketch with Arduino CLI. First use may auto-install the board platform (e.g. arduino:avr, esp32:esp32) — include build outputs. Use fqbn like arduino:uno:uno, esp32:esp32:esp32.',
    { sketch: str('Sketch folder or .ino path in the workspace'), fqbn: str('Fully-qualified board name, e.g. arduino:uno:uno'), install_core: bool('Auto-install the board platform if missing (default true)') },
    ['sketch', 'fqbn'],
    (a) => {
      const s = safeRel(a.sketch);
      if (!s) throw new Error('sketch must be a relative workspace path');
      const fqbn = String(a.fqbn ?? '').replace(/[^A-Za-z0-9:_-]/g, '');
      if (!fqbn) throw new Error('fqbn must be a board FQBN like arduino:uno:uno');
      const pack = fqbn.split(':')[0] + ':' + fqbn.split(':')[1];
      const core = a.install_core === false ? '' : `arduino-cli core install ${shQuote(pack)} 2>&1 | tail -5 && `;
      return `${core}arduino-cli compile --fqbn ${shQuote(fqbn)} ${shQuote(s)} 2>&1 | tail -40`;
    }),
  sh('esp_flash_tool',
    'Drive esptool (ESP32/ESP8266 flashing + chip inspection) with a SAFE whitelist: chip_id, read_mac, flash_id, image_info, or flash a binary at an offset. Real serial flashing needs the device attached via local_pc.',
    { command: str('chip_id | read_mac | flash_id | image_info | flash'), port: str('Serial port (default /dev/ttyUSB0)'), file: str('Binary to flash (workspace path, for flash)'), offset: str('Flash offset in hex (default 0x1000 for flash)') },
    ['command'],
    (a) => {
      const cmd = String(a.command ?? '').replace(/[^a-z_]/g, '');
      const port = String(a.port ?? '/dev/ttyUSB0').replace(/[^A-Za-z0-9/_-]/g, '');
      const safe: Record<string, string> = {
        chip_id: 'chip_id',
        read_mac: 'read_mac',
        flash_id: 'flash_id',
        image_info: 'image_info',
      };
      if (cmd in safe) return `esptool.py --port ${shQuote(port)} ${safe[cmd]} 2>&1 | tail -30`;
      if (cmd === 'flash') {
        const f = safeRel(a.file);
        if (!f) throw new Error('flash needs a file (relative workspace path)');
        const off = /^0x[0-9a-fA-F]+$/.test(String(a.offset ?? '')) ? String(a.offset) : '0x1000';
        return `esptool.py --port ${shQuote(port)} write_flash ${shQuote(off)} ${shQuote(f)} 2>&1 | tail -30`;
      }
      throw new Error('command must be one of: chip_id, read_mac, flash_id, image_info, flash');
    }),

  // ============ ROBLOX / LUA ============
  sh('rojo_build',
    'Build a Roblox place/model file from a Rojo project (default.project.json + Lua sources) — the standard Roblox CI pipeline. Generates .rbxlx/.rbxmx that Roblox Studio opens directly. Use with write_file: write {"name":"my-game","tree":{"$path":"src"}} as default.project.json plus src/*.lua, then build.',
    { project: str('Rojo project folder (contains default.project.toml) or the project file itself'), output: str('Output file (default build.rbxlx)') },
    ['project'],
    (a) => {
      const p = safeRel(a.project);
      if (!p) throw new Error('project must be a relative workspace path');
      const o = safeRel(a.output ?? 'build.rbxlx') ?? 'build.rbxlx';
      // rojo wants the project FILE explicitly — find default.project.toml / *.project.toml / *.project.json inside the folder.
      return `PROJ=${shQuote(p)}; [ -f "$PROJ" ] || PROJ=$(find ${shQuote(p)} -maxdepth 2 \( -name 'default.project.json' -o -name '*.project.json' -o -name 'default.project.toml' \) 2>/dev/null | head -1); [ -n "$PROJ" ] && rojo build "$PROJ" -o ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)} || echo 'no project file found — write default.project.json first'`;
    }),
  sh('lua_run',
    'Run a Lua 5.4 script (file in workspace or inline code). Great for Roblox/Luau-style logic tests, game math, and quick scripting before porting to Roblox.',
    { script: str('Path to .lua file in the workspace'), code: str('OR inline Lua code (used when script is empty)') },
    [],
    (a) => {
      const s = safeRel(a.script);
      if (s) return `lua5.4 ${shQuote(s)} 2>&1 | tail -50`;
      const code = String(a.code ?? '').trim();
      if (!code) throw new Error('Provide script (file path) or code (inline)');
      if (code.length > 8000) throw new Error('Inline code too long — write it to a file first');
      return `lua5.4 -e ${shQuote(code)} 2>&1 | tail -50`;
    }),

  // ============ VIDEO ============
  sh('video_transcode',
    'Re-encode a video with ffmpeg: change container/codec/quality. Params: format (mp4/webm/mkv/gif), codec (libx264/libx265/libvpx-vp9), crf (18-28, lower = better), fps, scale (e.g. 1280:-1).',
    { input: str('Input video path in the workspace'), format: str('Target container: mp4 | webm | mkv'), codec: str('Video codec (default libx264)'), crf: num('Quality 18-28 (default 23)'), fps: num('Target fps (optional)'), scale: str('ffmpeg scale filter value, e.g. 1280:-1 (optional)'), output: str('Output file path in the workspace') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? (path.extname(o).slice(1) || 'mp4')).replace(/[^a-z0-9]/g, '');
      const codec = String(a.codec ?? 'libx264').replace(/[^a-z0-9_-]/g, '');
      const crf = Math.min(32, Math.max(14, Number(a.crf ?? 23)));
      const fps = a.fps ? Number(a.fps) : 0;
      const scale = /^-?\d+:-?\d+$/.test(String(a.scale ?? '')) ? String(a.scale) : '';
      const vf = scale ? `-vf scale=${scale}` : '';
      const fpsF = fps >= 10 && fps <= 120 ? `-r ${fps}` : '';
      return `ffmpeg -y -i ${shQuote(i)} -c:v ${shQuote(codec)} -crf ${crf} ${vf} ${fpsF} ${shQuote(o)} 2>&1 | tail -12 && ls -la ${shQuote(o)}`;
    }),
  sh('video_trim',
    'Cut a time range out of a video/audio file with ffmpeg (stream copy when possible). start/end as seconds (90) or HH:MM:SS.',
    { input: str('Input media path in the workspace'), start: str('Start time (seconds or HH:MM:SS)'), end: str('End time (seconds or HH:MM:SS)'), output: str('Output file path in the workspace') },
    ['input', 'start', 'end', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const t = (v: unknown) => /^[\d:.]+$/.test(String(v ?? '')) ? String(v) : null;
      const s = t(a.start); const e = t(a.end);
      if (!s || !e) throw new Error('start/end must be seconds or HH:MM:SS');
      return `ffmpeg -y -ss ${shQuote(s)} -to ${shQuote(e)} -i ${shQuote(i)} -c copy ${shQuote(o)} 2>&1 | tail -8 || ffmpeg -y -ss ${shQuote(s)} -to ${shQuote(e)} -i ${shQuote(i)} ${shQuote(o)} 2>&1 | tail -8; ls -la ${shQuote(o)}`;
    }),
  sh('video_gif',
    'Turn a video segment into a smooth GIF with ffmpeg (palettegen for quality). fps default 12, width default 480.',
    { input: str('Input video path'), start: str('Start time (seconds, default 0)'), duration: num('Duration seconds (default 5)'), fps: num('GIF fps (default 12)'), width: num('GIF width px (default 480)'), output: str('Output .gif path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const s = /^[\d.]+$/.test(String(a.start ?? '')) ? String(a.start) : '0';
      const dur = Math.min(60, Math.max(1, Number(a.duration ?? 5)));
      const fps = Math.min(30, Math.max(5, Number(a.fps ?? 12)));
      const w = Math.min(1280, Math.max(96, Number(a.width ?? 480)));
      return `ffmpeg -y -ss ${s} -t ${dur} -i ${shQuote(i)} -vf "fps=${fps},scale=${w}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" ${shQuote(o)} 2>&1 | tail -8 && ls -la ${shQuote(o)}`;
    }),
  sh('video_thumbnail',
    'Extract a poster frame from a video at a given time (ffmpeg). Returns the PNG/JPG in the workspace.',
    { input: str('Input video path'), time: str('Timestamp (seconds or HH:MM:SS, default 1)'), width: num('Output width px (default 1280)'), output: str('Output image path (.jpg/.png)') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const t = /^[\d:.]+$/.test(String(a.time ?? '')) ? String(a.time) : '1';
      const w = Math.min(3840, Math.max(64, Number(a.width ?? 1280)));
      return `ffmpeg -y -ss ${shQuote(t)} -i ${shQuote(i)} -frames:v 1 -vf scale=${w}:-1 ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),
  sh('video_info',
    'Probe a media file with ffprobe: container, codecs, resolution, fps, duration, bitrate, audio channels, chapter/stream list. Read-only.',
    { input: str('Media file path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `ffprobe -v error -show_format -show_streams -of json ${shQuote(i)} 2>&1 | head -120`;
    }),
  sh('video_extract_audio',
    'Extract the audio track from a video into mp3/m4a/wav with ffmpeg.',
    { input: str('Input video path'), format: str('mp3 | m4a | wav (default mp3)'), output: str('Output audio path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? 'mp3').replace(/[^a-z0-9]/g, '');
      return `ffmpeg -y -i ${shQuote(i)} -vn -c:a ${fmt === 'wav' ? 'pcm_s16le' : fmt === 'm4a' ? 'aac' : 'libmp3lame'} ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),

  // ============ AUDIO ============
  sh('audio_convert',
    'Convert audio format/codec with ffmpeg (mp3/flac/wav/ogg/m4a/aac/opus) with optional bitrate.',
    { input: str('Input audio path'), format: str('Target: mp3 | flac | wav | ogg | m4a | opus'), bitrate: str('e.g. 192k (lossy only)'), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? (path.extname(o).slice(1) || 'mp3')).replace(/[^a-z0-9]/g, '');
      const br = /^\d+k$/.test(String(a.bitrate ?? '')) ? `-b:a ${String(a.bitrate)}` : '';
      return `ffmpeg -y -i ${shQuote(i)} ${br} ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),
  sh('audio_trim',
    'Cut a time range from an audio file (ffmpeg, re-encoded).',
    { input: str('Input audio path'), start: str('Start (seconds or HH:MM:SS)'), end: str('End (seconds or HH:MM:SS)'), output: str('Output path') },
    ['input', 'start', 'end', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const t = (v: unknown) => /^[\d:.]+$/.test(String(v ?? '')) ? String(v) : null;
      const s = t(a.start); const e = t(a.end);
      if (!s || !e) throw new Error('start/end must be seconds or HH:MM:SS');
      return `ffmpeg -y -ss ${shQuote(s)} -to ${shQuote(e)} -i ${shQuote(i)} ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),
  sh('audio_info',
    'Probe audio metadata (ffprobe json): codec, sample rate, channels, duration, bitrate.',
    { input: str('Audio path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `ffprobe -v error -show_format -show_streams -of json ${shQuote(i)} 2>&1 | head -100`;
    }),
  sh('audio_normalize',
    'Loudness-normalize audio to broadcast level (ffmpeg loudnorm, target -16 LUFS) or apply sox gain.',
    { input: str('Input audio path'), target_lufs: num('Target loudness (default -16)'), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const l = Math.min(-8, Math.max(-30, Number(a.target_lufs ?? -16)));
      return `ffmpeg -y -i ${shQuote(i)} -af loudnorm=I=${l}:TP=-1.5:LRA=11 ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),
  sh('audio_speed',
    'Change playback speed/tempo of an audio file without breaking pitch (ffmpeg atempo). 0.5-2.0.',
    { input: str('Input audio path'), speed: num('Speed factor 0.5-2.0 (default 1.25)'), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const sp = Math.min(2, Math.max(0.5, Number(a.speed ?? 1.25)));
      return `ffmpeg -y -i ${shQuote(i)} -filter:a atempo=${sp} ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),

  // ============ IMAGES ============
  sh('image_resize',
    'Resize an image with ImageMagick (keeps aspect ratio unless both dims + force).',
    { input: str('Input image path'), width: num('Target width px'), height: num('Target height px (optional)'), force: bool('Ignore aspect ratio (default false)'), output: str('Output path') },
    ['input', 'width', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const w = Math.min(8192, Math.max(8, Number(a.width)));
      const h = a.height ? Math.min(8192, Math.max(8, Number(a.height))) : null;
      const force = a.force === true && h;
      const geom = force ? `${w}x${h}!` : h ? `${w}x${h}` : `${w}x`;
      return `convert ${shQuote(i)} -resize '${geom}' ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_convert',
    'Convert image format with ImageMagick: png/jpg/webp/avif/tiff/bmp/pdf/ico/svg(raster).',
    { input: str('Input image path'), format: str('Target: png | jpg | webp | avif | tiff | bmp | ico'), quality: num('Quality 1-100 (lossy formats)'), output: str('Output path') },
    ['input', 'format', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const q = a.quality ? Math.min(100, Math.max(1, Number(a.quality))) : null;
      return `convert ${shQuote(i)} ${q ? `-quality ${q}` : ''} ${fmt ? `${shQuote(fmt)}:` : ''}${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_compress',
    'Compress an image for the web (quality + optional strip metadata).',
    { input: str('Input image path'), quality: num('Quality 1-100 (default 80)'), strip: bool('Strip EXIF/metadata (default true)'), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const q = Math.min(100, Math.max(1, Number(a.quality ?? 80)));
      return `convert ${shQuote(i)} ${a.strip === false ? '' : '-strip'} -quality ${q} ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_crop',
    'Crop an image (ImageMagick): width x height + x/y offset.',
    { input: str('Input image path'), width: num('Crop width px'), height: num('Crop height px'), x: num('Left offset px (default 0)'), y: num('Top offset px (default 0)'), output: str('Output path') },
    ['input', 'width', 'height', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const w = Math.max(1, Number(a.width)); const h = Math.max(1, Number(a.height));
      const x = Math.max(0, Number(a.x ?? 0)); const y = Math.max(0, Number(a.y ?? 0));
      return `convert ${shQuote(i)} -crop ${w}x${h}+${x}+${y} ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_rotate',
    'Rotate an image by degrees (90/180/270 typical) or flip vertically/horizontally.',
    { input: str('Input image path'), degrees: num('Rotation degrees (use 90/180/270; 0 to skip)'), flip: str("'horizontal' | 'vertical' | '' "), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const deg = Number(a.degrees ?? 0) % 360;
      const flip = String(a.flip ?? '').toLowerCase();
      const ops = [deg ? `-rotate ${deg}` : '', flip === 'horizontal' ? '-flop' : flip === 'vertical' ? '-flip' : ''].filter(Boolean).join(' ');
      if (!ops) throw new Error('Nothing to do: give degrees or flip');
      return `convert ${shQuote(i)} ${ops} ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_watermark',
    'Stamp a text watermark on an image (ImageMagick): text, position (southeast etc.), opacity, font size, color.',
    { input: str('Input image path'), text: str('Watermark text'), position: str('northwest|northeast|southwest|southeast|center (default southeast)'), size: num('Font size px (default 36)'), color: str('Color name/hex (default white)'), opacity: num('0-100 (default 60)'), output: str('Output path') },
    ['input', 'text', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const text = String(a.text ?? '').slice(0, 120);
      const pos = ['northwest', 'northeast', 'southwest', 'southeast', 'center'].includes(String(a.position)) ? String(a.position) : 'southeast';
      const size = Math.min(400, Math.max(8, Number(a.size ?? 36)));
      const color = /^#[0-9a-fA-F]{3,8}$|^[a-z]+$/.test(String(a.color ?? 'white')) ? String(a.color ?? 'white') : 'white';
      const op = Math.min(100, Math.max(5, Number(a.opacity ?? 60)));
      return `convert ${shQuote(i)} -font DejaVu-Sans -pointsize ${size} -fill "${color}" -gravity ${pos} -annotate +20+20 "${text.replace(/"/g, '')}" -channel A -evaluate set ${op}% +channel ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),
  sh('image_info',
    'Inspect an image (ImageMagick identify): dimensions, format, color space, depth, EXIF basics. Read-only.',
    { input: str('Image path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `identify -verbose ${shQuote(i)} 2>/dev/null | head -60 || identify ${shQuote(i)}`;
    }),
  sh('image_composite',
    'Overlay one image on another (ImageMagick composite): watermark logos, badges, frames. gravity positions, optional blend percentage.',
    { base: str('Base image path'), overlay: str('Overlay image path'), gravity: str('northwest|north|northeast|west|center|east|southwest|south|southeast (default southeast)'), blend: num('Overlay opacity percent (default 100)'), output: str('Output path') },
    ['base', 'overlay', 'output'],
    (a) => {
      const b = safeRel(a.base); const o1 = safeRel(a.overlay); const o = safeRel(a.output);
      if (!b || !o1 || !o) throw new Error('base/overlay/output must be relative workspace paths');
      const g = ['northwest', 'north', 'northeast', 'west', 'center', 'east', 'southwest', 'south', 'southeast'].includes(String(a.gravity)) ? String(a.gravity) : 'southeast';
      const blend = Math.min(100, Math.max(1, Number(a.blend ?? 100)));
      return `composite -blend ${blend} -gravity ${g} ${shQuote(o1)} ${shQuote(b)} ${shQuote(o)} 2>&1 | tail -4 && ls -la ${shQuote(o)}`;
    }),

  // ============ OCR / DOCUMENTS ============
  sh('image_ocr',
    'Extract text from an image with Tesseract OCR (+auto language detection between eng and common scripts). Returns recognized text.',
    { input: str('Image path (png/jpg/tiff/pdf-first-page via prior conversion) in the workspace'), lang: str('Tesseract language code(s), e.g. eng, eng+hin (default eng)'), psm: num('Page segmentation mode 1-13 (default 3)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const lang = String(a.lang ?? 'eng').replace(/[^a-z+_]/g, '') || 'eng';
      const psm = Math.min(13, Math.max(0, Number(a.psm ?? 3)));
      return `tesseract ${shQuote(i)} stdout -l ${lang} --psm ${psm} 2>/dev/null | head -120`;
    }),
  sh('pdf_extract_text',
    'Extract the text layer from a PDF (poppler pdftotext, preserves layout). Read-only.',
    { input: str('PDF path in the workspace'), first_page: num('First page (default 1)'), last_page: num('Last page (default all)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const f = Math.max(1, Number(a.first_page ?? 1));
      const l = a.last_page ? Math.max(f, Number(a.last_page)) : 0;
      return `pdftotext -layout ${l ? `-f ${f} -l ${l} ` : ''}${shQuote(i)} - 2>/dev/null | head -200`;
    }),
  sh('pdf_merge',
    'Merge multiple PDFs into one with qpdf (empty pages mode).',
    { inputs: { type: 'array', items: { type: 'string' }, description: 'PDF paths in the workspace, in order' }, output: str('Merged output path') },
    ['inputs', 'output'],
    (a) => {
      const ins = (Array.isArray(a.inputs) ? a.inputs : [a.inputs]).map((f) => safeRel(f)).filter(Boolean) as string[];
      if (ins.length < 2) throw new Error('inputs needs at least 2 PDFs');
      const o = safeRel(a.output ?? 'merged.pdf');
      if (!o) throw new Error('output must be a relative workspace path');
      return `qpdf --empty --pages ${ins.map((f) => shQuote(f)).join(' ')} -- ${shQuote(o)} && ls -la ${shQuote(o)}`;
    }),
  sh('pdf_split',
    'Extract page ranges from a PDF with qpdf. ranges like 1-5,9,12-14.',
    { input: str('PDF path'), ranges: str('Page range spec, e.g. 1-5 or 1-5,9'), output: str('Output PDF path') },
    ['input', 'ranges', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const r = String(a.ranges ?? '').replace(/[^0-9,-]/g, '');
      if (!r) throw new Error('ranges like 1-5,9');
      return `qpdf ${shQuote(i)} --pages . ${r} -- ${shQuote(o)} && ls -la ${shQuote(o)}`;
    }),
  sh('pdf_info',
    'PDF metadata + structure (poppler pdfinfo): page count, sizes, encryption, fonts summary. Read-only.',
    { input: str('PDF path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `pdfinfo ${shQuote(i)} 2>&1 | head -40`;
    }),
  {
    def: {
      name: 'docx_to_pdf',
      description: 'Convert Office documents (docx/pptx/xlsx/odt) to PDF with LibreOffice headless — runs on the HOST engine (LibreOffice lives on the host, not in the VM). Input/output are workspace paths; the PDF lands beside your file.',
      parameters: {
        type: 'object',
        properties: {
          input: str('Document path in the workspace (docx/pptx/xlsx/odt)'),
        },
        required: ['input'],
      },
    },
    run: async (a, userId) => {
      const rel = safeRel(a.input);
      if (!rel) throw new Error('input must be a relative workspace path');
      if (!(await nativeExecAvailable())) {
        return { ok: false, output: 'docx_to_pdf needs the host engine (LibreOffice), which is unavailable here — use pandoc_convert for markdown/html routes.' };
      }
      const root = await syncDbToDisk(userId);
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      const res = await hostRun('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', path.dirname(path.join(root, rel)), path.join(root, rel)], root, 180_000);
      await syncDiskToDb(userId, Date.now() - 60_000).catch(() => undefined);
      const pdfRel = rel.replace(/\.[^.]+$/, '.pdf');
      return { ok: res.ok, output: res.ok ? `Converted → ${pdfRel}\n${res.output.slice(0, 400)}` : res.output };
    },
  },
  sh('pandoc_convert',
    'Convert documents with pandoc: markdown↔html↔docx↔latex↔rst↔mediawiki. from/to are pandoc format names (markdown, html, docx, latex, rst — pandoc uses full names like markdown, not md).',
    { input: str('Input document path'), from: str('Source format (default markdown)'), to: str('Target format (default html)'), output: str('Output path (extension should match the target)') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const from = String(a.from ?? 'markdown').replace(/[^a-z0-9+-]/g, '');
      const to = String(a.to ?? '').replace(/[^a-z0-9+-]/g, '');
      return `pandoc ${from ? `-f ${shQuote(from)} ` : ''}${to ? `-t ${shQuote(to)} ` : ''}-o ${shQuote(o)} ${shQuote(i)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),

  // ============ DIAGRAMS & PLOTS ============
  sh('graphviz_render',
    'Render a Graphviz DOT graph to PNG/SVG/PDF — architecture diagrams, state machines, org charts, dependency graphs.',
    { input: str('DOT source path (.dot/.gv)'), format: str('png | svg | pdf (default png)'), output: str('Output path') },
    ['input', 'output'],
    (a) => {
      const i = safeRel(a.input); const o = safeRel(a.output);
      if (!i || !o) throw new Error('input/output must be relative workspace paths');
      const fmt = String(a.format ?? 'png').replace(/[^a-z]/g, '') || 'png';
      return `dot -T${fmt} ${shQuote(i)} -o ${shQuote(o)} 2>&1 | tail -6 && ls -la ${shQuote(o)}`;
    }),
  sh('gnuplot_plot',
    'Plot data with gnuplot: give a .plt script (or inline commands) and it writes PNG/SVG into the workspace. Ideal for math functions, sensor data, simulation curves.',
    { script: str('.plt script path in the workspace'), output: str('Expected output image path (for verification listing)') },
    ['script'],
    (a) => {
      const s = safeRel(a.script);
      if (!s) throw new Error('script must be a relative workspace path');
      const o = safeRel(a.output);
      return `gnuplot ${shQuote(s)} 2>&1 | tail -20 ${o ? `&& ls -la ${shQuote(o)}` : ''}`;
    }),

  // ============ DATA / CODE ============
  sh('sqlite_query',
    'Run SQL against a SQLite database in the workspace (sqlite3, JSON output for SELECTs). Create tables, insert, query — the fast data store of the workspace.',
    { database: str('SQLite db path in the workspace'), sql: str('SQL to execute') },
    ['database', 'sql'],
    (a) => {
      const db = safeRel(a.database);
      if (!db) throw new Error('database must be a relative workspace path');
      const sql = String(a.sql ?? '').trim();
      if (!sql || sql.length > 8000) throw new Error('sql required (max 8000 chars)');
      const isRead = /^select|^with|^explain|^pragma/i.test(sql);
      return `sqlite3 ${isRead ? '-json' : ''} ${shQuote(db)} ${shQuote(sql)} 2>&1 | head -120`;
    }),
  sh('jq_query',
    'Filter/transform JSON with jq. Provide the filter program; supports -r raw output and slurp.',
    { input: str('JSON file path in the workspace'), filter: str('jq filter program (default .)'), raw: bool('Raw output (-r, default false)'), slurp: bool('Slurp arrays (-s)') },
    ['input', 'filter'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const f = String(a.filter ?? '.').slice(0, 2000);
      return `jq ${a.slurp ? '-s ' : ''}${a.raw ? '-r ' : ''}${shQuote(f)} ${shQuote(i)} 2>&1 | head -100`;
    }),
  sh('json_format',
    'Pretty-print / minify / validate JSON (jq). Reports parse errors precisely.',
    { input: str('JSON file path in the workspace'), minify: bool('Minify instead of pretty (default false)'), output: str('Optional output path (default stdout)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const o = safeRel(a.output);
      return o
        ? `jq ${a.minify ? '-c' : ''} -S '.' ${shQuote(i)} > ${shQuote(o)} && ls -la ${shQuote(o)}`
        : `jq ${a.minify ? '-c' : ''} -S '.' ${shQuote(i)} 2>&1 | head -100`;
    }),
  sh('csv_summary',
    'Analyze a CSV with Python (csv module): row count, column names, per-column types + nulls, numeric min/max/mean. The quick "what is this data" pass.',
    { input: str('CSV file path in the workspace'), delimiter: str('Column delimiter (default ,)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const d = (String(a.delimiter ?? ',')[0] ?? ',').replace(/[\\'"`|;$&<>]/g, '');
      const py = `import csv,sys,statistics as st
rows=list(csv.reader(open(sys.argv[1],newline=''),delimiter=sys.argv[2]))
if not rows: print('empty'); sys.exit()
hdr=rows[0]; body=[r for r in rows[1:] if any(r)]
print(f'rows={len(body)} columns={len(hdr)}')
for c in range(len(hdr)):
    vals=[r[c] for r in body if c<len(r) and r[c]!='']
    nulls=len(body)-len(vals)
    nums=[]
    for v in vals:
        try: nums.append(float(v))
        except: pass
    kind='numeric' if nums and len(nums)>=len(vals)*0.8 else 'text'
    extra=''
    if kind=='numeric' and nums:
        extra=f' min={min(nums):.4g} max={max(nums):.4g} mean={st.fmean(nums):.4g}'
    uniq=len(set(vals))
    print(f'- {hdr[c]}: {kind} nulls={nulls} unique={uniq}{extra}')`;
      return `python3 -c ${shQuote(py)} ${shQuote(i)} ${shQuote(d)} 2>&1 | head -80`;
    }),
  sh('csv_head',
    'Preview the first N rows of a CSV/TSV (default 10) — column-aligned.',
    { input: str('CSV path in the workspace'), rows: num('Rows to show (default 10)'), delimiter: str('Delimiter (default ,)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const n = Math.min(200, Math.max(1, Number(a.rows ?? 10)));
      const d = (String(a.delimiter ?? ',')[0] ?? ',').replace(/[\\'"`|;$&<>]/g, '');
      const py = `import csv,sys
r=csv.reader(open(sys.argv[1],newline=''),delimiter=sys.argv[2])
w=csv.writer(sys.stdout,delimiter='\\t')
for i,row in enumerate(r):
    if i>=int(sys.argv[3]): break
    w.writerow(row)`;
      return `python3 -c ${shQuote(py)} ${shQuote(i)} ${shQuote(d)} ${n} 2>&1 | head -${n + 2}`;
    }),
  sh('regex_test',
    'Test a Python regular expression against a string: shows matches, groups, and optionally performs replacement — perfect for debugging patterns before applying them to files.',
    { pattern: str('Python regex pattern'), test: str('String to test against'), flags: str('Comma flags: i,m,s,x (default none)'), replace: str('Optional replacement template (re.sub)') },
    ['pattern', 'test'],
    (a) => {
      const pat = String(a.pattern ?? '');
      if (pat.length > 2000) throw new Error('pattern too long');
      const test = String(a.test ?? '').slice(0, 8000);
      const fl = String(a.flags ?? '').toLowerCase().split(',').filter((f) => /^[imsx]$/.test(f)).map((f) => `re.${f.toUpperCase()}`).join('|');
      const rep = typeof a.replace === 'string' ? String(a.replace).slice(0, 2000) : null;
      const py = `import re,sys,ast
pat=ast.literal_eval(sys.argv[1]); test=ast.literal_eval(sys.argv[2])
flags=${fl ? fl : 0}
rx=re.compile(pat,flags)
ms=list(rx.finditer(test))
print(f'{len(ms)} match(es)')
for m in ms[:20]:
    print(f'  [{m.start()}:{m.end()}] {m.group()!r} groups={m.groups()!r}')
${rep ? `print('replaced:', rx.sub(ast.literal_eval(sys.argv[3]), test)[:2000])` : ''}`;
      const args = rep ? ` ${shQuote(rep)}` : '';
      return `python3 -c ${shQuote(py)} ${shQuote(pat)} ${shQuote(test)}${args} 2>&1 | head -40`;
    }),
  sh('text_diff',
    'Unified diff of two workspace files (diff -u) — review what changed between versions.',
    { a: str('First file path'), b: str('Second file path') },
    ['a', 'b'],
    (a) => {
      const f1 = safeRel(a.a); const f2 = safeRel(a.b);
      if (!f1 || !f2) throw new Error('a/b must be relative workspace paths');
      return `diff -u ${shQuote(f1)} ${shQuote(f2)} 2>&1 | head -120; true`;
    }),
  sh('text_hash',
    'Hash a file or string: sha256 / md5 / sha1 / crc32. Verify downloads, dedupe assets, fingerprint data.',
    { input: str('File path in the workspace (or use text)'), text: str('Or a raw string to hash'), algo: str('sha256 | md5 | sha1 (default sha256)') },
    [],
    (a) => {
      const algo = ['sha256', 'md5', 'sha1'].includes(String(a.algo)) ? String(a.algo) : 'sha256';
      const f = safeRel(a.input);
      if (f) return `${algo}sum ${shQuote(f)} 2>&1`;
      const t = String(a.text ?? '');
      if (!t) throw new Error('Provide input (file) or text (string)');
      return `printf '%s' ${shQuote(t)} | ${algo}sum`;
    }),
  sh('base64_convert',
    'Base64 encode/decode a file or string (writes output to workspace file when given, stdout otherwise).',
    { input: str('File path in the workspace (or use text)'), text: str('Or a raw string'), decode: bool('Decode instead of encode (default false)'), output: str('Optional output file path') },
    [],
    (a) => {
      const f = safeRel(a.input);
      const dec = a.decode === true;
      const op = dec ? '-d' : '';
      const o = safeRel(a.output);
      if (f) return `base64 ${op} ${shQuote(f)} ${o ? `> ${shQuote(o)} && ls -la ${shQuote(o)}` : '| head -40'}`;
      const t = String(a.text ?? '');
      if (!t) throw new Error('Provide input (file) or text (string)');
      return `printf '%s' ${shQuote(t)} | base64 ${op} ${o ? `> ${shQuote(o)} && ls -la ${shQuote(o)}` : '| head -40'}`;
    }),
  sh('uuid_generate',
    'Generate N RFC-4122 UUIDs (v4) — ids for seeds, fixtures, test data.',
    { count: num('How many (default 5, max 100)') },
    [],
    (a) => {
      const n = Math.min(100, Math.max(1, Number(a.count ?? 5)));
      return `python3 -c "import uuid; [print(uuid.uuid4()) for _ in range(${n})]"`;
    }),
  sh('timestamp_convert',
    'Convert between Unix epoch and ISO-8601 (both directions), in UTC. Great for logs and API timestamps.',
    { epoch: num('Unix seconds (to convert → ISO)'), iso: str('ISO-8601 datetime (to convert → epoch)') },
    [],
    (a) => {
      if (a.epoch !== undefined && a.epoch !== null && String(a.epoch).trim() !== '') {
        const e = Number(a.epoch);
        if (!Number.isFinite(e)) throw new Error('epoch must be a number');
        return `python3 -c "from datetime import datetime,timezone; print(datetime.fromtimestamp(${e}, tz=timezone.utc).isoformat())"`;
      }
      const iso = String(a.iso ?? '').trim();
      if (!iso || iso.length > 64) throw new Error('Provide epoch (number) or iso (string)');
      const py = "import sys\nfrom datetime import datetime\nprint(datetime.fromisoformat(sys.argv[1]).timestamp())";
      return `python3 -c ${shQuote(py)} ${shQuote(iso)} 2>&1 | head -3`;
    }),
  sh('text_stats',
    'Count lines / words / characters / bytes of a file (wc) plus longest line.',
    { input: str('Text file path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `wc -l -w -c -L ${shQuote(i)} 2>&1`;
    }),

  // ============ FILES / WORKSPACE ============
  sh('move_path',
    'Move/rename a file or folder inside the workspace (mv).',
    { from: str('Source path'), to: str('Destination path') },
    ['from', 'to'],
    (a) => {
      const f = safeRel(a.from); const t = safeRel(a.to);
      if (!f || !t) throw new Error('from/to must be relative workspace paths');
      return `mv ${shQuote(f)} ${shQuote(t)} && ls -la ${shQuote(path.dirname(t))} | tail -8`;
    }),
  sh('copy_path',
    'Copy a file or folder inside the workspace (cp -a).',
    { from: str('Source path'), to: str('Destination path') },
    ['from', 'to'],
    (a) => {
      const f = safeRel(a.from); const t = safeRel(a.to);
      if (!f || !t) throw new Error('from/to must be relative workspace paths');
      return `cp -a ${shQuote(f)} ${shQuote(t)} && ls -la ${shQuote(path.dirname(t))} | tail -8`;
    }),
  sh('delete_path',
    'Delete a file or folder from the workspace (rm -rf). Irreversible — prefer move_path for soft removal.',
    { path: str('Path to delete') },
    ['path'],
    (a) => {
      const p = safeRel(a.path);
      if (!p) throw new Error('path must be a relative workspace path');
      if (p === '.' || p === './') throw new Error('Refusing to delete the workspace root');
      return `rm -rf ${shQuote(p)} && echo deleted:${p}`;
    }),
  sh('make_dir',
    'Create a folder (mkdir -p) in the workspace.',
    { path: str('Folder path (parents created)') },
    ['path'],
    (a) => {
      const p = safeRel(a.path);
      if (!p) throw new Error('path must be a relative workspace path');
      return `mkdir -p ${shQuote(p)} && echo created:${p}`;
    }),
  sh('file_info',
    'Stat a file: exact size, type (file magic), permissions, timestamps, line count. Read-only.',
    { path: str('File path in the workspace') },
    ['path'],
    (a) => {
      const p = safeRel(a.path);
      if (!p) throw new Error('path must be a relative workspace path');
      return `stat ${shQuote(p)} 2>&1 | head -8; file ${shQuote(p)} 2>&1; wc -l ${shQuote(p)} 2>/dev/null; true`;
    }),
  sh('list_tree',
    'List the workspace (or a subfolder) as a tree, depth-limited, with sizes for files.',
    { path: str('Folder to list (default workspace root)'), depth: num('Max depth (default 2, max 6)'), files_only: bool('Only files (default false)') },
    [],
    (a) => {
      const p = safeRel(a.path ?? '.');
      const d = Math.min(6, Math.max(1, Number(a.depth ?? 2)));
      const fo = a.files_only === true ? '-type f' : '';
      return `find ${shQuote(p ?? '.')} -maxdepth ${d} ${fo} -printf '%y %10s  %p\\n' 2>/dev/null | sort -k3 | head -150`;
    }),
  sh('find_files',
    'Find files in the workspace by glob name pattern (e.g. "*.blend", "*.png") — returns paths + sizes.',
    { pattern: str('Glob pattern, e.g. *.png'), path: str('Folder to search (default workspace root)'), limit: num('Max results (default 50)') },
    ['pattern'],
    (a) => {
      const pat = String(a.pattern ?? '').replace(/['\\\\*?\\[\\]]/g, (c) => (c === '*' || c === '?' ? c : ''));
      if (!pat) throw new Error('pattern like *.png');
      const p = safeRel(a.path ?? '.');
      const lim = Math.min(200, Math.max(1, Number(a.limit ?? 50)));
      return `find ${shQuote(p ?? '.')} -name ${shQuote(pat)} -printf '%10s  %p\\n' 2>/dev/null | head -${lim}`;
    }),
  sh('search_text',
    'Search file contents with ripgrep (rg): regex pattern across the workspace (or a subfolder), with line numbers and context. The fast "where is this string" tool.',
    { pattern: str('Regex pattern'), path: str('Folder or file to search (default workspace root)'), ignore_case: bool('Case-insensitive (default false)'), context: num('Context lines (default 0, max 5)'), max_results: num('Max lines (default 60)') },
    ['pattern'],
    (a) => {
      const pat = String(a.pattern ?? '').slice(0, 500);
      if (!pat) throw new Error('pattern required');
      const p = safeRel(a.path ?? '.');
      const ic = a.ignore_case === true ? '-i' : '';
      const ctx = Math.min(5, Math.max(0, Number(a.context ?? 0)));
      const lim = Math.min(300, Math.max(1, Number(a.max_results ?? 60)));
      return `rg ${ic} -n ${ctx ? `-C ${ctx}` : ''} --max-count 5 -g '!node_modules' -g '!.git' ${shQuote(pat)} ${shQuote(p ?? '.')} 2>&1 | head -${lim} || echo 'no matches'`;
    }),
  sh('replace_in_file',
    'Regex-replace text inside a file (Python re.sub) with a dry-run count first. Safer than sed for complex patterns.',
    { path: str('File path in the workspace'), pattern: str('Regex pattern'), replacement: str('Replacement (supports \\1 groups)'), max_count: num('Safety cap on replacements (default 500)') },
    ['path', 'pattern', 'replacement'],
    (a) => {
      const p = safeRel(a.path);
      if (!p) throw new Error('path must be a relative workspace path');
      const pat = String(a.pattern ?? '').slice(0, 2000);
      const rep = String(a.replacement ?? '').slice(0, 2000);
      const mc = Math.max(1, Number(a.max_count ?? 500));
      const py = `import re,sys
p,pat,rep,mc=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4])
s=open(p,encoding='utf-8',errors='replace').read()
new,n=re.subn(pat,rep,s,count=mc)
if n==0: print('no matches'); sys.exit()
open(p,'w',encoding='utf-8').write(new)
print(f'replaced {n} occurrence(s) in {p}')`;
      return `python3 -c ${shQuote(py)} ${shQuote(p)} ${shQuote(pat)} ${shQuote(rep)} ${mc} 2>&1 | head -8`;
    }),
  sh('append_file',
    'Append text to the end of a file (creates it if missing) — logs, manifest entries, generated listings.',
    { path: str('File path in the workspace'), text: str('Text to append (use \\n for newlines)') },
    ['path', 'text'],
    (a) => {
      const p = safeRel(a.path);
      if (!p) throw new Error('path must be a relative workspace path');
      const t = String(a.text ?? '').slice(0, 20_000);
      return `printf '%s\\n' ${shQuote(t)} >> ${shQuote(p)} && tail -3 ${shQuote(p)} | head -3`;
    }),
  sh('download_file',
    'Download any URL into the workspace with curl (follows redirects, 10 min cap, retries). Use for datasets, assets, releases, checkpoints.',
    { url: str('URL to download'), output: str('Destination path in the workspace') },
    ['url', 'output'],
    (a) => {
      const o = safeRel(a.output);
      const u = String(a.url ?? '').trim();
      if (!o) throw new Error('output must be a relative workspace path');
      if (!/^https?:\/\//i.test(u)) throw new Error('url must be http(s)');
      if (u.length > 2000) throw new Error('url too long');
      return `curl -fsSL --retry 2 --max-time 540 -o ${shQuote(o)} ${shQuote(u)} && ls -la ${shQuote(o)}`;
    }),
  sh('archive_create',
    'Create an archive (zip / tar.gz / tar.xz / 7z) from files or folders in the workspace.',
    { inputs: { type: 'array', items: { type: 'string' }, description: 'Paths to include' }, output: str('Archive path (.zip, .tar.gz, .tar.xz or .7z)') },
    ['inputs', 'output'],
    (a) => {
      const ins = (Array.isArray(a.inputs) ? a.inputs : [a.inputs]).map((f) => safeRel(f)).filter(Boolean) as string[];
      if (!ins.length) throw new Error('inputs required');
      const o = safeRel(a.output ?? 'archive.zip');
      if (!o) throw new Error('output must be a relative workspace path');
      if (o.endsWith('.zip')) return `zip -r -q ${shQuote(o)} ${ins.map((f) => shQuote(f)).join(' ')} && ls -la ${shQuote(o)}`;
      if (o.endsWith('.7z')) return `7z a -y ${shQuote(o)} ${ins.map((f) => shQuote(f)).join(' ')} >/dev/null 2>&1; ls -la ${shQuote(o)}`;
      if (o.endsWith('.tar.gz') || o.endsWith('.tgz')) return `tar -czf ${shQuote(o)} ${ins.map((f) => shQuote(f)).join(' ')} && ls -la ${shQuote(o)}`;
      if (o.endsWith('.tar.xz')) return `tar -cJf ${shQuote(o)} ${ins.map((f) => shQuote(f)).join(' ')} && ls -la ${shQuote(o)}`;
      if (o.endsWith('.tar')) return `tar -cf ${shQuote(o)} ${ins.map((f) => shQuote(f)).join(' ')} && ls -la ${shQuote(o)}`;
      throw new Error('output extension must be .zip/.tar.gz/.tar.xz/.tar/.7z');
    }),
  sh('archive_extract',
    'Extract an archive into the workspace (zip/tar.gz/tar.xz/tar/7z), safely (no absolute/.. paths).',
    { input: str('Archive path in the workspace'), output: str('Destination folder (default ./extracted)') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      const o = safeRel(a.output ?? 'extracted') ?? 'extracted';
      return `mkdir -p ${shQuote(o)} && case ${shQuote(i)} in *.zip) unzip -q -o ${shQuote(i)} -d ${shQuote(o)};; *.7z) 7z x -y -o${'${o}'} ${shQuote(i)} >/dev/null;; *.tar.gz|*.tgz) tar -xzf ${shQuote(i)} -C ${shQuote(o)};; *.tar.xz) tar -xJf ${shQuote(i)} -C ${shQuote(o)};; *.tar) tar -xf ${shQuote(i)} -C ${shQuote(o)};; *) echo 'unknown archive type'; exit 1;; esac && find ${shQuote(o)} -maxdepth 2 | head -40`;
    }),
  sh('archive_list',
    'List an archive\u2019s contents without extracting (unzip -l / tar -t / 7z l).',
    { input: str('Archive path in the workspace') },
    ['input'],
    (a) => {
      const i = safeRel(a.input);
      if (!i) throw new Error('input must be a relative workspace path');
      return `case ${shQuote(i)} in *.zip) unzip -l ${shQuote(i)};; *.7z) 7z l ${shQuote(i)};; *.tar.gz|*.tgz) tar -tzf ${shQuote(i)};; *.tar.xz) tar -tJf ${shQuote(i)};; *.tar) tar -tf ${shQuote(i)};; *) echo 'unknown archive type';; esac 2>&1 | head -80`;
    }),

  // ============ SYSTEM / NETWORK ============
  sh('sys_resources',
    'VM resource snapshot: RAM (free), disk (df), load (uptime), CPU count (nproc), top processes. Read-only — check before heavy renders/compiles.',
    {},
    [],
    () => `echo '--- memory ---'; free -h | head -3; echo '--- disk ---'; df -h / | tail -1; echo '--- load ---'; uptime; echo '--- cpu ---'; nproc; echo '--- top ---'; ps aux --sort=-%mem | head -6`,
  ),
  sh('process_list',
    'List running VM processes (ps aux) sorted by memory or CPU, with an optional name filter.',
    { filter: str('Substring filter (default none)'), sort: str('mem | cpu (default mem)'), limit: num('Rows (default 15)') },
    [],
    (a) => {
      const sort = String(a.sort ?? 'mem') === 'cpu' ? '-%cpu' : '-%mem';
      const lim = Math.min(50, Math.max(1, Number(a.limit ?? 15)));
      const f = String(a.filter ?? '').replace(/[^A-Za-z0-9_.-]/g, '');
      return `ps aux --sort=${sort} ${f ? `| grep -i ${shQuote(f)}` : ''} | head -${lim}`;
    }),
  sh('net_ping',
    'Ping a host (4 packets) and summarize latency — reachability check.',
    { host: str('Hostname or IP') },
    ['host'],
    (a) => {
      const h = String(a.host ?? '').replace(/[^A-Za-z0-9._-]/g, '');
      if (!h) throw new Error('host required');
      return `ping -c 4 -W 3 ${shQuote(h)} 2>&1 | tail -8`;
    }),
  sh('dns_lookup',
    'DNS lookup with dig (+short) for A/AAAA/MX/TXT/NS/CNAME records.',
    { host: str('Domain name'), type: str('Record type: A | AAAA | MX | TXT | NS | CNAME (default A)') },
    ['host'],
    (a) => {
      const h = String(a.host ?? '').replace(/[^A-Za-z0-9._-]/g, '');
      if (!h) throw new Error('host required');
      const t = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME'].includes(String(a.type)) ? String(a.type) : 'A';
      return `dig +short ${t} ${shQuote(h)} 2>&1 | head -20`;
    }),
  sh('http_headers',
    "Fetch a URL's response headers (curl -sI) — check content-type, caching, redirects before downloading.",
    { url: str('URL (http/https)') },
    ['url'],
    (a) => {
      const u = String(a.url ?? '').trim();
      if (!/^https?:\/\//i.test(u) || u.length > 2000) throw new Error('valid http(s) url required');
      return `curl -sI --max-time 30 ${shQuote(u)} 2>&1 | head -30`;
    }),
  sh('my_public_ip',
    "Report this VM's outbound public IP + provider (ifconfig.me). Useful to know egress identity.",
    {},
    [],
    () => `curl -s --max-time 15 https://api.ipify.org && echo && curl -s --max-time 15 https://ipinfo.io/org 2>/dev/null | head -2`,
  ),
  sh('port_scan',
    'Scan TCP ports on a host with nmap (-Pn, service detection on open ports). Scan YOUR OWN hosts or hosts you are authorized to test.',
    { host: str('Target host'), ports: str('Port spec: single (443), range (1-1000) or list (80,443,8080). Default top 1000') },
    ['host'],
    (a) => {
      const h = String(a.host ?? '').replace(/[^A-Za-z0-9._-]/g, '');
      if (!h) throw new Error('host required');
      const p = String(a.ports ?? '').replace(/[^0-9,-]/g, '');
      return `nmap -Pn ${p ? `-p ${shQuote(p)}` : ''} ${shQuote(h)} 2>&1 | tail -40`;
    }),
  sh('env_info',
    'VM software inventory: OS version, kernel, python/node/gcc versions, GPU-ish info, PATH summary.',
    {},
    [],
    () => `cat /etc/debian_version; uname -r; python3 --version; node --version 2>/dev/null; gcc --version | head -1; blender --version 2>/dev/null | head -1; godot --version 2>/dev/null | head -1; echo "arch=$(uname -m)"`,
  ),
];

export const EXTRA_TOOL_NAMES = new Set(EXTRA_TOOLS.map((t) => t.def.name));
export const EXTRA_TOOL_DEFS: ToolDef[] = EXTRA_TOOLS.map((t) => t.def);

export async function executeExtraTool(
  name: string,
  argsJson: string,
  userId: string,
): Promise<{ ok: boolean; output: string }> {
  const tool = EXTRA_TOOLS.find((t) => t.def.name === name);
  if (!tool) return { ok: false, output: `Unknown pro tool: ${name}` };
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = argsJson ? JSON.parse(argsJson) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
  } catch {
    return { ok: false, output: `Invalid JSON arguments for ${name}` };
  }
  try {
    return await tool.run(args, userId);
  } catch (e) {
    return { ok: false, output: e instanceof Error ? e.message : String(e) };
  }
}
