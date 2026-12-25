// Shared so the dashboard cards and the skill tree never drift apart.
export const STATUS_LABELS: Record<string, string> = {
  completed: 'Verificata',
  pending: 'Da verificare',
  rejected: 'Rigettata',
  locked: 'Bloccata',
  started: 'In corso',
  available: 'Disponibile',
};

/** The signed-in person's role, as the page footer shows it. */
export const ROLE_LABELS: Record<string, string> = {
  admin: 'Amministratore',
  leader: 'Capo reparto',
  explorer: 'Esplo',
  // Signed in, but with no E duty in a troop: may only look (see dashboard() in lib/domain.ts).
  visitor: 'Visitatore',
};

/** The patrol heading under a page title: «Pattuglia Cobra». A name that already starts with the
    word (someone called it «Pattuglia Lupi») is left as it is rather than doubled. */
export const patrolHeading = (name: string) =>
  /^pattuglia\b/i.test(name.trim()) ? name : `Pattuglia ${name}`;
