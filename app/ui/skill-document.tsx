'use client';
// Add and remove a skill's explanatory PDFs. The bytes go to POST /api/skill-docs as the raw body,
// like attachments do to /api/files: a Server Action body is capped at 1 MB. Each upload adds a
// PDF; removing one leaves the others.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { SkillDocument as Doc } from '@/lib/model';
import { removeSkillDocumentAction } from '@/app/actions';
import { skillDocumentUrl } from '@/lib/links';

const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MiB`
    : `${Math.ceil(bytes / 1024)} KiB`;

export function SkillDocuments({
  skillId,
  documents,
  max,
  activity,
  title = 'Documenti esplicativi',
  embedded,
}: {
  skillId: string;
  documents: Doc[];
  max: number;
  /** On an initial skill, the activity these PDFs explain; uploads are filed under it. */
  activity?: number;
  title?: string;
  /** Inside another card (an activity's): no card of its own. */
  embedded?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []).filter((file) => file.size > 0);
    if (!files.length) return;
    setBusy(true);
    setError(undefined);
    try {
      // One at a time, so a refused file names itself and the ones before it stay uploaded.
      for (const file of files) {
        const query = new URLSearchParams({ skillId, name: file.name });
        if (activity !== undefined) query.set('activity', String(activity));
        const response = await fetch(`/api/skill-docs?${query}`, { method: 'POST', body: file });
        const body = await response.json().catch(() => undefined);
        if (!response.ok)
          throw new Error(body?.error?.message ?? `Caricamento di ${file.name} non riuscito.`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Caricamento non riuscito.');
    } finally {
      input.value = '';
      setBusy(false);
      router.refresh();
    }
  }

  async function remove(documentId: string) {
    setBusy(true);
    setError(undefined);
    const result = await removeSkillDocumentAction(skillId, documentId).catch(() => ({
      error: 'Rimozione non riuscita.',
    }));
    if ('error' in result && result.error) setError(result.error);
    setBusy(false);
  }

  return (
    <section
      className={embedded ? undefined : 'card'}
      style={embedded ? { marginTop: '1rem' } : { marginBottom: '1.5rem' }}
    >
      {embedded ? (
        <h4 style={{ fontSize: '0.875rem', margin: '0 0 0.5rem' }}>{title}</h4>
      ) : (
        <h3>{title}</h3>
      )}
      {documents.length ? (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {documents.map((doc) => (
            <li key={doc.id} className="row">
              <a href={skillDocumentUrl(skillId, doc.id)}>{doc.name}</a>
              <span className="muted">{size(doc.size)}</span>
              <button
                type="button"
                data-variant="danger"
                disabled={busy}
                onClick={() => remove(doc.id)}
              >
                Rimuovi
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">
          {activity === undefined
            ? 'Nessun PDF: la skill mostra solo la descrizione.'
            : 'Nessun PDF per questa attività.'}
        </p>
      )}
      <div className="row" style={{ marginTop: '0.5rem' }}>
        <label htmlFor={`doc-${skillId}-${activity ?? 0}`}>Aggiungi PDF</label>
        <input
          id={`doc-${skillId}-${activity ?? 0}`}
          type="file"
          accept="application/pdf"
          multiple
          disabled={busy || documents.length >= max}
          onChange={upload}
        />
        {busy && <span className="muted">Caricamento…</span>}
      </div>
      <p className="muted">
        Fino a {max} PDF {activity === undefined ? 'per skill' : 'per attività'}, 10 MiB ciascuno.
        Si scaricano anche dalle skill bloccate.
      </p>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
