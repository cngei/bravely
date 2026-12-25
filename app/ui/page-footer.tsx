// The foot of every signed-in page: who you are signed in as on the left, and on the right the
// five-tap mark that switches the look (app/ui/theme-egg.tsx). Small print, out of the way.
import { ROLE_LABELS } from './labels';
import { ThemeEgg } from './theme-egg';

/** `role` is an Actor role, or `visitor` for someone signed in with no E duty in a troop. */
export function PageFooter({ role }: { role: string }) {
  return (
    <footer className="page-footer">
      <span className="page-role">Ruolo: {ROLE_LABELS[role] ?? role}</span>
      <ThemeEgg />
    </footer>
  );
}
