import * as THREE from 'three';
import type { Enemy } from '../enemies';
import type { Game } from '../game';
import { currentWorld, worldDef, type WorldDef } from './defs';
import { FrostRealm } from './frost';
import { GlutRealm } from './glut';
import { MoorRealm } from './moor';
import type { Realm, Rules } from './realm';
import { RealmSound } from './sound';

/**
 * Bindeglied zwischen Spiel und Welt: baut die gewählte Welt, taktet ihre
 * Regeln und Ereignisse und zeigt die Anzeigen dazu. In der Zwielichtheide
 * bleibt alles still.
 */

export function createRealm(): Realm | null {
  switch (currentWorld()) {
    case 'glut':
      return new GlutRealm();
    case 'frost':
      return new FrostRealm();
    case 'moor':
      return new MoorRealm();
    default:
      return null;
  }
}

const INTRO_TIME = 7.5;

export class RealmRuntime {
  private rules: Rules | null = null;
  private sound: RealmSound | null = null;
  private def: WorldDef;
  private next = 0;
  private introT = 0;
  private introShown = false;
  private meterEl: HTMLElement | null = null;
  private introEl: HTMLElement | null = null;
  private shown = '';

  constructor(
    private game: Game,
    realm: Realm | null,
  ) {
    this.def = worldDef(currentWorld());
    if (!realm) return;
    this.sound = new RealmSound(game.audio, this.def.id);
    this.rules = realm.rules(game, this.sound);
    this.next = this.rules.first;

    this.meterEl = document.createElement('div');
    this.meterEl.className = 'realm-meter';
    this.meterEl.innerHTML = '<div class="rm-row"><b></b><span></span></div><div class="rm-bar"><i></i></div>';
    this.introEl = document.createElement('div');
    this.introEl.className = 'realm-intro';
    this.introEl.style.setProperty('--w', this.def.color);
    this.introEl.innerHTML = `
      <small>Schauplatz</small>
      <h2>${this.def.name}</h2>
      <ul>${this.def.traits.map((t) => `<li><em>${t.icon}</em><p><b>${t.name}</b>${t.text}</p></li>`).join('')}</ul>`;
    document.body.append(this.meterEl, this.introEl);
  }

  /** Objekte, deren Shader vorab übersetzt werden sollen */
  warmup(): THREE.Group {
    const group = new THREE.Group();
    for (const o of this.rules?.warmup() ?? []) {
      o.traverse((c) => (c.frustumCulled = false));
      o.visible = true;
      o.position.set(0, -30, 0);
      group.add(o);
    }
    return group;
  }

  /** Ein Schritt laufendes Spiel. `dt` ist die Weltzeit. */
  update(dt: number): void {
    const rules = this.rules;
    if (!rules) return;
    if (!this.introShown) {
      this.introShown = true;
      this.introT = INTRO_TIME;
    }
    this.introT -= dt;
    if (rules.eventLeft <= 0 && !this.game.puppets) {
      this.next -= dt;
      if (this.next <= 0) this.startEvent();
    }
    rules.update(dt);
  }

  /** Jedes Bild, in jedem Zustand: Klang und Anzeigen */
  frame(dt: number): void {
    const rules = this.rules;
    if (!rules) return;
    const state = this.game.state;
    this.sound!.tick(dt, state === 'menu' ? 0 : rules.storm());

    const playing = state === 'playing';
    this.introEl!.classList.toggle('show', playing && this.introT > 0);
    const meter = playing ? rules.meter() : null;
    this.meterEl!.classList.toggle('show', meter !== null);
    if (!meter) return;
    const key = `${meter.label}|${meter.color}|${meter.hint ?? ''}`;
    if (key !== this.shown) {
      this.shown = key;
      this.meterEl!.style.setProperty('--w', meter.color);
      this.meterEl!.querySelector('b')!.textContent = meter.label;
      this.meterEl!.querySelector('span')!.textContent = meter.hint ?? '';
    }
    (this.meterEl!.querySelector('i') as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0, meter.value)).toFixed(3)})`;
  }

  /** Koop: Nachricht zu den Regeln der Welt */
  remote(what: string, a: number, b: number): void {
    this.rules?.remote(what, a, b);
  }

  struck(e: Enemy): void {
    this.rules?.struck(e);
  }

  stop(): void {
    this.rules?.stop();
    this.introT = 0;
  }

  /** Vor einer neuen Runde: Schauplatz-Intro und Ereignis-Takt zurücksetzen. */
  reset(): void {
    this.stop();
    this.introShown = false;
    if (this.rules) this.next = this.rules.first;
    this.introEl?.classList.remove('show');
    this.meterEl?.classList.remove('show');
  }

  /** Für die Cheat-Konsole: das Weltereignis sofort auslösen. */
  triggerEvent(): string {
    if (!this.rules) return `In der ${this.def.name} gibt es keine Ereignisse. Wechsle mit: welt glut | frost | moor`;
    this.startEvent();
    return `${this.def.event} beginnt!`;
  }

  startEvent(seed = Math.random()): void {
    const { rules } = this;
    if (!rules) return;
    if (!this.game.puppets) this.game.coop?.tell('event', seed);
    this.next = rules.every;
    rules.startEvent(seed);
    this.game.ui.announce(rules.eventName, rules.eventTip);
  }
}
