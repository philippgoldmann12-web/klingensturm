/**
 * Auswahlkarten (Aufstieg, Waffen, Superattacke, Relikte): Staffelung beim Einblenden,
 * Neigung zur Maus mit Lichtreflex, Seltenheit als Edelsteine und ein kurzer Auswahl-Moment.
 * Die Klickschutz-Logik bleibt in ui.ts / landmarks.ts; hier geht es nur um Darstellung.
 */

const reduced = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Wie viele Edelsteine leuchten: gewöhnlich 1, selten 2, episch/legendär 3 */
function rarityGems(card: HTMLElement): number {
  const c = card.classList;
  if (c.contains('epic') || c.contains('r-legendary')) return 3;
  if (c.contains('rare') || c.contains('r-rare')) return 2;
  if (c.contains('common') || c.contains('r-common')) return 1;
  return 0;
}

/** Nach dem Befüllen eines Kartencontainers aufrufen. */
export function cardFx(container: HTMLElement): void {
  const cards = Array.from(container.querySelectorAll<HTMLElement>(':scope > .card'));
  cards.forEach((card, i) => {
    card.style.setProperty('--i', String(i));
    if (!card.querySelector(':scope > .glare')) {
      const g = document.createElement('i');
      g.className = 'glare';
      card.appendChild(g);
    }
    const gems = rarityGems(card);
    if (gems && !card.querySelector(':scope > .rar')) {
      const r = document.createElement('span');
      r.className = 'rar';
      r.innerHTML = [1, 2, 3].map((n) => `<i${n <= gems ? ' class="on"' : ''}></i>`).join('');
      card.appendChild(r);
    }
  });
  if (container.dataset.fx) return;
  container.dataset.fx = '1';
  let raf = 0;
  let pending: PointerEvent | null = null;
  const apply = (): void => {
    raf = 0;
    const e = pending;
    pending = null;
    if (!e) return;
    const screen = container.closest('.screen');
    const hovered = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.card') ?? null;
    for (const card of container.querySelectorAll<HTMLElement>(':scope > .card')) {
      if (card !== hovered) reset(card);
    }
    if (!hovered || screen?.classList.contains('guarded') || hovered.classList.contains('disabled')) return;
    const r = hovered.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    hovered.classList.add('tilt');
    hovered.style.setProperty('--ry', `${((x - 0.5) * 12).toFixed(2)}deg`);
    hovered.style.setProperty('--rx', `${((0.5 - y) * 10).toFixed(2)}deg`);
    hovered.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
    hovered.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
  };
  container.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || reduced()) return;
    pending = e;
    if (!raf) raf = requestAnimationFrame(apply);
  });
  container.addEventListener('pointerleave', () => {
    pending = null;
    for (const card of container.querySelectorAll<HTMLElement>(':scope > .card')) reset(card);
  });
}

function reset(card: HTMLElement): void {
  if (!card.classList.contains('tilt')) return;
  card.classList.remove('tilt');
  card.style.removeProperty('--rx');
  card.style.removeProperty('--ry');
}

/**
 * Auswahl-Moment: die gewählte Karte blitzt und hebt ab, die anderen sinken weg.
 * `run` ist die eigentliche Wahl und läuft danach (bei reduzierter Bewegung sofort).
 */
export function commitCard(card: HTMLElement | undefined, screen: HTMLElement, run: () => void): void {
  if (!card || reduced()) {
    run();
    return;
  }
  reset(card);
  card.classList.add('picked');
  screen.classList.add('picking');
  window.setTimeout(() => {
    try {
      run();
    } finally {
      screen.classList.remove('picking');
      card.classList.remove('picked');
    }
  }, 260);
}
