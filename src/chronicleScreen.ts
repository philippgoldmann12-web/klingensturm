import * as THREE from 'three';
import type { AudioSys } from './audio';
import { ACHIEVEMENTS, BLESSINGS, CHAPTER_LABEL, formatReward, type AchChapter, type AchievementDef, type Chronicle } from './chronicle';
import { LANDMARKS } from './landmarks';
import { TAU, clamp } from './math';
import type { Meta } from './meta';
import { relicIcon } from './relicIcons';
import { ASPECTS, ASPECT_LIST, RARITY_NAME, RELICS, relicById, type RelicAspect, type RelicId } from './relics';
import type { PostFX } from './postfx';
import type { Room } from './render/room';
import { buildLibrary } from './rooms/library';
import { buildRelicModel } from './rooms/relicModels';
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
  private viewSig = '';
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
  private room: Room;
  private setRoomColor: (c: THREE.Color) => void;
  private lastDt = 0.016;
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
    const library = buildLibrary(this.scene);
    this.room = library.room;
    this.setRoomColor = library.setColor;
    this.rimLight.position.set(5, 3, -5);
    this.accentLight.position.set(0, 1.4, 2.1);
    this.scene.add(this.rimLight, this.accentLight);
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
        opacity: 0.16,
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
  warmup(postfx: PostFX): void {
    this.holder.add(buildRelicModel(relicById('zeitscherbe'), true), buildRelicModel(relicById('schattenklon'), true));
    postfx.compileRoom(this.scene, this.camera);
    // nicht freigeben: die Materialien halten die übersetzten Programme
    this.holder.clear();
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
        this.root.scrollTop = 0;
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
    this.holder.add(buildRelicModel(relicById(this.selected), showReal));

    const def = relicById(this.selected);
    const col = showReal ? def.color : 0x524b6b;
    this.accentLight.color.setHex(col);
    this.setRoomColor(this.accentLight.color);
    (this.halo.material as THREE.SpriteMaterial).color.setHex(col);
    const rMat = this.runeRing.material as THREE.ShaderMaterial;
    if (rMat.uniforms?.uColor) rMat.uniforms.uColor.value.setHex(col);
  }

  update(dt: number): void {
    this.time += dt;
    this.lastDt = dt;
    this.room.update(dt);
    this.spinVel += (0.55 - this.spinVel) * Math.min(1, dt * 3);
    if (this.dragX === null) this.yaw += this.spinVel * dt;
    this.holder.rotation.y = this.yaw;
    this.holder.position.y = 1.05 + Math.sin(this.time * 2.1) * 0.14;
    this.runeRing.rotation.y += dt * 0.45;
    this.accentLight.intensity = 5.5 + Math.sin(this.time * 3.2) * 0.9;

    const pos = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.dustData.length; i++) {
      const p = this.dustData[i];
      p.y += dt * p.s * 0.45;
      if (p.y > 5) p.y = -2;
      pos.setXYZ(i, p.x + Math.sin(this.time * 0.8 + p.p) * 0.25, p.y, p.z);
    }
    pos.needsUpdate = true;
  }

  render(postfx: PostFX): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Hochformat: Relikt in die Lücke zwischen Liste und Beschreibung rücken
    const gap = w < h ? this.root.querySelector('#chr-stage')?.getBoundingClientRect() : undefined;
    const top = gap && gap.height > 40 ? gap.top + gap.height / 2 : -1;
    const sig = `${w}x${h}:${Math.round(top)}`;
    if (sig !== this.viewSig) {
      this.viewSig = sig;
      this.camera.aspect = w / h;
      if (gap && top > 0) {
        const dist = Math.min(14.5, (3.1 * h) / gap.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
        this.camera.position.set(0, 1.9, dist);
        this.camera.lookAt(0, 0.75, 0);
        this.camera.setViewOffset(w, h, 0, h / 2 - top, w, h);
      } else {
        this.camera.position.set(0, 1.55, 9.6);
        this.camera.lookAt(0, 0.25, 0);
        this.camera.clearViewOffset();
      }
      this.camera.updateProjectionMatrix();
    }
    this.room.render(postfx, this.camera, this.lastDt);
  }
}
