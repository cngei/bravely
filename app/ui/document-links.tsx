// The explanatory PDFs of a skill, as download links. Shared by the tree's bottom sheet and the
// skill page, so both list the same files the same way.
import { skillDocumentUrl } from '@/lib/links';

export function DocumentLinks({
  skillId,
  documents,
}: {
  skillId: string;
  documents: { id: string; name: string }[];
}) {
  if (!documents.length) return null;
  return (
    <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
      {documents.map((doc) => (
        <li key={doc.id}>
          <a href={skillDocumentUrl(skillId, doc.id)}>📄 {doc.name}</a>
        </li>
      ))}
    </ul>
  );
}
