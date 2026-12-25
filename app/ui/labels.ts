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
};
