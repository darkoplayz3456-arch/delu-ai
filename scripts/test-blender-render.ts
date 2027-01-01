// Final blender render validation with the exact expression the tool builds.
import { ensureLinuxVm, vmExecLinux } from '../src/lib/linux-vm';

async function main() {
  await ensureLinuxVm();
  const py = `import bpy, math;sc=bpy.context.scene;sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.use_denoising=False;sc.render.resolution_x=320;sc.render.resolution_y=240;sc.render.image_settings.file_format='PNG';sc.frame_start=1;sc.frame_end=1
cam=[o for o in bpy.data.objects if o.type=='CAMERA']
if not cam:
 bpy.ops.object.camera_add(location=(6,-6,5),rotation=(math.radians(65),0,math.radians(45)));sc.camera=bpy.context.object
if not [o for o in bpy.data.objects if o.type=='LIGHT']:
 bpy.ops.object.light_add(type='SUN',location=(4,-4,8))
sc.render.filepath='/root/workspace/probe/renders4/frame';bpy.ops.render.render(animation=False, write_still=True)`;
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const cmd = `cd /root/workspace/probe && mkdir -p renders4 && blender --background --python-expr ${q(py)} 2>&1 | grep -E 'Saved|Error|Fra:' | tail -6 && ls -la renders4/ | tail -3`;
  const r = await vmExecLinux(cmd, { timeoutMs: 360_000 });
  console.log(r.stdout);
  console.log('exit', r.code);
}

void main();
