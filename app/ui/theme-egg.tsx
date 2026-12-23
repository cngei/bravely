'use client';
// A quiet way for anyone, explorers included, to switch the look: five taps in a row on the small
// two-tone mark in the bottom right corner under the tree. It hints at what it does (half
// parchment, half modern) and otherwise blends into the background: no label, no message, the
// new look is the feedback. Like the admin
// picker, the choice is a cookie for this browser only; BRAVELY_THEME stays the default for
// everyone else.
import { useRef, useState } from 'react';
import { setThemeAction } from '@/app/actions';
import { THEMES, type Theme } from '@/lib/theme';

const TAPS = 5;
/** Taps further apart than this start the count again. */
const WINDOW_MS = 1500;

export function ThemeEgg() {
  const taps = useRef<number[]>([]);
  const [busy, setBusy] = useState(false);

  async function tap() {
    if (busy) return;
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < WINDOW_MS), now];
    if (taps.current.length < TAPS) return;
    taps.current = [];
    // The page says which look it is in: layout.tsx sets data-theme on <html>.
    const current = document.documentElement.dataset.theme as Theme | undefined;
    const names = Object.keys(THEMES) as Theme[];
    const next = names[(names.indexOf(current ?? names[0]) + 1) % names.length];
    setBusy(true);
    // A failure leaves the look as it was, which is the only feedback this mark gives anyway.
    await setThemeAction(next).catch(() => undefined);
    setBusy(false);
  }

  return (
    <div className="theme-egg">
      <button
        type="button"
        className="theme-egg-mark"
        onClick={tap}
        aria-label="Aspetto del sito: tocca cinque volte per cambiarlo"
        title="Aspetto"
      >
        <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
          <circle cx="16" cy="16" r="14" fill="#e8dab8" stroke="#8c7a5e" strokeWidth="1.5" />
          <path d="M16 2 a14 14 0 0 1 0 28 Z" fill="#ffffff" />
          <path d="M16 2 a14 14 0 0 1 0 28" fill="none" stroke="#2f6341" strokeWidth="1.5" />
          <circle cx="16" cy="16" r="14" fill="none" stroke="#8c7a5e" strokeWidth="1.5" />
        </svg>
      </button>
    </div>
  );
}
