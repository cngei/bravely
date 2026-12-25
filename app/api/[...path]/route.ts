import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { currentActor } from '@/lib/service';
import { pool, mutate, readState } from '@/lib/db';
import { checkOrigin } from '@/lib/auth';
import { skillDocumentUrl } from '@/lib/links';
import { AppError, assert } from '@/lib/errors';
import {
  active,
  attachSkillDocument,
  evidenceView,
  dashboard,
  skillDetail,
  canReadEvidence,
  canReadUpload,
  execute,
  requireAdmin,
  skillById,
  writable,
} from '@/lib/domain';
import { commandSchema, needsGlobalLock } from '@/lib/commands';
import {
  boundedBody,
  MAX_DOCUMENT_SIZE,
  MAX_FILE_SIZE,
  validateDocument,
  validateMedia,
} from '@/lib/files';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
// Every download carries these. `attachment` + `nosniff` + a sandboxing CSP are what make serving
// user-supplied bytes from our own origin safe; none of them is optional.
const download = (type: string, size: number, name: string) => ({
  'Content-Type': type,
  'Content-Length': String(size),
  'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, '%27')}`,
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
});
const safeName = (name: string) => name.replace(/[\x00-\x1f/\\]/g, '_');
function fail(e: unknown) {
  if (e instanceof AppError) return json({ error: { code: e.code, message: e.message } }, e.status);
  if (e instanceof ZodError)
    return json(
      { error: { code: 'VALIDATION_ERROR', message: 'Dati non validi.', issues: e.issues } },
      400,
    );
  if (e instanceof SyntaxError)
    return json({ error: { code: 'INVALID_JSON', message: 'JSON non valido.' } }, 400);
  console.error('Bravely request failed:', e instanceof Error ? e.message : 'unknown');
  return json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Errore interno. Verifica i servizi e le migrazioni.',
      },
    },
    500,
  );
}
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const path = (await params).path;
    // A skill's PDFs are public, like the catalogue they explain (see publicCatalogue): anyone may
    // download them, signed in or not, locked skill or not. That is why this comes before
    // currentActor(). Everything below it still needs an account.
    // /api/skill-docs/:skillId/:documentId; the two-segment form still serves the first PDF, for
    // links made when a skill had only one.
    if ((path.length === 2 || path.length === 3) && path[0] === 'skill-docs') {
      const { documents } = skillById(await readState(), path[1]);
      const doc = path.length === 3 ? documents.find((d) => d.id === path[2]) : documents[0];
      assert(doc, 404, 'NOT_FOUND', 'Documento non trovato.');
      const { rows } = await pool.query('SELECT data FROM files WHERE id=$1', [doc.id]);
      assert(rows[0], 404, 'NOT_FOUND', 'Documento non trovato.');
      return new Response(new Uint8Array(rows[0].data), {
        headers: download('application/pdf', doc.size, doc.name),
      });
    }
    const a = await currentActor(),
      s = await readState();
    if (path.length === 1 && path[0] === 'dashboard') return json(dashboard(s, a));
    active(s, a);
    if (path.length === 1 && path[0] === 'skills') return json(s.skills);
    if (path.length === 2 && path[0] === 'skills') return json(skillDetail(s, a, path[1]));
    if (path.length === 2 && path[0] === 'evidence') {
      const e = s.evidence.find((e) => e.id === path[1]);
      assert(e && canReadEvidence(s, a, e), 404, 'NOT_FOUND', 'Prova non trovata.');
      return json(evidenceView(s, a, e));
    }
    if (path.length === 2 && path[0] === 'files') {
      const u = s.uploads.find((u) => u.id === path[1]);
      assert(u && canReadUpload(s, a, u), 404, 'NOT_FOUND', 'File non trovato.');
      const { rows } = await pool.query('SELECT data FROM files WHERE id=$1', [u.id]);
      assert(rows[0], 404, 'NOT_FOUND', 'File non trovato.');
      return new Response(new Uint8Array(rows[0].data), {
        headers: download(u.type, u.size, u.name),
      });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'Endpoint non trovato.' } }, 404);
  } catch (e) {
    return fail(e);
  }
}
export async function POST(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    checkOrigin(request);
    const a = await currentActor(),
      path = (await params).path;
    if (path.length === 1 && path[0] === 'commands') {
      assert(
        request.headers.get('content-type')?.includes('application/json'),
        415,
        'CONTENT_TYPE',
        'Usare application/json.',
      );
      const command = commandSchema.parse(
        JSON.parse((await boundedBody(request, 1024 * 1024)).toString()),
      );
      return json(await mutate((s) => execute(s, a, command), needsGlobalLock(command)));
    }
    if (path.length === 1 && path[0] === 'files') {
      const url = new URL(request.url),
        skillId = url.searchParams.get('skillId'),
        targetId = url.searchParams.get('targetId'),
        name = url.searchParams.get('name'),
        // On an initial skill, the activity whose proof the file is for.
        activityParam = url.searchParams.get('activity'),
        activity = activityParam === null ? undefined : Number(activityParam);
      assert(
        skillId && targetId && name && name.length <= 255,
        400,
        'INVALID_UPLOAD',
        'Specificare skillId, targetId e name.',
      );
      const s = await readState();
      writable(s, a, skillById(s, skillId), targetId, activity);
      const bytes = await boundedBody(request, MAX_FILE_SIZE),
        type = validateMedia(bytes);
      return json(
        // Unserialized: this only ever touches one patrol's proof and its own bytes. Two uploads
        // racing to open the same proof converge on the retry in mutate().
        await mutate(async (s, client) => {
          const skill = skillById(s, skillId);
          writable(s, a, skill, targetId, activity);
          assert(
            s.uploads.filter((u) => u.skillId === skillId && u.targetId === targetId).length < 100,
            409,
            'UPLOAD_LIMIT',
            'Limite di 100 allegati per prova raggiunto.',
          );
          execute(s, a, {
            type: 'startSkill',
            skillId,
            targetId,
            ...(activity === undefined ? {} : { activity }),
          });
          const upload = {
            id: randomUUID(),
            skillId,
            targetId,
            targetType: skill.scope,
            name: safeName(name),
            type,
            size: bytes.length,
            createdBy: a.id,
            createdAt: new Date().toISOString(),
          };
          await client.query('INSERT INTO files VALUES($1,$2)', [upload.id, bytes]);
          s.uploads.push(upload);
          return { ...upload, url: `/api/files/${upload.id}` };
        }, false),
        201,
      );
    }
    if (path.length === 1 && path[0] === 'skill-docs') {
      // Refuse before reading up to 10 MiB from someone who may not upload at all.
      requireAdmin(a);
      const url = new URL(request.url),
        skillId = url.searchParams.get('skillId'),
        name = url.searchParams.get('name'),
        // Only on an initial skill: which of its activities the PDF explains. attachSkillDocument
        // checks it against the skill.
        activityParam = url.searchParams.get('activity'),
        activity = activityParam === null ? undefined : Number(activityParam);
      assert(
        skillId && name && name.length <= 255,
        400,
        'INVALID_UPLOAD',
        'Specificare skillId e name.',
      );
      skillById(await readState(), skillId);
      const bytes = await boundedBody(request, MAX_DOCUMENT_SIZE);
      validateDocument(bytes);
      return json(
        // Serialized like saveSkill, which rewrites the whole skill row from the state it loaded:
        // racing it unlocked, one of the two would write a stale `documents` back.
        await mutate(async (s, client) => {
          const document = {
            id: randomUUID(),
            name: safeName(name),
            size: bytes.length,
            ...(activity === undefined ? {} : { activity }),
          };
          await client.query('INSERT INTO files VALUES($1,$2)', [document.id, bytes]);
          attachSkillDocument(s, a, skillId, document);
          return { ...document, url: skillDocumentUrl(skillId, document.id) };
        }, true),
        201,
      );
    }
    return json({ error: { code: 'NOT_FOUND', message: 'Endpoint non trovato.' } }, 404);
  } catch (e) {
    return fail(e);
  }
}
