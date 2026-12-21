import * as THREE from 'three';
import type { AudioSys } from '../audio';
import { consumeArrival, currentWorld, travelTo, worldDef, WORLDS, type WorldId } from './defs';
import { buildDiorama, type Diorama } from './diorama';
import './worlds.css';

/** Die Weltenwahl im Hauptmenü: eine schwebende Insel je Schauplatz. */
export class WorldScreen {
  isOpen = false;
  private root: HTMLElement;
  private selected: WorldId = currentWorld();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.1, 200);
  private dioramas = new Map<WorldId, Diorama>();
  private shown: Diorama | null = null;
  private skyUniforms = { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } };
  private time = 0;
  private reveal = 1;
  private yaw = 0.35;
  private spin = 0.16;
  private dragX: number | null = null;
  private leaving = false;

  constructor(
    private audio: AudioSys,
    private onClose: () => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'worlds hidden';
    this.root.innerHTML = `
      <header class="wd-top">
        <button type="button" class="wd-back" data-act="close"><kbd>Esc</kbd> Hauptmenü</button>
        <h1>Die Welten</h1>
        <div class="wd-hint"><kbd>←</kbd><kbd>→</kbd> ansehen · <kbd>Enter</kbd> reisen</div>
      </header>
      <aside class="wd-list">${WORLDS.map(
        (w) => `
        <button type="button" class="wd-card" data-act="pick" data-v="${w.id}" style="--w:${w.color};--w2:${w.color2}">
          <i></i><span><b>${w.name}</b><small>${w.tagline}</small></span><em>${w.id === currentWorld() ? 'Du bist hier' : ''}</em>
        </button>`,
      ).join('')}</aside>
      <div class="wd-stage"></div>
      <aside class="wd-detail"></aside>
      <div class="wd-veil"></div>`;
    document.body.appendChild(this.root);
    this.root.addEventListener('click', (e) => this.click(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());

    const stage = this.root.querySelector('.wd-stage') as HTMLElement;
    stage.addEventListener('pointerdown', (e) => {
      this.dragX = e.clientX;
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (this.dragX === null) return;
      this.yaw += (e.clientX - this.dragX) * 0.008;
      this.spin = (e.clientX - this.dragX) * 0.4;
      this.dragX = e.clientX;
    });
    const release = () => (this.dragX = null);
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);

    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.repeat || this.leaving || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape') this.close();
      else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp' || e.code === 'KeyA') this.step(-1);
      else if (e.code === 'ArrowRight' || e.code === 'ArrowDown' || e.code === 'KeyD') this.step(1);
      else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.travel();
      }
    });

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(80, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: this.skyUniforms,
        vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform vec3 top;
          uniform vec3 bottom;
          varying vec3 vD;
          void main() {
            vec3 d = normalize(vD);
            vec3 col = mix(bottom, top, smoothstep(-0.45, 0.4, d.y));
            vec2 g = vec2(atan(d.z, d.x) * 90.0, d.y * 140.0);
            float h = fract(sin(dot(floor(g), vec2(127.1, 311.7))) * 43758.5453);
            col += step(0.986, h) * smoothstep(0.3, 0.0, length(fract(g) - 0.5)) * smoothstep(-0.2, 0.3, d.y) * 0.7;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.scene.add(sky);

    if (consumeArrival()) this.arrival();
  }

  /** Kurze Titelblende nach einer Reise */
  private arrival(): void {
    const def = worldDef(currentWorld());
    const card = document.createElement('div');
    card.className = 'wd-arrival';
    card.style.setProperty('--w', def.color);
    card.innerHTML = `<small>Angekommen</small><h2>${def.name}</h2><p>${def.tagline}</p>`;
    document.body.appendChild(card);
    // erst nach der Blende entfernen: sie beginnt mit dem ersten Bild, nicht schon beim Laden
    card.addEventListener('animationend', (e) => e.target === card && card.remove());
  }

  open(): void {
    this.isOpen = true;
    this.root.classList.remove('hidden');
    this.selected = currentWorld();
    this.shown = null;
    this.refresh();
  }

  close(): void {
    if (!this.isOpen || this.leaving) return;
    this.isOpen = false;
    this.root.classList.add('hidden');
    this.audio.uiClick();
    this.onClose();
  }

  private click(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || this.leaving) return;
    el.blur();
    if (el.dataset.act === 'close') this.close();
    else if (el.dataset.act === 'travel') this.travel();
    else if (el.dataset.act === 'pick') this.pick(el.dataset.v as WorldId);
  }

  private step(d: number): void {
    const i = WORLDS.findIndex((w) => w.id === this.selected);
    this.pick(WORLDS[(i + d + WORLDS.length) % WORLDS.length].id);
  }

  private pick(id: WorldId): void {
    if (id === this.selected) return;
    this.selected = id;
    this.audio.uiClick();
    this.refresh();
  }

  private travel(): void {
    if (this.selected === currentWorld()) {
      this.close();
      return;
    }
    this.leaving = true;
    this.audio.uiClick();
    this.root.classList.add('leaving');
    window.setTimeout(() => {
      if (travelTo(this.selected)) return;
      this.leaving = false;
      this.root.classList.remove('leaving');
    }, 520);
  }

  private refresh(): void {
    const def = worldDef(this.selected);
    const here = def.id === currentWorld();
    this.root.style.setProperty('--w', def.color);
    this.root.style.setProperty('--w2', def.color2);
    this.root.querySelectorAll<HTMLElement>('.wd-card').forEach((c) => c.classList.toggle('sel', c.dataset.v === def.id));
    const box = this.root.querySelector('.wd-detail') as HTMLElement;
    box.innerHTML = `
      <small class="wd-tag">${def.tagline}</small>
      <h2>${def.name}</h2>
      <p class="wd-desc">${def.desc}</p>
      <ul>${def.traits.map((t) => `<li><em>${t.icon}</em><p><b>${t.name}</b>${t.text}</p></li>`).join('')}</ul>
      <button type="button" class="wd-go" data-act="travel">${here ? 'Du bist hier' : 'Hierher reisen'}<small>${here ? 'zurück zum Hauptmenü' : 'Enter'}</small></button>`;
    box.classList.remove('in');
    void box.offsetWidth;
    box.classList.add('in');
  }

  update(dt: number): void {
    if (!this.isOpen) return;
    this.time += dt;
    let next = this.dioramas.get(this.selected);
    if (!next) {
      next = buildDiorama(this.selected);
      this.dioramas.set(this.selected, next);
    }
    if (next !== this.shown) {
      for (const d of this.dioramas.values()) this.scene.remove(d.group);
      this.scene.add(next.group);
      this.shown = next;
      this.reveal = 0;
      this.skyUniforms.top.value.copy(next.sky.top);
      this.skyUniforms.bottom.value.copy(next.sky.bottom);
    }
    this.reveal = Math.min(1, this.reveal + dt * 2.2);
    const k = 1 - Math.pow(1 - this.reveal, 3);
    if (this.dragX === null) this.yaw += this.spin * dt;
    this.spin += (0.16 - this.spin) * Math.min(1, dt * 2);
    next.group.rotation.y = this.yaw - (1 - k) * 1.2;
    next.group.scale.setScalar(0.72 + k * 0.28);
    next.group.position.y = Math.sin(this.time * 0.9) * 0.18 - (1 - k) * 1.5;
    next.update(this.time);
  }

  render(renderer: THREE.WebGLRenderer): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const stage = (this.root.querySelector('.wd-stage') as HTMLElement).getBoundingClientRect();
    // Abstand so wählen, dass die Insel in den freien Bereich passt
    const share = Math.max(0.25, Math.min(1, stage.width / Math.max(1, stage.height) / 1.15));
    const dist = 27 / Math.min(1, share * (stage.height / h) * 1.25);
    this.camera.position.set(0, 1 + dist * 0.36, dist * 0.93);
    this.camera.lookAt(0, -0.6, 0);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, w / 2 - (stage.left + stage.width / 2), h / 2 - (stage.top + stage.height / 2), w, h);
    this.camera.updateProjectionMatrix();
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }
}
