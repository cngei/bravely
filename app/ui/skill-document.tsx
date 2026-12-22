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
}: {
  skillId: string;
  documents: Doc[];
  max: number;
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
    <section className="card" style={{ marginBottom: '1.5rem' }}>
      <h3>Documenti esplicativi</h3>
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
        <p className="muted">Nessun PDF: la skill mostra solo la descrizione.</p>
      )}
      <div className="row" style={{ marginTop: '0.5rem' }}>
        <label htmlFor={`doc-${skillId}`}>Aggiungi PDF</label>
        <input
          id={`doc-${skillId}`}
          type="file"
          accept="application/pdf"
          multiple
          disabled={busy || documents.length >= max}
          onChange={upload}
        />
        {busy && <span className="muted">Caricamento…</span>}
      </div>
      <p className="muted">
        Fino a {max} PDF per skill, 10 MiB ciascuno. Si scaricano anche dalle skill bloccate.
      </p>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
