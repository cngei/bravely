// The skill tree in read-only mode for someone signed in who has no patrol yet: what lies ahead,
// built from the public catalogue only (see publicCatalogue in lib/domain.ts), with nothing to send.
import { publicCatalogue } from '@/lib/domain';
import type { State } from '@/lib/model';
import { TreeScreen } from './tree-screen';

export function PreviewTree({ state }: { state: State }) {
  const { skills } = publicCatalogue(state);
  return (
    <section style={{ marginTop: '2rem' }}>
      <h2>Le skill che ti aspettano</h2>
      <p className="muted">Puoi già consultarle. Le invierai quando sarai in una pattuglia.</p>
      <TreeScreen data={{ skills, patrols: [], evidence: [] }} role="explorer" guest />
    </section>
  );
}
