import * as THREE from 'three';
import type { AudioSys } from './audio';
import { conflicts, modById, modDiagram, MODS, type ModId } from './forge';
import { icon } from './icons';
import { craftCost, LEVEL_DAMAGE, LEVEL_SLOTS, material, MATERIALS, MAX_LEVEL, upgradeCost, type Cost, type MatId, type Meta } from './meta';
import { TAU, clamp, lerp } from './math';
import { makeCharMaterial } from './models';
import { makeGlowTexture } from './textures';
import { spectralMaterial } from './vfx/magic';
import { STARTER_WEAPONS, WEAPONS, weaponById, type WeaponCat, type WeaponDef } from './weapons';
import './forge.css';

/**
 * Die Schmiede im Hauptmenü: Waffen bauen, aufwerten, Mutationen einsetzen und
 * die Startwaffen wählen.
 */

const NEW_MODS = new Set<ModId>(['gigant', 'beben', 'phantom', 'brand', 'mine', 'schild', 'splitter', 'komet']);

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const fmt = (v: number) => (Math.round(v * 10) / 10).toLocaleString('de-DE');

/** Erste Waffenstufe mit mindestens `n` Plätzen */
const levelForSlots = (n: number) => LEVEL_SLOTS.findIndex((s) => s >= n) + 1;

interface Spark {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
}

