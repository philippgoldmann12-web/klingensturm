import * as THREE from 'three';
import type { Game } from './game';
import { cssColor, heroIcon } from './heroIcons';
import { goalMet, HEROES, heroById, heroLoadout, type HeroDef, type HeroId } from './heroes';
import type { HeroSystem } from './heroSystem';
import { icon } from './icons';
import { clamp, damp } from './math';
import { MATERIALS, material, type MatId } from './meta';
import { BASE_STATS, Player, type PlayerStats } from './player';
import { runeDisc } from './vfx/magic';
import { weaponById } from './weapons';

/**
 * Die Heldenhalle im Hauptmenü: Figuren ansehen (drehbar, mit denselben Modellen
 * und Animationen wie im Kampf), freischalten und auswählen.
 */

const BARS: { label: string; value: (s: PlayerStats) => number; text: (s: PlayerStats) => string; max: number }[] = [
  { label: 'Leben', value: (s) => s.maxHp, text: (s) => String(s.maxHp), max: 190 },
  { label: 'Tempo', value: (s) => s.moveSpeed - 3, text: (s) => s.moveSpeed.toLocaleString('de-DE'), max: 5.6 },
  { label: 'Nahkampf', value: (s) => s.swordDamage * s.attackSpeed, text: (s) => String(s.swordDamage), max: 30 },
  { label: 'Fernkampf', value: (s) => s.bowDamage * s.bowChargeSpeed, text: (s) => String(s.bowDamage), max: 41 },
  { label: 'Krit', value: (s) => s.critChance, text: (s) => `${Math.round(s.critChance * 100)} %`, max: 0.18 },
];

const stars = (n: number) => '◆'.repeat(n) + '<i>' + '◆'.repeat(3 - n) + '</i>';

