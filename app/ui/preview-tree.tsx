// The skill tree in read-only mode for someone signed in who has no patrol yet: what lies ahead,
// built from the public catalogue only (see publicCatalogue in lib/domain.ts), with nothing to send.
import { publicCatalogue } from '@/lib/domain';
import type { State } from '@/lib/model';
import { TreeScreen } from './tree-screen';

export function PreviewTree({ state, inTroop = true }: { state: State; inTroop?: boolean }) {
  const { skills } = publicCatalogue(state);
  return (
    <section style={{ marginTop: '2rem' }}>
      {/* An explorer waiting for a patrol is told what lies ahead; anyone else just looks. */}
      <h2>{inTroop ? 'Le skill che ti aspettano' : 'Albero delle skill'}</h2>
      <p className="muted">
        {inTroop
          ? 'Puoi già consultarle. Le invierai quando sarai in una pattuglia.'
          : 'In sola lettura: le prove le inviano le pattuglie.'}
      </p>
      <TreeScreen data={{ skills, patrols: [], evidence: [] }} role="explorer" guest />
    </section>
  );
}
