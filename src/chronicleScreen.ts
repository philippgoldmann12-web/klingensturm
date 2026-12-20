import * as THREE from 'three';
import type { AudioSys } from './audio';
import { ACHIEVEMENTS, BLESSINGS, CHAPTER_LABEL, formatReward, type AchChapter, type AchievementDef, type Chronicle } from './chronicle';
import { LANDMARKS } from './landmarks';
import { TAU, clamp } from './math';
import type { Meta } from './meta';
import { relicIcon } from './relicIcons';
import { ASPECTS, ASPECT_LIST, RARITY_NAME, RELICS, relicById, type RelicAspect, type RelicId } from './relics';
import { makeGlowTexture } from './textures';
import { runeDisc } from './vfx/magic';

type Tab = 'relics' | 'achievements' | 'world';

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/**
 * Vollbild-Bildschirm „Die Chronik“ im Hauptmenü (Vorbild: ForgeScreen).
 * Zeigt alle Relikte auf einem drehbaren 3D-Podest, die Taten samt
 * einlösbaren Belohnungen sowie den Feldführer der Kartenorte.
 */
export class ChronicleScreen {
  isOpen = false;
  private root: HTMLDivElement;
  private tab: Tab = 'relics';
  private aspectFilter: RelicAspect | 'all' = 'all';
  private chapterFilter: AchChapter | 'all' = 'all';
  private selected: RelicId = 'glutherz';

