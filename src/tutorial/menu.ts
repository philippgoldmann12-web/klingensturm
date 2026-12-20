import { icon } from '../icons';
import { CHAPTERS } from './lessons';
import { loadTutorial, updateTutorial } from './progress';
import './tutorial.css';

/**
 * Alles, was im Hauptmenü zum Tutorial gehört: die Begrüßung beim ersten Besuch,
 * die Kapitelwahl und der Rundgang durch die Menüs.
 */

interface TourStop {
  /** hervorgehobenes Element */
  target: string;
  title: string;
  text: string;
  /** Fenster, das dafür offen sein muss */
  smithy?: boolean;
}

const TOUR: TourStop[] = [
  { target: '#diff-pick', title: 'Schwierigkeit', text: 'Fünf Stufen, auch mit <kbd>1</kbd>–<kbd>5</kbd>. Härter heißt: zähere, bissigere Gegner – und mehr Material.' },
  { target: '#btn-play', title: 'Spiel starten', text: 'Los geht die Runde, auch mit <kbd>Enter</kbd>.' },
  { target: '#btn-heroes', title: 'Helden', text: 'Wähle, wer kämpft. Neue Helden schaltest du durch erspielte Ziele oder Material frei. Taste <kbd>H</kbd>.' },
  { target: '#btn-worlds', title: 'Welten', text: 'Vier Schauplätze mit eigenen Gefahren. Die Zwielichtheide ist der ruhigste. Taste <kbd>R</kbd>.' },
  { target: '#btn-forge', title: 'Schmiede', text: 'Hier gibst du dein Material aus – auch mit <kbd>F</kbd>. Schauen wir hinein.' },
  { target: '.smithy .sm-wallet', title: 'Dein Material', text: 'Alles, was du in Runden gesammelt hast. Zeig auf ein Material, um zu sehen, woher es kommt.', smithy: true },
  { target: '.smithy .sm-list', title: 'Waffen', text: 'Wähle eine Waffe. Gesperrte kannst du hier <b>neu schmieden</b> – erst dann tauchen sie auch in den Runden auf.', smithy: true },
  { target: '.smithy .sm-detail', title: 'Aufwerten & Mutationen', text: 'Jede Stufe (bis 5) gibt mehr Schaden und später weitere <b>Mutationsplätze</b>. Mutationen setzt du kostenlos ein und um.', smithy: true },
  { target: '.smithy .sm-loadout', title: 'Startwaffen', text: 'Mit diesen beiden Waffen beginnst du die nächste Runde.', smithy: true },
  { target: '#btn-chronicle', title: 'Chronik', text: 'Taten mit Belohnungen, Segen für künftige Runden und alle entdeckten Relikte. Taste <kbd>C</kbd>.' },
  { target: '#btn-tutorial', title: 'Jederzeit wieder', text: 'Wenn du etwas vergessen hast: Hier startest du jedes Kapitel einzeln, auch mit <kbd>T</kbd>. Viel Erfolg!' },
];

export class TutorialMenu {
  private screen: HTMLElement;
  private welcomeEl: HTMLElement;
  private tourEl: HTMLElement;
  private stop = -1;
  private smithyOpen = false;

