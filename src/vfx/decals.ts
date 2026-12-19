import * as THREE from 'three';
import { heightAt } from '../world';
import { GROUND_GLSL, groundUniform } from './ground';

/**
 * Bodenspuren: Risse, Brandflecken, Spritzer, Schnittmarken, Frost, Runen.
 * Sie bleiben eine Weile liegen – der Kampf hinterlässt sichtbare Spuren.
 */
export type DecalKind = 'crack' | 'scorch' | 'splat' | 'gash' | 'frost' | 'rune';

const SIZE = 256;

function canvas(draw: (ctx: CanvasRenderingContext2D, r: () => number) => void, seed: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d')!;
  let s = seed;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.strokeStyle = ctx.fillStyle = '#fff';
  ctx.lineCap = 'round';
  draw(ctx, r);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

function blob(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, alpha: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
  g.addColorStop(0, `rgba(255,255,255,${alpha})`);
  g.addColorStop(0.6, `rgba(255,255,255,${alpha * 0.6})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fill();
}

function makeTextures(): Record<DecalKind, THREE.Texture[]> {
  const crack = (seed: number) =>
    canvas((ctx, r) => {
      blob(ctx, 0, 0, 40, 0.8);
      const branch = (x: number, y: number, a: number, len: number, w: number) => {
        let px = x;
        let py = y;
        const n = 5;
        for (let i = 0; i < n; i++) {
          a += (r() - 0.5) * 0.9;
          const nx = px + Math.cos(a) * (len / n);
          const ny = py + Math.sin(a) * (len / n);
          ctx.lineWidth = w * (1 - i / n) + 0.8;
          ctx.strokeStyle = `rgba(255,255,255,${1 - (i / n) * 0.55})`;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(nx, ny);
          ctx.stroke();
          px = nx;
          py = ny;
          if (i === 2 && w > 3) branch(px, py, a + (r() < 0.5 ? 0.9 : -0.9), len * 0.45, w * 0.55);
        }
      };
      for (let i = 0; i < 9; i++) branch(0, 0, (i / 9) * Math.PI * 2 + r() * 0.5, 75 + r() * 45, 7);
    }, seed);
  const scorch = (seed: number) =>
    canvas((ctx, r) => {
      blob(ctx, 0, 0, 100, 0.85);
      for (let i = 0; i < 38; i++) {
        const a = r() * Math.PI * 2;
        const d = 35 + r() * 70;
        blob(ctx, Math.cos(a) * d, Math.sin(a) * d, 8 + r() * 22, 0.25 + r() * 0.4);
      }
    }, seed);
  const splat = (seed: number) =>
    canvas((ctx, r) => {
      const lobes = 14;
      ctx.beginPath();
      for (let i = 0; i <= lobes; i++) {
        const a = (i / lobes) * Math.PI * 2;
        const rad = 30 + r() * 34;
        const x = Math.cos(a) * rad;
        const y = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.quadraticCurveTo(Math.cos(a - 0.22) * (rad + r() * 30), Math.sin(a - 0.22) * (rad + r() * 30), x, y);
      }
      ctx.fill();
      for (let i = 0; i < 30; i++) {
        const a = r() * Math.PI * 2;
        const d = 45 + r() * 75;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 1.5 + r() * r() * 11, 0, Math.PI * 2);
        ctx.fill();
      }
    }, seed);
  const gash = (seed: number) =>
    canvas((ctx, r) => {
      for (let k = 0; k < 3; k++) {
        const off = (k - 1) * 17 + (r() - 0.5) * 5;
        const len = k === 1 ? 118 : 78;
        ctx.beginPath();
        ctx.moveTo(-len, off + 10);
        ctx.quadraticCurveTo(0, off - 22, len, off + 10);
        ctx.quadraticCurveTo(0, off - 8, -len, off + 10);
        ctx.fill();
      }
    }, seed);
  const frost = (seed: number) =>
    canvas((ctx, r) => {
      blob(ctx, 0, 0, 115, 0.5);
      for (let i = 0; i < 26; i++) {
        const a = r() * Math.PI * 2;
        const len = 40 + r() * 80;
        ctx.lineWidth = 1.5 + r() * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        for (const f of [0.45, 0.7]) {
          for (const side of [-0.8, 0.8]) {
            const bx = Math.cos(a) * len * f;
            const by = Math.sin(a) * len * f;
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(a + side) * len * 0.22, by + Math.sin(a + side) * len * 0.22);
          }
        }
        ctx.stroke();
      }
    }, seed);
  const rune = (seed: number) =>
    canvas((ctx, r) => {
      for (const [rad, w] of [[118, 5], [104, 2], [66, 3]] as const) {
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.lineWidth = 3;
      for (let i = 0; i < 12; i++) {
        ctx.save();
        ctx.rotate((i / 12) * Math.PI * 2);
        ctx.beginPath();
        let x = -6 + r() * 4;
        ctx.moveTo(x, -99);
        for (let j = 0; j < 4; j++) {
          x = -7 + r() * 14;
          ctx.lineTo(x, -97 + r() * 24);
        }
        ctx.stroke();
        ctx.restore();
      }
      ctx.beginPath();
      for (let i = 0; i <= 3; i++) {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        ctx.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
      }
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i <= 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
        ctx.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
      }
      ctx.stroke();
    }, seed);
  return {
    crack: [crack(5), crack(91), crack(233)],
    scorch: [scorch(7), scorch(77)],
    splat: [splat(3), splat(41), splat(999)],
    gash: [gash(13), gash(57)],
    frost: [frost(21)],
    rune: [rune(8)],
  };
}

interface Decal {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  t: number;
  life: number;
  opacity: number;
  size: number;
  fadeIn: number;
  spin: number;
  grow: boolean;
}

export interface DecalOpts {
  color: number;
  life?: number;
  opacity?: number;
  yaw?: number;
  /** additiv leuchtend statt deckend */
  glow?: boolean;
  boost?: number;
  fadeIn?: number;
  spin?: number;
  grow?: boolean;
}

const MAX_DECALS = 90;

export class Decals {
  private tex = makeTextures();
  private list: Decal[] = [];
  private geo = new THREE.PlaneGeometry(1, 1, 26, 26).rotateX(-Math.PI / 2);
  private ground = groundUniform();
  private cursor = 0;
  private up = new THREE.Vector3(0, 1, 0);
  private q = new THREE.Quaternion();

  constructor(private scene: THREE.Scene) {}

  add(kind: DecalKind, x: number, z: number, size: number, o: DecalOpts): void {
    let d = this.list.find((v) => !v.active);
    if (!d) {
      if (this.list.length < MAX_DECALS) {
        const mat = new THREE.MeshBasicMaterial({
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -6,
          polygonOffsetUnits: -6,
        });
        const lift = { value: 0.04 };
        mat.userData.lift = lift;
        // jede Ecke auf die Geländeoberfläche setzen
        mat.onBeforeCompile = (sh) => {
          sh.uniforms.uGround = this.ground;
          sh.uniforms.uLift = lift;
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', `#include <common>\nuniform float uLift;\n${GROUND_GLSL}`)
            .replace(
              '#include <project_vertex>',
              `vec4 gw = modelMatrix * vec4(transformed, 1.0);
              gw.y = groundY(gw.xz) + uLift;
              vec4 mvPosition = viewMatrix * gw;
              gl_Position = projectionMatrix * mvPosition;`,
            );
        };
        const mesh = new THREE.Mesh(this.geo, mat);
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        d = { mesh, mat, active: false, t: 0, life: 1, opacity: 1, size: 1, fadeIn: 0, spin: 0, grow: false };
        this.list.push(d);
      } else {
        d = this.list[this.cursor];
        this.cursor = (this.cursor + 1) % MAX_DECALS;
      }
    }
    const variants = this.tex[kind];
    const map = variants[Math.floor(Math.random() * variants.length)];
    if (d.mat.map !== map) {
      d.mat.map = map;
      d.mat.needsUpdate = true;
    }
    d.mat.color.setHex(o.color).multiplyScalar(o.boost ?? 1);
    d.mat.blending = o.glow ? THREE.AdditiveBlending : THREE.NormalBlending;
    d.active = true;
    d.t = 0;
    d.life = o.life ?? 8;
    d.opacity = o.opacity ?? 0.8;
    d.size = size;
    d.fadeIn = o.fadeIn ?? 0.03;
    d.spin = o.spin ?? 0;
    d.grow = o.grow ?? false;
    d.mat.userData.lift.value = 0.05 + Math.random() * 0.03;
    this.q.setFromAxisAngle(this.up, o.yaw ?? Math.random() * Math.PI * 2);
    d.mesh.quaternion.copy(this.q);
    d.mesh.position.set(x, heightAt(x, z), z);
    d.mesh.scale.set(size, 1, size);
    d.mesh.visible = true;
    d.mat.opacity = 0;
  }

  clear(): void {
    for (const d of this.list) {
      d.active = false;
      d.mesh.visible = false;
    }
  }

  update(dt: number): void {
    for (const d of this.list) {
      if (!d.active) continue;
      d.t += dt;
      if (d.t >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      const inK = d.fadeIn > 0 ? Math.min(1, d.t / d.fadeIn) : 1;
      const rest = d.life - d.t;
      const outK = Math.min(1, rest / Math.min(2.5, d.life * 0.6));
      d.mat.opacity = d.opacity * inK * outK;
      if (d.spin !== 0) d.mesh.rotateY(d.spin * dt);
      if (d.grow) {
        const k = 0.55 + 0.45 * (1 - Math.pow(1 - inK, 3));
        d.mesh.scale.set(d.size * k, 1, d.size * k);
      }
    }
  }
}