  // ---- 3D-Archivkammer
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 60);
  private holder = new THREE.Group();
  private runeRing: THREE.Mesh;
  private accentLight = new THREE.PointLight(0xffcf5a, 14, 12, 1.5);
  private rimLight = new THREE.DirectionalLight(0x7aa4ff, 1.8);
  private dust: THREE.Points;
  private dustData: { x: number; y: number; z: number; s: number; p: number }[] = [];
  private glowTex = makeGlowTexture();
  private halo: THREE.Sprite;
  private shownSig = '';
  private time = 0;
  private yaw = 0;
  private spinVel = 0.55;
  private dragX: number | null = null;
  private toastTimer = 0;

  constructor(
    private chronicle: Chronicle,
    private meta: Meta,
    private audio: AudioSys,
    private onClose: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'chronicle hidden';
    this.root.innerHTML = `
      <div class="chr-shade"></div>
      <header class="chr-top">
        <button type="button" class="chr-back" data-act="close"><kbd>Esc</kbd> Hauptmenü</button>
        <div class="chr-title">${relicIcon('chr-book')}<h1>Die Chronik</h1></div>
        <nav class="chr-nav">
          <button type="button" data-act="tab" data-v="relics">${relicIcon('chr-relic')}<span>Reliktkammer</span></button>
          <button type="button" data-act="tab" data-v="achievements">${relicIcon('chr-trophy')}<span>Taten</span><i class="chr-dot hidden" id="chr-ach-dot"></i></button>
          <button type="button" data-act="tab" data-v="world">${relicIcon('chr-scroll')}<span>Orte &amp; Bilanz</span></button>
        </nav>
        <div class="chr-summary" id="chr-summary"></div>
      </header>
      <div class="chr-body" id="chr-body"></div>
      <div class="chr-toast-local" id="chr-toast-local"></div>
    `;
    document.body.appendChild(this.root);

    this.root.addEventListener('click', (e) => this.onClick(e));
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.repeat) return;
      if (e.code === 'Escape') this.close();
    });

    // ---- 3D-Szene aufbauen
    this.scene.background = new THREE.Color(0x080710);
    this.scene.fog = new THREE.Fog(0x080710, 10, 26);
    this.scene.add(new THREE.HemisphereLight(0x9ca8e0, 0x201528, 1.15));
    const key = new THREE.DirectionalLight(0xffe8c8, 2.2);
    key.position.set(-4, 7, 6);
    this.rimLight.position.set(5, 3, -5);
    this.accentLight.position.set(0, 1.4, 2.1);
    this.scene.add(key, this.rimLight, this.accentLight);
    this.camera.position.set(0, 1.55, 9.6);
    this.camera.lookAt(0, 0.25, 0);

    this.buildSanctuary();

    this.runeRing = runeDisc(0xffcf5a, 0.65, 1.5);
    this.runeRing.position.set(0, -0.58, 0);
    this.runeRing.scale.setScalar(2.3);
    this.scene.add(this.runeRing);

    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xffcf5a,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.34,
      }),
    );
    this.halo.position.set(0, 1.05, -0.7);
    this.halo.scale.setScalar(4.8);
    this.holder.position.set(0, 1.05, 0);
    this.scene.add(this.halo, this.holder);

    // Schwebender Archivstaub
    const geo = new THREE.BufferGeometry();
    for (let i = 0; i < 120; i++) {
      this.dustData.push({
        x: (Math.random() - 0.5) * 10,
        y: Math.random() * 7 - 2,
        z: -4 + Math.random() * 6,
        s: 0.25 + Math.random() * 0.55,
        p: Math.random() * TAU,
      });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(120 * 3), 3));
    this.dust = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: this.glowTex,
        color: 0xf4d58d,
        size: 0.11,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  private buildSanctuary(): void {
    const stone = new THREE.MeshStandardMaterial({ color: 0x262230, roughness: 0.92, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x16131d, roughness: 0.88, flatShading: true });
    const gold = new THREE.MeshStandardMaterial({ color: 0xb99448, roughness: 0.32, metalness: 0.85 });

    const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      this.scene.add(m);
      return m;
    };

    // Gestuftes Relikt-Podest
    put(new THREE.CylinderGeometry(1.15, 1.35, 0.34, 8), stone, 0, -0.82, 0);
    put(new THREE.CylinderGeometry(0.75, 0.96, 1.15, 8), dark, 0, -1.55, 0);
    put(new THREE.CylinderGeometry(1.45, 1.7, 0.32, 8), stone, 0, -2.26, 0);
    const band = put(new THREE.TorusGeometry(1.18, 0.035, 6, 28), gold, 0, -0.66, 0);
    band.rotation.x = Math.PI / 2;

    const floor = put(new THREE.CircleGeometry(18, 40), dark, 0, -2.44, 0);
    floor.rotation.x = -Math.PI / 2;

    // Hintergrund-Säulen im Halbkreis
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * 0.78 + (i / 5) * Math.PI * 0.56;
      const r = 6.2;
      const x = Math.sin(a) * r;
      const z = -Math.cos(a) * r - 1.5;
      put(new THREE.CylinderGeometry(0.32, 0.38, 6.8, 7), stone, x, 0.8, z);
      put(new THREE.BoxGeometry(0.95, 0.28, 0.95), stone, x, -2.28, z);
    }
  }

  /** Baut für jedes Relikt eine eigene kleine 3D-Skulptur. */
  /** Alte Skulpturen samt eigener Geometrien und Materialien freigeben. */
  private dropSculptures(): void {
    for (const old of [...this.holder.children]) {
      old.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
      });
      this.holder.remove(old);
    }
  }

  /** Shader der Reliktkammer vorab übersetzen, damit das erste Öffnen nicht ruckelt. */
  warmup(renderer: THREE.WebGLRenderer): void {
    this.holder.add(this.buildRelicSculpture('glueckswuerfel', true));
    renderer.compile(this.scene, this.camera);
    // nicht freigeben: die Materialien halten die übersetzten Programme
    this.holder.clear();
  }

  private buildRelicSculpture(id: RelicId, discovered: boolean): THREE.Group {
    const def = relicById(id);
    const g = new THREE.Group();
    const c = discovered ? def.color : 0x2a2736;
    const main = new THREE.MeshStandardMaterial({
      color: c,
      emissive: discovered ? c : 0x161420,
      emissiveIntensity: discovered ? 0.45 : 0.2,
      roughness: discovered ? 0.28 : 0.78,
      metalness: discovered ? 0.65 : 0.25,
      flatShading: true,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: discovered ? 0xd8b45c : 0x262430,
      roughness: 0.3,
      metalness: 0.88,
    });
    const core = new THREE.MeshStandardMaterial({
      color: discovered ? 0xffffff : 0x353245,
      emissive: discovered ? c : 0x222030,
      emissiveIntensity: discovered ? 1.5 : 0.25,
      roughness: 0.2,
    });

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number] = [0, 0, 0], r: [number, number, number] = [0, 0, 0]) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(p[0], p[1], p[2]);
      m.rotation.set(r[0], r[1], r[2]);
      g.add(m);
      return m;
    };

    if (id.includes('krone') || id === 'winterkrone' || id === 'sonnenkrone') {
      // Krone / Heiligenschein
      add(new THREE.TorusGeometry(0.76, 0.12, 8, 24), metal, [0, -0.1, 0], [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        add(new THREE.ConeGeometry(0.14, 0.62, 4), i % 2 === 0 ? core : main, [Math.cos(a) * 0.74, 0.26, Math.sin(a) * 0.74]);
      }
      add(new THREE.OctahedronGeometry(0.32, 0), core, [0, 0.2, 0]);
    } else if (id === 'blutkelch') {
      add(new THREE.CylinderGeometry(0.62, 0.26, 0.72, 10), metal, [0, 0.35, 0]);
      add(new THREE.CylinderGeometry(0.11, 0.14, 0.65, 8), metal, [0, -0.25, 0]);
      add(new THREE.CylinderGeometry(0.45, 0.52, 0.14, 10), metal, [0, -0.6, 0]);
      add(new THREE.SphereGeometry(0.36, 12, 10), core, [0, 0.62, 0]);
    } else if (id === 'zwiegesicht') {
      // zwei Gesichter, Rücken an Rücken
      for (const side of [1, -1]) {
        add(new THREE.SphereGeometry(0.62, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), side > 0 ? main : metal, [0, 0, side * 0.08], [(side * Math.PI) / 2, 0, 0]);
        add(new THREE.OctahedronGeometry(0.13, 0), core, [-0.22, 0.14, side * 0.66]);
        add(new THREE.OctahedronGeometry(0.13, 0), core, [0.22, 0.14, side * 0.66]);
      }
      add(new THREE.TorusGeometry(0.66, 0.07, 6, 28), metal);
    } else if (id === 'opferdolch' || id === 'henkerbeil' || id === 'berserkerzahn' || id === 'vampirfang' || id === 'rauhreif') {
      // Klinge / Fangzahn
      add(new THREE.ConeGeometry(0.24, 1.55, 4), main, [0, 0.25, 0], [0, 0, 0.14]);
      add(new THREE.BoxGeometry(0.86, 0.13, 0.18), metal, [0, -0.35, 0], [0, 0, 0.14]);
      add(new THREE.CylinderGeometry(0.08, 0.09, 0.55, 7), metal, [0.06, -0.68, 0], [0, 0, 0.14]);
      add(new THREE.OctahedronGeometry(0.16, 0), core, [0, -0.35, 0]);
    } else if (id === 'glueckswuerfel') {
      // Magischer Würfel
      add(new THREE.BoxGeometry(1.05, 1.05, 1.05), main, [0, 0, 0], [0.55, 0.65, 0.2]);
      add(new THREE.BoxGeometry(1.12, 1.12, 1.12), new THREE.MeshBasicMaterial({ color: c, wireframe: true, transparent: true, opacity: 0.6 }), [0, 0, 0], [0.55, 0.65, 0.2]);
    } else if (id === 'donnerring' || id === 'frostkranz' || id === 'sturmkompass') {
      // Ring + schwebende Splitter
      add(new THREE.TorusGeometry(0.82, 0.09, 8, 28), metal, [0, 0, 0], [0.4, 0.3, 0]);
      add(new THREE.TorusGeometry(0.55, 0.06, 8, 24), core, [0, 0, 0], [-0.6, 0.2, 0.5]);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU;
        add(new THREE.OctahedronGeometry(0.2, 0), main, [Math.cos(a) * 0.9, Math.sin(a) * 0.45, Math.sin(a) * 0.4]);
      }
    } else if (id === 'zeitscherbe') {
      // Sanduhr-Kristall
      add(new THREE.ConeGeometry(0.56, 0.85, 6), main, [0, -0.45, 0]);
      add(new THREE.ConeGeometry(0.56, 0.85, 6), main, [0, 0.45, 0], [Math.PI, 0, 0]);
      add(new THREE.TorusGeometry(0.62, 0.06, 6, 20), metal, [0, 0.86, 0], [Math.PI / 2, 0, 0]);
      add(new THREE.TorusGeometry(0.62, 0.06, 6, 20), metal, [0, -0.86, 0], [Math.PI / 2, 0, 0]);
      add(new THREE.OctahedronGeometry(0.22, 0), core, [0, 0, 0]);
    } else if (id === 'reifaegis' || id === 'dornenpanzer' || id === 'kristallspiegel' || id === 'schattenklon') {
      // Schild / Spiegel
      add(new THREE.CylinderGeometry(0.85, 0.72, 0.16, 6), main, [0, 0, 0], [Math.PI / 2, 0, 0]);
      add(new THREE.TorusGeometry(0.84, 0.08, 6, 6), metal, [0, 0, 0]);
      add(new THREE.OctahedronGeometry(0.32, 0), core, [0, 0, 0.14]);
    } else if (id === 'seelenmagnet') {
      add(new THREE.TorusGeometry(0.68, 0.18, 8, 22, Math.PI), main, [0, 0.15, 0], [0, 0, Math.PI]);
      add(new THREE.BoxGeometry(0.36, 0.55, 0.36), metal, [-0.68, 0.4, 0]);
      add(new THREE.BoxGeometry(0.36, 0.55, 0.36), metal, [0.68, 0.4, 0]);
      add(new THREE.OctahedronGeometry(0.22, 0), core, [0, 0.5, 0]);
    } else if (id === 'phoenixfeder' || id === 'windtanz') {
      // Flügel / Feder
      add(new THREE.ConeGeometry(0.26, 1.8, 5), main, [0, 0.1, 0], [0, 0, -0.22]);
      add(new THREE.ConeGeometry(0.18, 1.3, 5), core, [0.22, 0.25, 0.06], [0, 0, -0.35]);
      add(new THREE.ConeGeometry(0.16, 1.1, 5), metal, [-0.2, 0.18, -0.05], [0, 0, -0.1]);
    } else {
      // Kristall-Herz / Relikt-Kern
      add(new THREE.IcosahedronGeometry(0.66, 0), main, [0, 0, 0]);
      add(new THREE.TorusGeometry(0.95, 0.05, 6, 26), metal, [0, 0, 0], [0.55, 0.25, 0]);
      add(new THREE.OctahedronGeometry(0.35, 0), core, [0, 0.85, 0]);
    }
    return g;
  }

  // ============================================================ Öffnen & Schließen
  open(): void {
    this.isOpen = true;
    this.shownSig = '';
    // Falls einlösbare Belohnungen warten, direkt auf Taten aufmerksam machen
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.root.classList.add('hidden');
    this.audio.uiClick();
    this.onClose();
  }

  // ============================================================ Bedienung & Rendering
  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || el.hasAttribute('disabled')) return;
    const act = el.dataset.act;
    const v = el.dataset.v ?? '';
    switch (act) {
      case 'close':
        this.close();
        return;
      case 'tab':
        this.tab = v as Tab;
        this.audio.uiClick();
        this.refresh();
        return;
      case 'aspect':
        this.aspectFilter = v as RelicAspect | 'all';
        this.audio.uiClick();
        this.refresh();
        return;
      case 'chapter':
        this.chapterFilter = v as AchChapter | 'all';
        this.audio.uiClick();
        this.refresh();
        return;
      case 'relic':
        this.selected = v as RelicId;
        this.spinVel = 2.4;
        this.audio.uiClick();
        this.refresh();
        return;
      case 'claim':
        if (this.chronicle.claim(v, this.meta)) {
          this.audio.levelUp();
          this.showLocalToast('Schmiedebeute eingefordert!');
          this.refresh();
        }
        return;
      case 'claim-all': {
        const n = this.chronicle.claimAll(this.meta);
        if (n > 0) {
          this.audio.levelUp();
          this.showLocalToast(`${n} Belohnungen für die Schmiede eingefordert!`);
          this.refresh();
        }
        return;
      }
    }
  }

  private showLocalToast(text: string): void {
    const el = this.root.querySelector('#chr-toast-local') as HTMLElement;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600);
  }

  private refresh(): void {
    const d = this.chronicle.snapshot;
    const unclaimed = this.chronicle.unclaimedCount;
    const dot = this.root.querySelector('#chr-ach-dot') as HTMLElement;
    dot.classList.toggle('hidden', unclaimed === 0);
    dot.textContent = unclaimed > 0 ? String(unclaimed) : '';

    this.root.querySelectorAll<HTMLElement>('.chr-nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === this.tab));
    (this.root.querySelector('#chr-summary') as HTMLElement).innerHTML = `
      <span>${relicIcon('chr-relic')}<b>${this.chronicle.discoveredCount}</b>/${RELICS.length} Relikte</span>
      <span>${relicIcon('chr-trophy')}<b>${d.unlockedAch.length}</b>/${ACHIEVEMENTS.length} Taten</span>
    `;

    const body = this.root.querySelector('#chr-body') as HTMLElement;
    this.root.dataset.tab = this.tab;

    if (this.tab === 'relics') {
      this.renderRelicsTab(body);
      this.sync3D();
    } else if (this.tab === 'achievements') {
      this.renderAchievementsTab(body);
    } else {
      this.renderWorldTab(body);
    }
  }

  private renderRelicsTab(body: HTMLElement): void {
    const d = this.chronicle.snapshot;
    const list = this.aspectFilter === 'all' ? RELICS : RELICS.filter((r) => r.aspect === this.aspectFilter);
    const filters = [
      `<button type="button" class="${this.aspectFilter === 'all' ? 'on' : ''}" data-act="aspect" data-v="all">Alle (${RELICS.length})</button>`,
      ...ASPECT_LIST.map(
        (a) =>
          `<button type="button" class="${this.aspectFilter === a.id ? 'on' : ''}" style="--ac:${a.hex}" data-act="aspect" data-v="${a.id}">${relicIcon(a.icon)}${a.name}</button>`,
      ),
    ].join('');

    const cards = list
      .map((r) => {
        const found = (d.discovered[r.id] ?? 0) > 0;
        const unlocked = this.chronicle.isRelicUnlocked(r.id);
        const sel = r.id === this.selected;
        const stateCls = !unlocked ? ' locked' : found ? ' found' : ' unseen';
        return `
          <button type="button" class="chr-ricon r-${r.rarity}${stateCls}${sel ? ' sel' : ''}" style="--rc:${hex(r.color)}" data-act="relic" data-v="${r.id}" title="${unlocked ? r.name : 'Noch gesperrt'}">
            <span class="ico">${relicIcon(r.icon)}</span>
            <em>${found || unlocked ? r.name : '???'}</em>
            ${!unlocked ? '<i class="lk">Gesperrt</i>' : found ? `<i class="ct">×${d.discovered[r.id]}</i>` : '<i class="un">Neu</i>'}
          </button>`;
      })
      .join('');

    const r = relicById(this.selected);
    const a = ASPECTS[r.aspect];
    const foundCount = d.discovered[r.id] ?? 0;
    const unlocked = this.chronicle.isRelicUnlocked(r.id);
    const reqAch = r.unlockAch ? ACHIEVEMENTS.find((x) => x.id === r.unlockAch) : null;

    body.innerHTML = `
      <aside class="chr-left">
        <div class="chr-filters">${filters}</div>
        <div class="chr-rgrid">${cards}</div>
      </aside>
      <div class="chr-stage" id="chr-stage"><div class="chr-drag-hint">Ziehen zum Drehen</div></div>
      <aside class="chr-detail">
        <div class="chr-dhead" style="--rc:${hex(r.color)};--ac:${a.hex}">
          <div class="chr-dico">${relicIcon(r.icon)}</div>
          <div>
            <div class="chr-dtags">
              <span class="chr-rar r-${r.rarity}">${RARITY_NAME[r.rarity]}</span>
              <span class="chr-asp" style="color:${a.hex}">${relicIcon(a.icon)} ${a.name}</span>
            </div>
            <h2>${unlocked ? r.name : 'Versiegeltes Relikt'}</h2>
          </div>
        </div>
        ${
          !unlocked && reqAch
            ? `<div class="chr-lockbox"><b>Freischaltung über Chronik-Tat:</b><br>${reqAch.name} — ${reqAch.desc}</div>`
            : `<p class="chr-ddesc">${r.desc}</p><p class="chr-dflav">„${r.flavor}“</p>`
        }
        <div class="chr-dstat">
          <span>Status</span>
          <b>${!unlocked ? 'Gesperrt' : foundCount > 0 ? `Entdeckt (${foundCount}× gefunden)` : 'Freigeschaltet · noch nicht gefunden'}</b>
        </div>
        <div class="chr-synbox" style="--ac:${a.hex}">
          <div class="chr-synt">${relicIcon(a.icon)} Aspekt-Resonanzen: ${a.name}</div>
          <div class="chr-synr"><b>2 Relikte · ${a.t2Name}</b><span>${a.t2Desc}</span></div>
          <div class="chr-synr"><b>4 Relikte · ${a.t4Name}</b><span>${a.t4Desc}</span></div>
        </div>
      </aside>
    `;

    const stage = body.querySelector('#chr-stage') as HTMLElement;
    stage.addEventListener('pointerdown', (ev) => {
      this.dragX = ev.clientX;
      stage.setPointerCapture(ev.pointerId);
    });
    stage.addEventListener('pointermove', (ev) => {
      if (this.dragX === null) return;
      this.spinVel = (ev.clientX - this.dragX) * 0.6;
      this.yaw += (ev.clientX - this.dragX) * 0.012;
      this.dragX = ev.clientX;
    });
    const rel = () => (this.dragX = null);
    stage.addEventListener('pointerup', rel);
    stage.addEventListener('pointercancel', rel);
  }

  private renderAchievementsTab(body: HTMLElement): void {
    const d = this.chronicle.snapshot;
    const unclaimed = this.chronicle.unclaimedCount;
    const chapters: (AchChapter | 'all')[] = ['all', 'kampf', 'entdeckung', 'sammlung', 'legenden'];
    const filterHtml = chapters
      .map((c) => `<button type="button" class="${this.chapterFilter === c ? 'on' : ''}" data-act="chapter" data-v="${c}">${c === 'all' ? 'Alle Kapitel' : CHAPTER_LABEL[c]}</button>`)
      .join('');

    const blessingsHtml = Object.values(BLESSINGS)
      .map((b) => {
        const on = this.chronicle.hasBlessing(b.id);
        return `<div class="chr-bless${on ? ' on' : ''}">${relicIcon(b.icon)}<div><b>${b.name}</b><span>${b.desc}</span></div><em>${on ? 'Aktiv' : 'Gesperrt'}</em></div>`;
      })
      .join('');

    const list = this.chapterFilter === 'all' ? ACHIEVEMENTS : ACHIEVEMENTS.filter((a) => a.chapter === this.chapterFilter);
    const cardsHtml = list
      .map((a: AchievementDef) => {
        const p = a.progress(d);
        const pct = Math.round(clamp(p.cur / Math.max(1, p.target), 0, 1) * 100);
        const done = this.chronicle.isUnlocked(a.id);
        const claimed = this.chronicle.isClaimed(a.id);
        const canClaim = done && !!a.rewardMats && !claimed;
        const badge = canClaim
          ? `<button type="button" class="chr-claim" data-act="claim" data-v="${a.id}">Einfordern</button>`
          : done
            ? `<span class="chr-done">${relicIcon('chr-check')} ${a.rewardMats ? 'Eingelöst' : 'Aktiv'}</span>`
            : `<span class="chr-prog">${Math.min(p.cur, p.target)} / ${p.target}</span>`;
        return `
          <div class="chr-ach${done ? ' done' : ''}${canClaim ? ' ready' : ''}">
            <div class="ca-ico">${relicIcon(a.icon)}</div>
            <div class="ca-main">
              <div class="ca-top"><b>${a.name}</b><small>${CHAPTER_LABEL[a.chapter]}</small></div>
              <div class="ca-desc">${a.desc}</div>
              <div class="ca-bar"><i style="width:${pct}%"></i></div>
              <div class="ca-rew">${relicIcon('chr-sparkle')} ${formatReward(a)}</div>
            </div>
            <div class="ca-act">${badge}</div>
          </div>`;
      })
      .join('');

    body.innerHTML = `
      <div class="chr-scrollpane">
        <div class="chr-blessings">${blessingsHtml}</div>
        <div class="chr-ach-bar">
          <div class="chr-filters">${filterHtml}</div>
          ${unclaimed > 0 ? `<button type="button" class="btn chr-claim-all" data-act="claim-all">Alle Belohnungen einfordern (${unclaimed})</button>` : ''}
        </div>
        <div class="chr-ach-grid">${cardsHtml}</div>
      </div>
    `;
  }

  private renderWorldTab(body: HTMLElement): void {
    const s = this.chronicle.snapshot.stats;
    const vis = this.chronicle.snapshot.visitedLandmarks;
    const stats = [
      ['Runden gespielt', s.runs],
      ['Beste Welle', s.bestWave],
      ['Gegner besiegt', s.kills],
      ['Bosse bezwungen', s.bosses],
      ['Höchste Kombo', s.bestCombo],
      ['Perfektes Ausweichen', s.perfectDodges],
      ['Relikttruhen geöffnet', s.chests],
      ['Orte entdeckt', s.landmarks],
      ['Relikte gesammelt', s.relicsCollected],
      ['Sterne geborgen', s.stars],
      ['Schwüre gehalten', s.bells],
      ['Superattacken', s.supers],
    ];
    const lmCards = LANDMARKS.map(
      (l) => `
      <div class="chr-lm" style="--lc:${l.hex}">
        <div class="clm-ico">${relicIcon(l.icon)}</div>
        <div class="clm-txt">
          <div class="clm-top"><b>${l.name}</b><em>${vis[l.id] ? `${vis[l.id]}× genutzt` : 'Noch unentdeckt'}</em></div>
          <p>${l.summary}</p>
          <small>Risiko: ${l.risk}</small>
        </div>
      </div>`,
    ).join('');

    body.innerHTML = `
      <div class="chr-scrollpane">
        <h3 class="chr-sec">Orte im Zwielicht</h3>
        <div class="chr-lm-grid">${lmCards}</div>
        <h3 class="chr-sec">Bilanz der Chronik</h3>
        <div class="chr-stat-grid">${stats.map(([k, v]) => `<div class="chr-st"><b>${v}</b><span>${k}</span></div>`).join('')}</div>
      </div>
    `;
  }

  private sync3D(): void {
    const found = (this.chronicle.snapshot.discovered[this.selected] ?? 0) > 0;
    const unlocked = this.chronicle.isRelicUnlocked(this.selected);
    const showReal = found || unlocked;
    const sig = `${this.selected}:${showReal ? 1 : 0}`;
    if (sig === this.shownSig) return;
    this.shownSig = sig;
    this.dropSculptures();
    this.holder.add(this.buildRelicSculpture(this.selected, showReal));

    const def = relicById(this.selected);
    const col = showReal ? def.color : 0x524b6b;
    this.accentLight.color.setHex(col);
    (this.halo.material as THREE.SpriteMaterial).color.setHex(col);
    const rMat = this.runeRing.material as THREE.ShaderMaterial;
    if (rMat.uniforms?.uColor) rMat.uniforms.uColor.value.setHex(col);
  }

  update(dt: number): void {
    this.time += dt;
    this.spinVel += (0.55 - this.spinVel) * Math.min(1, dt * 3);
    if (this.dragX === null) this.yaw += this.spinVel * dt;
    this.holder.rotation.y = this.yaw;
    this.holder.position.y = 1.05 + Math.sin(this.time * 2.1) * 0.14;
    this.runeRing.rotation.y += dt * 0.45;
    this.accentLight.intensity = 13 + Math.sin(this.time * 3.2) * 2.2;

    const pos = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.dustData.length; i++) {
      const p = this.dustData[i];
      p.y += dt * p.s * 0.45;
      if (p.y > 5) p.y = -2;
      pos.setXYZ(i, p.x + Math.sin(this.time * 0.8 + p.p) * 0.25, p.y, p.z);
    }
    pos.needsUpdate = true;
  }

  render(renderer: THREE.WebGLRenderer): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (Math.abs(this.camera.aspect - w / h) > 0.001) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    renderer.render(this.scene, this.camera);
  }
}