  constructor(
    private hooks: { start(chapter: number): void; hideStart(): void; showStart(): void; click(): void },
  ) {
    this.screen = document.createElement('div');
    this.screen.className = 'screen tut-screen hidden';
    this.welcomeEl = document.createElement('div');
    this.welcomeEl.className = 'screen tut-welcome hidden';
    this.welcomeEl.innerHTML = `
      <div class="tw-box">
        <div class="tw-icon">${icon('w-sword')}</div>
        <h2>Willkommen!</h2>
        <p>Möchtest du zuerst das <b>Tutorial</b> spielen? Du probierst jede Mechanik selbst aus, ohne sterben zu können.<br>Du findest es später jederzeit im Hauptmenü.</p>
        <button class="btn" data-act="go">Tutorial starten</button>
        <button class="btn ghost" data-act="skip">Direkt spielen</button>
      </div>`;
    this.tourEl = document.createElement('div');
    this.tourEl.className = 'tut-tour hidden';
    this.tourEl.innerHTML = `
      <div class="tt-hole"></div>
      <div class="tt-card">
        <div class="tt-count"></div>
        <h3></h3>
        <p></p>
        <div class="tt-actions"><button class="btn ghost" data-act="end">Beenden</button><button class="btn ghost" data-act="back">Zurück</button><button class="btn" data-act="next">Weiter</button></div>
      </div>`;
    document.body.append(this.screen, this.welcomeEl, this.tourEl);

    this.screen.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      this.hooks.click();
      const act = el.dataset.act;
      if (act === 'back') this.close();
      else if (act === 'tour') {
        this.close();
        this.tour();
      } else if (act === 'chapter') this.play(Number(el.dataset.v));
    });
    this.welcomeEl.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (!act) return;
      this.hooks.click();
      this.welcomeEl.classList.add('hidden');
      updateTutorial((s) => (s.seen = true));
      if (act === 'go') this.play(0);
      else this.hooks.showStart();
    });
    this.tourEl.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'next') this.go(this.stop + 1);
      else if (act === 'back') this.go(this.stop - 1);
      else if (act === 'end') this.endTour();
    });
    // Vor allen anderen Menüs: solange hier etwas offen ist, gehören die Tasten dem Tutorial
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen && this.stop < 0) return;
        if (e.code === 'KeyM') return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (e.repeat) return;
        const enter = e.code === 'Enter' || e.code === 'NumpadEnter';
        if (this.stop >= 0) {
          if (enter || e.code === 'ArrowRight' || e.code === 'Space') this.go(this.stop + 1);
          else if (e.code === 'ArrowLeft' || e.code === 'Backspace') this.go(this.stop - 1);
          else if (e.code === 'Escape') this.endTour();
        } else if (!this.screen.classList.contains('hidden')) {
          if (e.code === 'Escape' || e.code === 'KeyT') this.close();
          else if (enter) this.play(this.resume());
        }
      },
      true,
    );
    window.addEventListener('resize', () => this.stop >= 0 && this.place());
  }

  /** Kapitelwahl oder Begrüßung offen (der Rundgang zählt nicht: er bedient die Menüs selbst) */
  get isOpen(): boolean {
    return !this.screen.classList.contains('hidden') || !this.welcomeEl.classList.contains('hidden');
  }

  welcome(): void {
    this.hooks.hideStart();
    this.welcomeEl.classList.remove('hidden');
  }

  open(): void {
    const done = new Set(loadTutorial().done);
    const next = this.resume();
    const started = done.size > 0 && done.size < CHAPTERS.length;
    this.screen.innerHTML = `
      <div class="subtitle">${done.size} von ${CHAPTERS.length} Kapiteln geschafft</div>
      <h1 class="title ts-title">Tutorial</h1>
      <div class="ts-grid">
        ${CHAPTERS.map(
          (c, i) => `<button type="button" class="ts-card${done.has(c.id) ? ' done' : ''}${i === next && started ? ' next' : ''}" data-act="chapter" data-v="${i}">
            <span class="ts-num">${i + 1}</span><i>${c.icon}</i><b>${c.name}</b><small>${c.blurb}</small>
          </button>`,
        ).join('')}
        <button type="button" class="ts-card tour" data-act="tour"><span class="ts-num">☰</span><i>${icon('ui-anvil')}</i><b>Menü-Rundgang</b><small>Schmiede, Helden, Welten, Chronik</small></button>
      </div>
      <div class="ts-actions">
        <button class="btn" data-act="chapter" data-v="${next}">${started ? `Weiter: ${CHAPTERS[next].name}` : 'Von Anfang an'}</button>
        <button class="btn ghost" data-act="back">Zurück</button>
      </div>`;
    this.hooks.hideStart();
    this.screen.classList.remove('hidden');
  }

  private close(): void {
    this.screen.classList.add('hidden');
    this.hooks.showStart();
  }

  /** erstes noch nicht geschaffte Kapitel */
  private resume(): number {
    const done = new Set(loadTutorial().done);
    const i = CHAPTERS.findIndex((c) => !done.has(c.id));
    return Math.max(0, i);
  }

  private play(chapter: number): void {
    updateTutorial((s) => (s.seen = true));
    this.screen.classList.add('hidden');
    this.hooks.showStart();
    this.hooks.start(chapter);
  }

  // ============================================================ Rundgang
  tour(): void {
    updateTutorial((s) => (s.seen = true));
    this.tourEl.classList.remove('hidden');
    this.go(0);
  }

  private go(i: number): void {
    if (i < 0) return;
    if (i >= TOUR.length) return this.endTour();
    this.stop = i;
    const s = TOUR[i];
    this.showSmithy(!!s.smithy);
    const q = (sel: string) => this.tourEl.querySelector(sel) as HTMLElement;
    q('.tt-count').textContent = `Rundgang ${i + 1} / ${TOUR.length}`;
    q('h3').textContent = s.title;
    q('p').innerHTML = s.text;
    q('[data-act="back"]').toggleAttribute('disabled', i === 0);
    q('[data-act="next"]').textContent = i === TOUR.length - 1 ? 'Fertig' : 'Weiter';
    this.place();
    // Fenster brauchen einen Moment, bis sie stehen
    window.setTimeout(() => this.stop === i && this.place(), 120);
  }

  private showSmithy(open: boolean): void {
    if (open === this.smithyOpen) return;
    this.smithyOpen = open;
    const sel = open ? '#btn-forge' : '.smithy [data-act="close"]';
    document.querySelector<HTMLElement>(sel)?.click();
  }

  /** Lichtfleck über das Ziel, Karte daneben, ohne es zu verdecken */
  private place(): void {
    const s = TOUR[this.stop];
    const target = s && document.querySelector(s.target);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 8;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const hole = this.tourEl.querySelector('.tt-hole') as HTMLElement;
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const card = this.tourEl.querySelector('.tt-card') as HTMLElement;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const gap = 22;
    const cx = Math.min(w - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2));
    const cy = Math.min(h - ch - 12, Math.max(12, r.top + r.height / 2 - ch / 2));
    let x = cx;
    let y = cy;
    if (h - r.bottom >= ch + gap) y = r.bottom + gap;
    else if (r.top >= ch + gap) y = r.top - ch - gap;
    else if (w - r.right >= cw + gap) x = r.right + gap;
    else if (r.left >= cw + gap) x = r.left - cw - gap;
    else y = h - ch - 12;
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  }

  private endTour(): void {
    this.showSmithy(false);
    this.stop = -1;
    this.tourEl.classList.add('hidden');
  }
}
