import { NextRequest } from 'next/server';
import { saveUploadedFile } from '@/lib/files';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return new Response(JSON.stringify({ error: 'Missing "file" field' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    const { attachment } = await saveUploadedFile(file);
    return new Response(JSON.stringify({ attachment }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  } catch (e) {
    const err = e as Error & { status?: number };
    const status = err.status ?? 500;
    return new Response(JSON.stringify({ error: err.message || 'Upload failed' }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }
}