export class HeroScreen {
  isOpen = false;
  private root: HTMLElement;
  private shown: HeroId = 'ritter';
  private dressed: HeroId | null = null;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 60);
  private figure: Player;
  private disc: THREE.Mesh;
  private rimLight = new THREE.DirectionalLight(0x8fd8ff, 2.2);
  private glowLight = new THREE.PointLight(0x8fd8ff, 7, 9, 1.6);
  private motes: THREE.Points;
  private moteData: { a: number; r: number; y: number; s: number }[] = [];
  /** reicht der Vorschaufigur statt des Spiels */
  private stage = { world: { heightAt: () => 0 }, forgeMelee: { bladeAway: false } } as unknown as Game;
  private time = 0;
  private swingT = 2.2;
  private yaw = -0.35;
  private spin = 0;
  private dragX: number | null = null;
  private dragged = 0;

  constructor(
    private game: Game,
    private heroes: HeroSystem,
    private onClose: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'hall hidden';
    this.root.innerHTML = `
      <header class="hs-top">
        <button type="button" class="hs-back" data-act="close"><kbd>Esc</kbd> Hauptmenü</button>
        <div class="hs-title">${heroIcon('ritter')}<h1>Heldenhalle</h1></div>
        <div class="hs-wallet"></div>
      </header>
      <aside class="hs-list"></aside>
      <div class="hs-stage">
        <div class="hs-plate"><b></b><span></span></div>
        <div class="hs-hint">Ziehen zum Drehen · Klick für einen Probeschlag</div>
      </div>
      <aside class="hs-detail"></aside>
    `;
    document.body.appendChild(this.root);
    this.root.addEventListener('click', (e) => this.click(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    const stage = this.root.querySelector('.hs-stage') as HTMLElement;
    stage.addEventListener('pointerdown', (e) => {
      this.dragX = e.clientX;
      this.dragged = 0;
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (this.dragX === null) return;
      const d = e.clientX - this.dragX;
      this.dragged += Math.abs(d);
      this.yaw += d * 0.011;
      this.spin = d * 0.5;
      this.dragX = e.clientX;
    });
    stage.addEventListener('pointerup', () => {
      if (this.dragX !== null && this.dragged < 5) this.figure.previewSwing();
      this.dragX = null;
    });
    stage.addEventListener('pointercancel', () => (this.dragX = null));

    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const i = HEROES.findIndex((h) => h.id === this.shown);
      if (e.code === 'Escape') this.close();
      else if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'ArrowLeft' || e.code === 'KeyA') this.show(HEROES[(i + HEROES.length - 1) % HEROES.length].id);
      else if (e.code === 'ArrowDown' || e.code === 'KeyS' || e.code === 'ArrowRight' || e.code === 'KeyD') this.show(HEROES[(i + 1) % HEROES.length].id);
      else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.choose();
      }
    });

    // ---- Bühne
    this.scene.background = new THREE.Color(0x07080f);
    this.scene.fog = new THREE.Fog(0x07080f, 12, 26);
    this.scene.add(new THREE.HemisphereLight(0xb8c4ff, 0x2a1810, 1.25));
    const key = new THREE.DirectionalLight(0xffe6c8, 2.6);
    key.position.set(-3, 6, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 3.5, bottom: -1.5, near: 1, far: 16 });
    key.shadow.bias = -0.0008;
    this.rimLight.position.set(3.5, 3, -4);
    this.glowLight.position.set(0, 0.5, 1.6);
    this.scene.add(key, this.rimLight, this.glowLight);
    this.buildStage();
    this.disc = runeDisc(0x8fd8ff, 0.55, 1.3);
    this.disc.position.y = 0.012;
    this.disc.scale.setScalar(1.45);
    this.scene.add(this.disc);

    const moteGeo = new THREE.BufferGeometry();
    for (let i = 0; i < 70; i++) this.moteData.push({ a: Math.random() * Math.PI * 2, r: 0.5 + Math.random() * 2.2, y: Math.random() * 3.4, s: 0.12 + Math.random() * 0.35 });
    moteGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(70 * 3), 3));
    this.motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0x8fd8ff, size: 0.035, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);

    this.figure = new Player(this.scene);
    this.figure.pos.set(0, 0, 0);
  }

  /** Alle Figuren einmal aufbauen und ihre Shader übersetzen, damit die Halle sofort flüssig ist. */
  prewarm(renderer: THREE.WebGLRenderer): void {
    for (const h of HEROES) this.dress(h);
    void renderer.compileAsync(this.scene, this.camera);
    this.dress(heroById(this.heroes.id));
  }

  private buildStage(): void {
    const stone = new THREE.MeshStandardMaterial({ color: 0x2a2c3a, roughness: 0.92, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x191a26, roughness: 0.95, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc59a3e, roughness: 0.3, metalness: 0.9 });
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    };
    put(new THREE.CylinderGeometry(1.55, 1.68, 0.22, 40), stone, 0, -0.11, 0);
    put(new THREE.TorusGeometry(1.56, 0.022, 6, 72), gold, 0, -0.005, 0).rotation.x = Math.PI / 2;
    put(new THREE.CylinderGeometry(2.05, 2.25, 0.28, 12), dark, 0, -0.36, 0);
    put(new THREE.CircleGeometry(14, 48), dark, 0, -0.5, 0).rotation.x = -Math.PI / 2;
    // Halbkreis aus Säulen
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (0.17 + (i / 6) * 0.66);
      const x = -Math.cos(a) * 5.4;
      const z = -Math.sin(a) * 5.4 + 0.4;
      put(new THREE.CylinderGeometry(0.26, 0.32, 5.4, 9), stone, x, 2.2, z);
      put(new THREE.BoxGeometry(0.82, 0.24, 0.82), dark, x, -0.4, z);
      put(new THREE.BoxGeometry(0.74, 0.2, 0.74), dark, x, 4.95, z);
      put(new THREE.TorusGeometry(0.29, 0.03, 5, 24), gold, x, 3.6, z).rotation.x = Math.PI / 2;
    }
  }

  open(): void {
    this.dressed = null;
    this.isOpen = true;
    // gleich zu dem, was neu ist
    const fresh = HEROES.find((h) => this.heroes.store.isFresh(h.id));
    this.shown = fresh?.id ?? this.heroes.id;
    this.root.classList.remove('hidden');
    this.show(this.shown);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.add('hidden');
    this.game.audio.uiClick();
    this.onClose();
  }

  private click(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || el.hasAttribute('disabled')) return;
    const act = el.dataset.act;
    if (act === 'close') this.close();
    else if (act === 'hero') this.show(el.dataset.v as HeroId);
    else if (act === 'choose') this.choose();
    else if (act === 'buy') this.buy();
  }

  private choose(): void {
    if (!this.heroes.store.select(this.shown)) return;
    this.game.audio.anvil();
    this.figure.previewSwing();
    this.refresh();
  }

  private buy(): void {
    if (!this.heroes.store.buy(this.shown, this.game.meta)) return;
    this.game.audio.levelUp();
    this.heroes.store.select(this.shown);
    this.spin = 14;
    this.root.classList.remove('unlocking');
    void this.root.offsetWidth;
    this.root.classList.add('unlocking');
    this.refresh();
  }

  /** Die Vorschaufigur umkleiden: Modell, Startwaffen, Haltung. */
  private dress(def: HeroDef): void {
    this.dressed = def.id;
    this.figure.setHero(def.id);
    this.figure.stats = { ...BASE_STATS, ...def.stats };
    const w = heroLoadout(def.id, this.game.meta);
    this.figure.resetLoadout(w.melee, w.ranged);
    this.figure.heroGauge.power = def.id === 'koloss' ? 0.45 : 0;
    this.figure.heroGauge.charges = 3;
  }

  private show(id: HeroId): void {
    this.shown = id;
    // bei jedem Öffnen neu: die Startwaffen können sich in der Schmiede geändert haben
    if (this.dressed !== id || !this.isOpen) this.dress(heroById(id));
    // dreht sich beim Wechsel ein und bleibt im Dreiviertelprofil stehen
    this.yaw = -1.55;
    this.spin = 5;
    this.swingT = 2.4;
    this.heroes.store.seen(id);
    const def = heroById(id);
    const color = new THREE.Color(def.color);
    this.rimLight.color.copy(color);
    this.glowLight.color.copy(color);
    (this.disc.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(1.3);
    (this.motes.material as THREE.PointsMaterial).color.copy(color);
    this.refresh();
  }

  /** Tafeln neu aufbauen */
  private refresh(): void {
    const store = this.heroes.store;
    const meta = this.game.meta;
    const def = heroById(this.shown);
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.root.style.setProperty('--hc', cssColor(def.color));
    this.root.style.setProperty('--hc2', cssColor(def.color2));

    q('.hs-wallet').innerHTML = MATERIALS.map(
      (m) => `<span class="hs-mat" title="${m.name}" style="--mc:${cssColor(m.color)}">${icon(m.icon)}<b>${meta.count(m.id)}</b></span>`,
    ).join('');

    q('.hs-list').innerHTML = HEROES.map((h) => {
      const open = store.isUnlocked(h.id);
      const tag = !open
        ? meta.affords(h.goal!.cost)
          ? '<em class="buy">freikaufbar</em>'
          : `<em>${icon('ui-lock')}gesperrt</em>`
        : store.selected === h.id
          ? '<em class="on">ausgewählt</em>'
          : store.isFresh(h.id)
            ? '<em class="buy">neu!</em>'
            : '';
      return `<button type="button" class="hs-card${h.id === this.shown ? ' active' : ''}${open ? '' : ' locked'}" data-act="hero" data-v="${h.id}" style="--cc:${cssColor(h.color)}">
        <span class="hs-crest">${heroIcon(h.id)}</span>
        <span class="hs-cardtext"><b>${h.name}</b><small>${h.role}</small>${tag}</span>
      </button>`;
    }).join('');

    q('.hs-plate b').textContent = def.name;
    q('.hs-plate span').textContent = def.title;

    const stats: PlayerStats = { ...BASE_STATS, ...def.stats };
    const bars = BARS.map((b) => {
      const k = clamp(b.value(stats) / b.max, 0.06, 1);
      const base = clamp(b.value(BASE_STATS) / b.max, 0.06, 1);
      return `<div class="hs-stat"><span>${b.label}</span><div class="hs-track"><i style="width:${k * 100}%"></i>${def.id === 'ritter' ? '' : `<u style="left:${base * 100}%" title="Stahlritter"></u>`}</div><b>${b.text(stats)}</b></div>`;
    }).join('');

    const w = heroLoadout(def.id, meta);
    const own = heroById(def.id).weapons;
    const overridden = w.melee !== own.melee || w.ranged !== own.ranged;
    const trait = (kind: string, key: string, name: string, desc: string) =>
      `<div class="hs-trait"><div class="hs-th"><span>${kind}</span><b>${name}</b>${key ? `<kbd>${key}</kbd>` : ''}</div><p>${desc}</p></div>`;

    let action: string;
    if (store.isUnlocked(def.id)) {
      action =
        store.selected === def.id
          ? '<button type="button" class="hs-go chosen" disabled>Ausgewählt</button>'
          : `<button type="button" class="hs-go" data-act="choose">${def.name} wählen</button>`;
    } else {
      const g = def.goal!;
      const p = store.progress;
      const parts = g
        .parts(p)
        .map(([label, have, need]) => `<div class="hs-goal"><span>${label}</span><div class="hs-track"><i style="width:${clamp(have / need, 0, 1) * 100}%"></i></div><b>${Math.min(have, need)} / ${need}</b></div>`)
        .join('');
      const cost = (Object.entries(g.cost) as [MatId, number][])
        .map(([id, n]) => {
          const m = material(id);
          return `<span class="hs-mat${meta.count(id) < n ? ' short' : ''}" title="${m.name}" style="--mc:${cssColor(m.color)}">${icon(m.icon)}<b>${n}</b></span>`;
        })
        .join('');
      action = `<div class="hs-lockbox">
        <div class="hs-how">${icon('ui-lock')}<span>${g.text}</span></div>
        ${parts}
        <div class="hs-or">oder sofort</div>
        <button type="button" class="hs-go" data-act="buy" ${meta.affords(g.cost) || goalMet(def, p) ? '' : 'disabled'}><span>Freikaufen</span><span class="hs-cost">${cost}</span></button>
      </div>`;
    }

    q('.hs-detail').innerHTML = `
      <div class="hs-scroll">
        <div class="hs-role"><span>${def.role}</span><span class="hs-skill" title="Anspruch">${stars(def.skillLevel)}</span></div>
        <p class="hs-desc">${def.desc}</p>
        <p class="hs-play">${def.playstyle}</p>
        <div class="hs-stats">${bars}</div>
        ${trait(def.id === 'ritter' ? 'Stärke' : 'Fähigkeit', def.mechanic.key, def.mechanic.name, def.mechanic.desc)}
        ${trait('Passiv', '', def.passive.name, def.passive.desc)}
        ${trait('Ausweichen', 'Shift', def.dash.name, def.dash.desc)}
        <div class="hs-weapons">Startwaffen: <b>${weaponById(w.melee).name}</b> &amp; <b>${weaponById(w.ranged).name}</b>${overridden ? '<small>Deine Wahl aus der Schmiede hat Vorrang.</small>' : ''}</div>
      </div>
      <div class="hs-action">${action}</div>`;
  }

  update(dt: number): void {
    if (!this.isOpen) return;
    this.time += dt;
    if (this.dragX === null) {
      this.yaw += this.spin * dt;
      this.spin = damp(this.spin, 0, 4, dt);
    }
    this.swingT -= dt;
    if (this.swingT <= 0) {
      this.swingT = 4.2;
      if (this.dragX === null) this.figure.previewSwing();
    }
    this.figure.showcase(dt, this.yaw, this.stage);
    this.disc.rotation.y += dt * 0.25;
    const pos = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    this.moteData.forEach((m, i) => {
      const a = m.a + this.time * 0.08;
      pos.setXYZ(i, Math.cos(a) * m.r, (m.y + this.time * m.s) % 3.4, Math.sin(a) * m.r);
    });
    pos.needsUpdate = true;
  }

  render(renderer: THREE.WebGLRenderer): void {
    // Figur mittig in den freien Bereich zwischen den Tafeln, Größe nach dessen Höhe
    const w = window.innerWidth;
    const h = window.innerHeight;
    const r = (this.root.querySelector('.hs-stage') as HTMLElement).getBoundingClientRect();
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const byHeight = (3.45 * h) / (2 * tan * Math.max(200, r.height));
    const byWidth = (2.7 * h) / (2 * tan * Math.max(200, r.width));
    const d = Math.max(byHeight, byWidth);
    this.camera.position.set(0, 1.0 + d * 0.13, d);
    this.camera.lookAt(0, 0.86, 0);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, w / 2 - (r.left + r.width / 2), h / 2 - (r.top + r.height / 2), w, h);
    this.camera.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}
