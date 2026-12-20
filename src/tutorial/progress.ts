/** Was man vom Tutorial schon gesehen hat (überlebt Neuladen). */

export interface TutorialSave {
  /** die Begrüßung beim ersten Besuch ist erledigt */
  seen: boolean;
  /** abgeschlossene Kapitel */
  done: string[];
}

const KEY = 'klingensturm.tutorial';

export function loadTutorial(): TutorialSave {
  try {
    const p = JSON.parse(window.localStorage.getItem(KEY) ?? '') as Partial<TutorialSave>;
    return { seen: !!p.seen, done: Array.isArray(p.done) ? p.done.filter((d) => typeof d === 'string') : [] };
  } catch {
    return { seen: false, done: [] };
  }
}

/** Wird auch während des Tutorials geschrieben – das ist das Einzige, was bleibt. */
export function updateTutorial(change: (s: TutorialSave) => void): void {
  const s = loadTutorial();
  change(s);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* dann gilt es nur für diese Sitzung */
  }
}
