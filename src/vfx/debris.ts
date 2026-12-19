import * as THREE from 'three';
import { heightAt } from '../world';

/**
 * Feste Trümmer mit Physik: kleine Brocken (instanziert) und abgetrennte
 * Körperteile besiegter Gegner, die wegfliegen, aufprallen und liegen bleiben.
 */
interface Chunk {
  alive: boolean;
  p: THREE.Vector3;
  v: THREE.Vector3;
  rot: THREE.Euler;
  av: THREE.Vector3;
  size: number;
  life: number;
  bounces: number;
}

interface Gib {
  obj: THREE.Object3D;
  v: THREE.Vector3;
  av: THREE.Vector3;
  life: number;
  maxLife: number;
  radius: number;
  baseScale: number;
  landed: boolean;
}

const MAX_CHUNKS = 420;
const MAX_GIBS = 110;

export class Debris {
  private mesh: THREE.InstancedMesh;
  private chunks: Chunk[] = [];
  private cursor = 0;
  private gibs: Gib[] = [];
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  onGibLand: ((p: THREE.Vector3, speed: number) => void) | null = null;

  constructor(private scene: THREE.Scene) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1, flatShading: true });
    this.mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), mat, MAX_CHUNKS);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color.setHex(0xffffff));
      this.chunks.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Euler(), av: new THREE.Vector3(), size: 0.1, life: 0, bounces: 0 });
    }
    scene.add(this.mesh);
  }

  chunk(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, color: number, life = 2.2): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_CHUNKS;
    const c = this.chunks[i];
    c.alive = true;
    c.p.set(x, y, z);
    c.v.set(vx, vy, vz);
    c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    c.av.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
    c.size = size;
    c.life = life * (0.7 + Math.random() * 0.6);
    c.bounces = 0;
    this.mesh.setColorAt(i, this.color.setHex(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  get gibRoom(): number {
    return MAX_GIBS - this.gibs.length;
  }

  /** `obj` muss bereits Welt-Transform tragen; Geometrie/Material bleiben geteilt. */
  gib(obj: THREE.Object3D, vx: number, vy: number, vz: number, radius: number, life = 2.4): void {
    if (this.gibs.length >= MAX_GIBS) {
      const old = this.gibs.shift()!;
      this.scene.remove(old.obj);
    }
    this.scene.add(obj);
    this.gibs.push({
      obj,
      v: new THREE.Vector3(vx, vy, vz),
      av: new THREE.Vector3((Math.random() - 0.5) * 13, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 13),
      life: life * (0.85 + Math.random() * 0.3),
      maxLife: life,
      radius,
      baseScale: obj.scale.x,
      landed: false,
    });
  }

  clear(): void {
    for (const g of this.gibs) this.scene.remove(g.obj);
    this.gibs.length = 0;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks[i].alive = false;
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const c = this.chunks[i];
      if (!c.alive) continue;
      dirty = true;
      c.life -= dt;
      if (c.life <= 0) {
        c.alive = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      if (c.bounces < 3) {
        c.v.y -= 22 * dt;
        c.p.addScaledVector(c.v, dt);
        c.rot.x += c.av.x * dt;
        c.rot.y += c.av.y * dt;
        c.rot.z += c.av.z * dt;
        const g = heightAt(c.p.x, c.p.z) + c.size * 0.5;
        if (c.p.y < g) {
          c.p.y = g;
          c.v.y = Math.abs(c.v.y) * 0.38;
          c.v.x *= 0.6;
          c.v.z *= 0.6;
          c.av.multiplyScalar(0.6);
          c.bounces++;
        }
      }
      this.dummy.position.copy(c.p);
      this.dummy.rotation.copy(c.rot);
      this.dummy.scale.setScalar(c.size * Math.min(1, c.life * 2.5));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;

    for (let i = this.gibs.length - 1; i >= 0; i--) {
      const g = this.gibs[i];
      g.life -= dt;
      if (g.life <= 0) {
        this.scene.remove(g.obj);
        this.gibs.splice(i, 1);
        continue;
      }
      const o = g.obj;
      const ground = heightAt(o.position.x, o.position.z) + g.radius;
      if (!g.landed) {
        g.v.y -= 21 * dt;
        o.position.addScaledVector(g.v, dt);
        this.e.set(g.av.x * dt, g.av.y * dt, g.av.z * dt);
        o.quaternion.premultiply(this.q.setFromEuler(this.e));
        if (o.position.y < ground) {
          o.position.y = ground;
          const impact = -g.v.y;
          if (impact > 3.5) this.onGibLand?.(o.position, impact);
          g.v.y = impact * 0.3;
          g.v.x *= 0.55;
          g.v.z *= 0.55;
          g.av.multiplyScalar(0.5);
          if (impact < 2) g.landed = true;
        }
      }
      // am Ende im Boden versinken
      if (g.life < 0.6) {
        o.position.y -= dt * 0.9;
        o.scale.setScalar(g.baseScale * Math.max(0.01, g.life / 0.6));
      }
    }
  }
}