export class ForgeScreen {
  isOpen = false;
  private root: HTMLElement;
  private tab: WeaponCat = 'melee';
  private selected = 'fists';
  private pickSlot = -1;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 60);
  private holder = new THREE.Group();
  private runes = new THREE.Group();
  private hammer: THREE.Group;
  private weaponLight = new THREE.PointLight(0xffffff, 10, 8, 1.6);
  private fire = new THREE.PointLight(0xff7a2a, 34, 14, 1.5);
  private coals: THREE.Mesh[] = [];
  private embers: THREE.Points;
  private emberData: { x: number; y: number; z: number; s: number; p: number }[] = [];
  private sparks: Spark[] = [];
  private sparkPoints: THREE.Points;
  private glowTex = makeGlowTexture();
  private glow: THREE.Sprite;
  private shownId = '';
  private shownMods = '';
  private time = 0;
  private yaw = 0;
  private dragX: number | null = null;
  private spinVel = 0.55;
  private strikeT = -1;
  private strikes = 0;
  private reveal = 1;

  constructor(
    private meta: Meta,
    private audio: AudioSys,
    private onClose: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'smithy hidden';
    this.root.innerHTML = `
      <div class="sm-shade"></div>
      <header class="sm-top">
        <button type="button" class="sm-back" data-act="close"><kbd>Esc</kbd> Hauptmenü</button>
        <div class="sm-title">${icon('ui-anvil')}<h1>Die Schmiede</h1></div>
        <div class="sm-wallet"></div>
      </header>
      <aside class="sm-list">
        <div class="sm-tabs">
          <button type="button" data-act="tab" data-v="melee">Nahkampf</button>
          <button type="button" data-act="tab" data-v="ranged">Fernkampf</button>
        </div>
        <div class="sm-items"></div>
      </aside>
      <div class="sm-stage"></div>
      <aside class="sm-detail"></aside>
      <div class="sm-loadout"></div>
      <div class="sm-picker hidden"></div>
      <div class="sm-toast"></div>
    `;
    document.body.appendChild(this.root);

    this.root.addEventListener('click', (e) => this.click(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    const stage = this.root.querySelector('.sm-stage') as HTMLElement;
    stage.addEventListener('pointerdown', (e) => {
      this.dragX = e.clientX;
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (this.dragX === null) return;
      this.spinVel = (e.clientX - this.dragX) * 0.6;
      this.yaw += (e.clientX - this.dragX) * 0.012;
      this.dragX = e.clientX;
    });
    const release = () => (this.dragX = null);
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.repeat) return;
      if (e.code === 'Escape') {
        if (this.pickSlot >= 0) this.closePicker();
        else this.close();
      }
    });

    // ---- Werkstatt
    this.scene.background = new THREE.Color(0x07060a);
    this.scene.fog = new THREE.Fog(0x07060a, 11, 24);
    this.scene.add(new THREE.HemisphereLight(0x9aa6d8, 0x2a140c, 1.1));
    const key = new THREE.DirectionalLight(0xffe2c0, 2.4);
    key.position.set(-4, 6, 6);
    this.scene.add(key);
    const back = new THREE.DirectionalLight(0x6a8cff, 1.6);
    back.position.set(5, 3, -4);
    this.scene.add(back);
    this.fire.position.set(0, -0.4, -3.1);
    this.weaponLight.position.set(0, 1.4, 1.4);
    this.scene.add(this.fire, this.weaponLight);
    this.camera.position.set(0, 1.5, 10.6);
    this.camera.lookAt(0, 0.02, 0);
    this.buildWorkshop();

    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 }));
    this.glow.position.set(0, 1.15, -0.8);
    this.glow.scale.setScalar(5);
    this.holder.position.set(0, 1.2, 0);
    this.runes.position.copy(this.holder.position);
    this.scene.add(this.glow, this.holder, this.runes);
    this.hammer = this.buildHammer();
    this.hammer.visible = false;
    this.scene.add(this.hammer);

    const emberGeo = new THREE.BufferGeometry();
    for (let i = 0; i < 140; i++) this.emberData.push({ x: (Math.random() - 0.5) * 9, y: Math.random() * 7 - 2, z: -3.5 + Math.random() * 5, s: 0.35 + Math.random() * 0.8, p: Math.random() * TAU });
    emberGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(140 * 3), 3));
    const pointMat = (color: number, size: number) => new THREE.PointsMaterial({ map: this.glowTex, color, size, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.embers = new THREE.Points(emberGeo, pointMat(0xff9a40, 0.11));
    this.embers.frustumCulled = false;
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(160 * 3), 3));
    this.sparkPoints = new THREE.Points(sparkGeo, pointMat(0xffe0a0, 0.19));
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.embers, this.sparkPoints);
  }

  private buildWorkshop(): void {
    const iron = new THREE.MeshStandardMaterial({ color: 0x454954, metalness: 0.85, roughness: 0.4 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x3e2a1c, roughness: 0.9, flatShading: true });
    const stone = new THREE.MeshStandardMaterial({ color: 0x2b2730, roughness: 0.95, flatShading: true });
    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      this.scene.add(m);
      return m;
    };
    // Amboss auf einem Holzblock
    put(new THREE.BoxGeometry(2.3, 0.42, 0.95), iron, 0, -0.72, 0);
    const horn = put(new THREE.ConeGeometry(0.21, 1.05, 18), iron, -1.66, -0.72, 0);
    horn.rotation.z = Math.PI / 2;
    put(new THREE.BoxGeometry(1.1, 0.55, 0.62), iron, 0, -1.18, 0);
    put(new THREE.BoxGeometry(1.75, 0.3, 1.02), iron, 0, -1.55, 0);
    put(new THREE.CylinderGeometry(1.08, 1.25, 1.15, 11), wood, 0, -2.27, 0);
    const floor = put(new THREE.CircleGeometry(16, 40), stone, 0, -2.85, 0);
    floor.rotation.x = -Math.PI / 2;
    // Esse: gemauerter Bogen mit Glut darin
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI;
      const b = put(new THREE.BoxGeometry(0.85, 0.62, 0.9), stone, Math.cos(a) * 2.75, -0.45 + Math.sin(a) * 2.6, -3.9);
      b.rotation.z = a - Math.PI / 2;
      b.scale.setScalar(0.94 + (i % 3) * 0.06);
    }
    for (const x of [-2.75, 2.75]) for (let y = -2.5; y < -0.6; y += 0.66) put(new THREE.BoxGeometry(0.85, 0.6, 0.9), stone, x, y, -3.9);
    put(new THREE.BoxGeometry(5.4, 0.55, 1.4), stone, 0, -2.25, -3.9);
    const inner = new THREE.Mesh(
      new THREE.CircleGeometry(2.5, 36),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0xff5a14, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    inner.position.set(0, -0.6, -4.35);
    inner.scale.set(1.1, 1.15, 1);
    this.scene.add(inner);
    const coalGeo = new THREE.IcosahedronGeometry(0.2, 0);
    for (let i = 0; i < 46; i++) {
      const m = put(coalGeo, new THREE.MeshBasicMaterial({ color: 0xff6a1a }), (Math.random() - 0.5) * 4.2, -1.9 + Math.random() * 0.3, -3.9 + Math.random() * 0.6);
      m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      m.scale.setScalar(0.5 + Math.random());
      m.userData.p = Math.random() * TAU;
      this.coals.push(m);
    }
  }

  private buildHammer(): THREE.Group {
    const g = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 1.7, 9), new THREE.MeshStandardMaterial({ color: 0x6a4628, roughness: 0.85 }));
    handle.rotation.z = Math.PI / 2;
    handle.position.x = 0.85;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.8, 0.44), new THREE.MeshStandardMaterial({ color: 0x6a707e, metalness: 0.9, roughness: 0.3, emissive: 0x140c06 }));
    g.add(handle, head);
    return g;
  }

  // ============================================================ Öffnen & Schließen
  open(): void {
    this.isOpen = true;
    this.pickSlot = -1;
    // Gleich dorthin, wo es etwas zu tun gibt
    const craftable = WEAPONS.find((w) => w.forged && !this.meta.isUnlocked(w.id) && this.meta.affords(craftCost(w.id)));
    this.selected = craftable?.id ?? (this.tab === 'melee' ? this.meta.melee : this.meta.ranged);
    this.tab = weaponById(this.selected).cat;
    this.shownId = '';
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.closePicker();
    this.root.classList.add('hidden');
    this.audio.uiClick();
    this.onClose();
  }

  // ============================================================ Bedienung
  private click(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || el.hasAttribute('disabled')) return;
    const v = el.dataset.v ?? '';
    const id = this.selected;
    switch (el.dataset.act) {
      case 'close':
        this.close();
        return;
      case 'tab':
        this.tab = v as WeaponCat;
        this.selected = this.tab === 'melee' ? this.meta.melee : this.meta.ranged;
        this.audio.uiClick();
        break;
      case 'weapon':
        this.selected = v;
        this.tab = weaponById(v).cat;
        this.audio.uiClick();
        break;
      case 'craft':
        if (!this.meta.craft(id)) return;
        this.forge(3);
        this.toast(`${weaponById(id).name} geschmiedet`);
        break;
      case 'upgrade':
        if (!this.meta.upgrade(id)) return;
        this.forge(3);
        this.toast(`${weaponById(id).name} – Stufe ${this.meta.level(id)}`);
        break;
      case 'equip':
        this.meta.equip(id);
        this.audio.charged();
        break;
      case 'slot':
        this.openPicker(Number(v));
        return;
      case 'mod': {
        if (!this.meta.setMod(id, this.pickSlot, v as ModId)) return;
        const mod = modById(v as ModId);
        this.closePicker();
        this.forge(1);
        this.toast(`${mod.name} eingesetzt`);
        break;
      }
      case 'unmod':
        this.meta.setMod(id, this.pickSlot, null);
        this.closePicker();
        this.audio.uiClick();
        break;
      case 'picker-close':
        this.closePicker();
        this.audio.uiClick();
        return;
    }
    this.refresh();
  }

  /** Hammerschläge auf dem Amboss. */
  private forge(strikes: number): void {
    this.strikeT = 0;
    this.strikes = strikes;
    if (strikes >= 3) {
      this.audio.anvil();
      this.reveal = 0;
    } else this.audio.mineHit(0.6, true);
  }

  private toast(text: string): void {
    const el = this.root.querySelector('.sm-toast') as HTMLElement;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  // ============================================================ Darstellung (DOM)
  private costHtml(cost: Cost): string {
    return (Object.entries(cost) as [MatId, number][])
      .map(([id, n]) => {
        const m = material(id);
        const have = this.meta.count(id);
        return `<span class="sm-cost${have < n ? ' short' : ''}" style="--mc:${hex(m.color)}" title="${m.name} – ${m.source}">${icon(m.icon)}<b>${Math.min(have, 999)}</b><i>/ ${n}</i><em>${m.name}</em></span>`;
      })
      .join('');
  }

  private missingHint(cost: Cost): string {
    const miss = (Object.entries(cost) as [MatId, number][]).filter(([id, n]) => this.meta.count(id) < n).map(([id]) => material(id));
    if (!miss.length) return '';
    return `<div class="sm-hint">${miss.map((m) => `<span style="color:${hex(m.color)}">${m.name}</span>: ${m.source}`).join('<br>')}</div>`;
  }

  private canAct(def: WeaponDef): boolean {
    if (!this.meta.isUnlocked(def.id)) return this.meta.affords(craftCost(def.id));
    const l = this.meta.level(def.id);
    return this.meta.canStartWith(def.id) && l < MAX_LEVEL && this.meta.affords(upgradeCost(def, l));
  }

  private refresh(): void {
    const meta = this.meta;
    const def = weaponById(this.selected);
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector(sel) as T;

    q('.sm-wallet').innerHTML = MATERIALS.map(
      (m) => `<span class="sm-mat${meta.count(m.id) ? '' : ' none'}" style="--mc:${hex(m.color)}" title="${m.name} – ${m.source}">${icon(m.icon)}<b>${meta.count(m.id)}</b><em>${m.name}</em></span>`,
    ).join('');

    for (const b of this.root.querySelectorAll<HTMLElement>('.sm-tabs button')) b.classList.toggle('on', b.dataset.v === this.tab);

    const inTab = WEAPONS.filter((w) => w.cat === this.tab);
    const groups: [string, WeaponDef[]][] = [
      ['Schmiedewaffen', inTab.filter((w) => w.forged)],
      ['Startwaffe', inTab.filter((w) => STARTER_WEAPONS.includes(w.id))],
      ['Fundwaffen aus den Runden', inTab.filter((w) => !w.forged && !STARTER_WEAPONS.includes(w.id))],
    ];
    const equipped = this.tab === 'melee' ? meta.melee : meta.ranged;
    const items = q('.sm-items');
    const scroll = items.scrollTop;
    items.innerHTML = groups
      .map(
        ([title, list]) =>
          `<h3>${title}</h3>` +
          list
            .map((w) => {
              const locked = !meta.isUnlocked(w.id);
              const lvl = meta.level(w.id);
              const pips = Array.from({ length: MAX_LEVEL }, (_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('');
              const mods = locked ? '' : meta.mods(w.id).map((m) => `<span style="color:${hex(modById(m).color)}">${icon(modById(m).icon)}</span>`).join('');
              return `<button type="button" class="sm-item${w.id === def.id ? ' on' : ''}${locked ? ' locked' : ''}${this.canAct(w) ? ' ready' : ''}" data-act="weapon" data-v="${w.id}" style="--wc:${hex(w.color)}">
                <span class="ic">${icon(w.icon)}</span>
                <span class="tx"><b>${w.name}</b>${locked ? `<span class="lk">${icon('ui-lock')} noch nicht gebaut</span>` : `<span class="pips">${pips}</span>`}</span>
                <span class="md">${mods}</span>
                ${w.id === equipped ? '<span class="eq">Start</span>' : ''}
              </button>`;
            })
            .join(''),
      )
      .join('');
    items.scrollTop = scroll;
    this.renderDetail(def);

    q('.sm-loadout').innerHTML = [meta.melee, meta.ranged]
      .map((id) => {
        const w = weaponById(id);
        return `<button type="button" data-act="weapon" data-v="${id}" style="--wc:${hex(w.color)}"><small>${w.cat === 'melee' ? 'Linksklick' : 'Rechtsklick'}</small><span>${icon(w.icon)} ${w.name}</span></button>`;
      })
      .join('<div class="lbl">Deine Startwaffen</div>');
  }

  private renderDetail(def: WeaponDef): void {
    const meta = this.meta;
    const id = def.id;
    const unlocked = meta.isUnlocked(id);
    const level = meta.level(id);
    const mult = LEVEL_DAMAGE[level - 1];
    const starter = STARTER_WEAPONS.includes(id);
    const kind = def.forged ? 'Schmiedewaffe' : starter ? 'Startwaffe' : 'Fundwaffe';

    const stats: [string, string][] = def.melee
      ? [
          ['Schaden', fmt(def.melee.dmg * mult)],
          ['Schläge / s', fmt(1 / def.melee.cd)],
          ['Reichweite', `${fmt(def.melee.range)} m`],
        ]
      : [
          ['Schaden', `${fmt(def.ranged!.dmg * mult)}${def.ranged!.count > 1 ? ` × ${def.ranged!.count}` : ''}`],
          def.ranged!.charge > 0 ? ['Aufladen', `${fmt(def.ranged!.charge)} s`] : ['Schüsse / s', fmt(def.ranged!.spinup ?? def.ranged!.rate ?? 6)],
          ['Stufenbonus', `× ${mult.toLocaleString('de-DE')}`],
        ];

    let html = `
      <div class="sm-head" style="--wc:${hex(def.color)}">
        <span class="ic">${icon(def.icon)}</span>
        <div><div class="kind">${kind} · ${def.cat === 'melee' ? 'Nahkampf' : 'Fernkampf'}</div><h2>${def.name}</h2></div>
      </div>
      <p class="sm-desc">${def.desc}</p>
      <p class="sm-special">${def.special}</p>
      <div class="sm-stats">${stats.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>`;

    if (!unlocked) {
      const cost = craftCost(id);
      html += `
        <section class="sm-craft">
          <h3>Bauplan</h3>
          <div class="sm-costs">${this.costHtml(cost)}</div>
          ${this.missingHint(cost)}
          <button type="button" class="btn sm-big" data-act="craft" ${meta.affords(cost) ? '' : 'disabled'}><span>${icon('ui-anvil')} Schmieden</span></button>
        </section>`;
    } else {
      const max = level >= MAX_LEVEL;
      const pips = Array.from({ length: MAX_LEVEL }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('');
      const cost = max ? {} : upgradeCost(def, level);
      const nextSlots = max ? 0 : LEVEL_SLOTS[level] - LEVEL_SLOTS[level - 1];
      html += `
        <section class="sm-level">
          <h3>Stufe ${level} <small>von ${MAX_LEVEL}</small> <span class="pips">${pips}</span></h3>
          ${
            max
              ? `<div class="sm-max">${icon('ui-up')} Meisterwerk: Schaden × ${mult.toLocaleString('de-DE')}, ${LEVEL_SLOTS[level - 1]} Mutationsplätze</div>`
              : `<div class="sm-gain">
                  <span>Schaden <b>× ${mult.toLocaleString('de-DE')}</b> → <b class="new">× ${LEVEL_DAMAGE[level].toLocaleString('de-DE')}</b></span>
                  ${nextSlots ? `<span class="slotplus">+${nextSlots} Mutationsplatz</span>` : ''}
                </div>
                <div class="sm-costs">${this.costHtml(cost)}</div>
                ${this.missingHint(cost)}
                <button type="button" class="btn sm-big" data-act="upgrade" ${meta.affords(cost) ? '' : 'disabled'}><span>${icon('ui-up')} Aufwerten</span></button>`
          }
        </section>`;

      const mods = meta.mods(id);
      const slots = meta.slots(id);
      let boxes = '';
      for (let i = 0; i < 3; i++) {
        if (i >= slots) boxes += `<div class="sm-slot closed">${icon('ui-lock')}<span>ab Stufe ${levelForSlots(i + 1)}</span></div>`;
        else if (mods[i]) {
          const m = modById(mods[i]);
          boxes += `<button type="button" class="sm-slot full" data-act="slot" data-v="${i}" style="--mc:${hex(m.color)}" title="${m.pitch}">${icon(m.icon)}<span>${m.name}</span></button>`;
        } else boxes += `<button type="button" class="sm-slot empty" data-act="slot" data-v="${i}"><b>+</b><span>Mutation</span></button>`;
      }
      html += `
        <section class="sm-mods">
          <h3>Mutationen <small>ändern, wie du spielst – umbauen ist kostenlos</small></h3>
          <div class="sm-slots">${boxes}</div>
          ${mods.map((m) => `<div class="sm-moddesc" style="--mc:${hex(modById(m).color)}"><b>${modById(m).name}</b> ${modById(m).desc}</div>`).join('')}
        </section>`;
    }

    if (meta.canStartWith(id)) {
      const on = (def.cat === 'melee' ? meta.melee : meta.ranged) === id;
      html += on
        ? `<div class="sm-equipped">✓ Du startest jede Runde mit dieser Waffe</div>`
        : `<button type="button" class="btn ghost sm-equip" data-act="equip">Als Startwaffe ausrüsten</button>`;
    } else if (!def.forged) {
      html += `<div class="sm-note">Diese Waffe findest du in den Runden (alle 3 Wellen). Stufe und Mutationen gelten dann sofort.</div>`;
    }

    const box = this.root.querySelector('.sm-detail') as HTMLElement;
    const scroll = box.dataset.id === id ? box.scrollTop : 0;
    box.innerHTML = html;
    box.dataset.id = id;
    box.scrollTop = scroll;
  }

  private openPicker(slot: number): void {
    this.pickSlot = slot;
    this.audio.uiClick();
    const def = weaponById(this.selected);
    const mods = this.meta.mods(def.id);
    const picker = this.root.querySelector('.sm-picker') as HTMLElement;
    const cards = MODS.filter((m) => m.cat === def.cat)
      .sort((a, b) => Number(NEW_MODS.has(b.id)) - Number(NEW_MODS.has(a.id)))
      .map((m) => {
        const here = mods[slot] === m.id;
        const used = mods.includes(m.id) && !here;
        const clash = mods.find((o, i) => i !== slot && conflicts(o, m.id));
        const why = here ? 'In diesem Platz' : used ? 'Schon eingesetzt' : clash ? `Passt nicht zu ${modById(clash).name}` : '';
        return `<button type="button" class="sm-mod${here ? ' here' : ''}${used || clash ? ' off' : ''}" data-act="mod" data-v="${m.id}" style="--mc:${hex(m.color)}" ${used || clash ? 'disabled' : ''}>
          <div class="sketch">${modDiagram(m.id)}</div>
          <div class="name">${icon(m.icon)} ${m.name}${NEW_MODS.has(m.id) ? '<em>Neu</em>' : ''}</div>
          <div class="pitch">${m.pitch}</div>
          <div class="desc">${m.desc}</div>
          ${why ? `<div class="why">${why}</div>` : ''}
        </button>`;
      })
      .join('');
    picker.innerHTML = `
      <div class="sm-picker-box">
        <div class="sm-picker-head">
          <h2>${def.name} <small>· Platz ${slot + 1}</small></h2>
          ${mods[slot] ? '<button type="button" class="btn ghost" data-act="unmod">Platz leeren</button>' : ''}
          <button type="button" class="btn ghost" data-act="picker-close">Zurück</button>
        </div>
        <div class="sm-mod-grid">${cards}</div>
      </div>`;
    picker.classList.remove('hidden');
  }

  private closePicker(): void {
    this.pickSlot = -1;
    this.root.querySelector('.sm-picker')!.classList.add('hidden');
  }

  // ============================================================ 3D
  private showWeapon(def: WeaponDef): void {
    this.holder.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.holder.clear();
    const locked = !this.meta.isUnlocked(def.id);
    const make = () => {
      const root = def.build(makeCharMaterial(def.color, 0.9, THREE.DoubleSide, 0.45)).root;
      // noch nicht gebaut: nur ein dunkler Schemen mit glimmender Kontur
      if (locked) {
        const shade = spectralMaterial(def.color, 0.02, 0.8);
        root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) m.material = shade;
        });
      }
      return root;
    };
    const pair = def.offhand ? [-1, 1] : [0];
    const group = new THREE.Group();
    for (const side of pair) {
      const root = make();
      const wrap = new THREE.Group();
      wrap.add(root);
      wrap.position.x = side * 0.5;
      wrap.rotation.z = side * -0.3;
      group.add(wrap);
    }
    // auf einheitliche Größe bringen und mittig schweben lassen
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = Math.min(3.1 / Math.max(size.y, 0.01), 3.4 / Math.max(size.x, size.z, 0.01), 4);
    group.position.copy(center).multiplyScalar(-s);
    group.scale.setScalar(s);
    this.holder.add(group);
    this.weaponLight.color.setHex(def.color);
    (this.glow.material as THREE.SpriteMaterial).color.setHex(def.color);
  }

  private showRunes(mods: ModId[]): void {
    for (const c of this.runes.children) {
      ((c as THREE.Mesh).material as THREE.Material).dispose();
      (c.children[0] as THREE.Sprite).material.dispose();
    }
    this.runes.clear();
    for (const id of mods) {
      const color = modById(id).color;
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.15), new THREE.MeshBasicMaterial({ color }));
      gem.scale.y = 1.5;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
      halo.scale.setScalar(0.8);
      gem.add(halo);
      this.runes.add(gem);
    }
  }

  private burst(n: number): void {
    for (let i = 0; i < n && this.sparks.length < 160; i++) {
      const a = Math.random() * TAU;
      const sp = 1.5 + Math.random() * 6;
      this.sparks.push({ pos: new THREE.Vector3((Math.random() - 0.5) * 0.3, -0.42, 0.25), vel: new THREE.Vector3(Math.cos(a) * sp, Math.random() * 6, Math.sin(a) * sp * 0.6), life: 0.35 + Math.random() * 0.6 });
    }
  }

  update(dt: number): void {
    if (!this.isOpen) return;
    this.time += dt;
    const def = weaponById(this.selected);
    const key = `${def.id}:${this.meta.isUnlocked(def.id)}`;
    if (key !== this.shownId) {
      const sameWeapon = this.shownId.split(':')[0] === def.id;
      this.shownId = key;
      this.showWeapon(def);
      if (!sameWeapon) {
        this.spinVel = 6;
        this.yaw = -0.4;
      }
    }
    const mods = this.meta.isUnlocked(def.id) ? this.meta.mods(def.id) : [];
    if (mods.join() !== this.shownMods) {
      this.shownMods = mods.join();
      this.showRunes(mods);
    }

    // Waffe dreht sich (ziehen dreht mit Schwung)
    if (this.dragX === null) this.yaw += this.spinVel * dt;
    this.spinVel = lerp(this.spinVel, 0.55, 1 - Math.exp(-2.5 * dt));
    this.reveal = Math.min(1, this.reveal + dt * 1.1);
    const pop = this.reveal < 0.55 ? 1 - Math.sin((this.reveal / 0.55) * Math.PI) * 0.12 : 1 + Math.sin(((this.reveal - 0.55) / 0.45) * Math.PI) * 0.2;
    this.holder.rotation.y = this.yaw;
    this.holder.position.y = 1.2 + Math.sin(this.time * 1.6) * 0.09;
    this.holder.scale.setScalar(pop);
    this.runes.children.forEach((c, i) => {
      const a = this.time * 0.9 + (i / this.runes.children.length) * TAU;
      c.position.set(Math.cos(a) * 1.9, Math.sin(a * 2 + i) * 0.25 - 0.2, Math.sin(a) * 1.2);
      c.rotation.y = this.time * 2;
    });

    // Hammer
    if (this.strikeT >= 0) {
      const before = Math.floor(this.strikeT / 0.2);
      const t0 = this.strikeT;
      this.strikeT += dt;
      // Treffer genau im Takt der Ambossschläge
      if (t0 === 0 || (Math.floor(this.strikeT / 0.2) > before && before + 1 < this.strikes)) this.burst(34);
      const k = (this.strikeT % 0.2) / 0.2;
      this.hammer.visible = this.strikeT < this.strikes * 0.2;
      this.hammer.position.set(0.5, -0.2 + (k < 0.45 ? 0 : (k - 0.45) * 2), 0.55);
      this.hammer.rotation.z = k < 0.45 ? 0.1 : lerp(0.1, 1.1, (k - 0.45) / 0.55);
      if (this.strikeT >= this.strikes * 0.2) {
        this.strikeT = -1;
        this.hammer.visible = false;
      }
    }

    const flicker = 1 + Math.sin(this.time * 11) * 0.07 + Math.sin(this.time * 27) * 0.05;
    this.fire.intensity = 34 * flicker;
    for (const c of this.coals) (c.material as THREE.MeshBasicMaterial).color.setHSL(0.045 + Math.sin(this.time * 1.7 + c.userData.p) * 0.02, 1, clamp(0.32 + Math.sin(this.time * 3.1 + c.userData.p) * 0.2, 0.1, 0.6));
    (this.glow.material as THREE.SpriteMaterial).opacity = 0.2 + Math.sin(this.time * 2) * 0.04 + (1 - this.reveal) * 0.6;

    const ep = this.embers.geometry.attributes.position as THREE.BufferAttribute;
    this.emberData.forEach((d, i) => {
      d.y += d.s * dt;
      if (d.y > 5) d.y = -2.2;
      ep.setXYZ(i, d.x + Math.sin(this.time * d.s + d.p) * 0.3, d.y, d.z);
    });
    ep.needsUpdate = true;
    const sp = this.sparkPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      s.vel.y -= 14 * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (s.life <= 0) this.sparks.splice(i, 1);
    }
    for (let i = 0; i < 160; i++) {
      const s = this.sparks[i];
      if (s) sp.setXYZ(i, s.pos.x, s.pos.y, s.pos.z);
      else sp.setXYZ(i, 0, -50, 0);
    }
    sp.needsUpdate = true;
  }

  render(renderer: THREE.WebGLRenderer): void {
    // Amboss mittig in den freien Bereich zwischen den Tafeln rücken
    const w = window.innerWidth;
    const h = window.innerHeight;
    const stage = (this.root.querySelector('.sm-stage') as HTMLElement).getBoundingClientRect();
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, w / 2 - (stage.left + stage.width / 2), 0, w, h);
    this.camera.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}
