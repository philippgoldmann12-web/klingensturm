import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU } from '../math';
import { mulberry32 } from '../noise';
import { makeGlowTexture } from '../textures';
import { jitterGeometry } from '../world';
import type { WorldId } from './defs';
import { colossusGeometry, iceClusterGeometry, snowPineGeometry } from './frost';
import { glowing, paint } from './kit';
import { CAP_COLORS, capGeometry, stemGeometry } from './moor';

/** Schwebende Inseln für die Weltenwahl – eine kleine Bühne je Welt. */
export interface Diorama {
  group: THREE.Group;
  sky: { top: THREE.Color; bottom: THREE.Color };
  update(t: number): void;
}

const RADIUS = 6;

interface Look {
  ground: number;
  rim: number;
  rock: number;
  top: number;
  bottom: number;
  hemi: [number, number, number];
  sun: [number, number];
  motes: { color: number; color2: number; speed: number; size: number; count: number };
}

const LOOKS: Record<WorldId, Look> = {
  zwielicht: { ground: 0x2f5a44, rim: 0x3e7a52, rock: 0x3a3550, top: 0x0c1430, bottom: 0x46507c, hemi: [0x9ab4ff, 0x2a2430, 1.3], sun: [0xffb884, 2.6], motes: { color: 0xffe2a0, color2: 0x9ad0ff, speed: 0.25, size: 0.16, count: 70 } },
  glut: { ground: 0x241e20, rim: 0x3a2826, rock: 0x1c1618, top: 0x120608, bottom: 0x5a1e10, hemi: [0xff9a6a, 0x2a0c08, 1.2], sun: [0xffb070, 2.2], motes: { color: 0xff8a20, color2: 0xffd060, speed: 0.9, size: 0.13, count: 150 } },
  frost: { ground: 0xb4c8ea, rim: 0x8fa8d4, rock: 0x3a4668, top: 0x040c22, bottom: 0x3a6898, hemi: [0xa0c8ff, 0x34405e, 1.3], sun: [0xdce8ff, 2.3], motes: { color: 0xffffff, color2: 0xbcd8ff, speed: -0.6, size: 0.12, count: 220 } },
  moor: { ground: 0x16332c, rim: 0x1f5a46, rock: 0x1c2234, top: 0x04040f, bottom: 0x164048, hemi: [0x70d8c0, 0x2c1c46, 1.5], sun: [0xb0f0d8, 1.8], motes: { color: 0x40ffc0, color2: 0xc070ff, speed: 0.3, size: 0.17, count: 130 } },
};

export function buildDiorama(id: WorldId): Diorama {
  const look = LOOKS[id];
  const group = new THREE.Group();
  const rng = mulberry32(id.length * 977 + 5);
  const animate: ((t: number) => void)[] = [];
  const glowTex = makeGlowTexture();

  const std = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...extra });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, s = 1, ry = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    m.rotation.y = ry;
    group.add(m);
    return m;
  };
  const halo = (color: number, x: number, y: number, z: number, size: number, opacity = 0.5) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity }));
    s.position.set(x, y, z);
    s.scale.setScalar(size);
    group.add(s);
    return s;
  };

  // ---------------- Insel: Deckel und zerklüfteter Fels darunter
  const disc = new THREE.CylinderGeometry(RADIUS, RADIUS * 0.93, 0.6, 40, 1).translate(0, -0.3, 0);
  add(jitterGeometry(disc, 0.22, 4, 0.8), std(look.ground));
  const rim = new THREE.TorusGeometry(RADIUS - 0.12, 0.22, 6, 48).rotateX(Math.PI / 2).translate(0, -0.14, 0);
  add(jitterGeometry(rim, 0.24, 9, 1.4), std(look.rim));
  const under = new THREE.CylinderGeometry(RADIUS * 0.92, 0.5, 6.4, 14, 6).translate(0, -3.7, 0);
  add(jitterGeometry(under, 1.15, 17, 0.55), std(look.rock));
  for (let i = 0; i < 7; i++) {
    const a = rng() * TAU;
    const r = 2 + rng() * 5;
    const rock = add(new THREE.IcosahedronGeometry(0.25 + rng() * 0.55, 0), std(look.rock), Math.cos(a) * r, -2.5 - rng() * 4, Math.sin(a) * r);
    const y0 = rock.position.y;
    animate.push((t) => {
      rock.position.y = y0 + Math.sin(t * 0.8 + i) * 0.25;
      rock.rotation.y = t * 0.3 + i;
    });
  }
  const ring = (count: number, r0: number, r1: number, fn: (x: number, z: number, i: number) => void) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + rng() * 0.5;
      const r = r0 + rng() * (r1 - r0);
      fn(Math.cos(a) * r, Math.sin(a) * r, i);
    }
  };

  if (id === 'zwielicht') {
    const stone = std(0x8a86a0);
    add(new THREE.CylinderGeometry(2.3, 2.45, 0.2, 24), std(0x605c74), 0, 0.06, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const h = i % 3 === 0 ? 0.8 : 1.9;
      add(jitterGeometry(new THREE.BoxGeometry(0.45, h, 0.45, 2, 4, 2), 0.14, i, 2), stone, Math.cos(a) * 2.2, h / 2, Math.sin(a) * 2.2, 1, -a);
    }
    add(new THREE.ConeGeometry(0.09, 2.2, 4).rotateX(Math.PI), std(0xd8e4ff, { metalness: 0.7, roughness: 0.3, emissive: 0x223050 }), 0, 1.2, 0);
    add(new THREE.BoxGeometry(0.9, 0.12, 0.14), std(0xe8c37a, { metalness: 0.6 }), 0, 2.25, 0);
    halo(0x9ab8ff, 0, 1.6, 0, 3.2, 0.35);
    const pine = mergeGeometries([
      paint(new THREE.CylinderGeometry(0.1, 0.18, 0.8, 6).translate(0, 0.4, 0).toNonIndexed(), (c) => c.setHex(0x3a2a24)),
      paint(new THREE.ConeGeometry(0.85, 1.5, 8).translate(0, 1.4, 0).toNonIndexed(), (c) => c.setHex(0x1f5a48)),
      paint(new THREE.ConeGeometry(0.6, 1.3, 8).translate(0, 2.2, 0).toNonIndexed(), (c) => c.setHex(0x2a6e52)),
    ])!;
    const pineMat = std(0xffffff, { vertexColors: true });
    ring(13, 3.6, 5.3, (x, z) => add(pine, pineMat, x, 0, z, 0.7 + rng() * 0.6, rng() * TAU));
  } else if (id === 'glut') {
    const lava = glowing({ color: 0xff6a14, roughness: 0.5 }, 1.7);
    // Vulkan mit Schlot
    const cone = new THREE.CylinderGeometry(0.7, 2.7, 3.6, 16, 5, true).translate(0, 1.8, 0);
    add(jitterGeometry(cone, 0.42, 3, 1.3), std(0x2a2022, { side: THREE.DoubleSide }), -1.4, 0, -1.6);
    add(new THREE.CircleGeometry(0.72, 16).rotateX(-Math.PI / 2), lava, -1.4, 3.35, -1.6);
    const mouth = halo(0xff5a10, -1.4, 3.8, -1.6, 3.6, 0.75);
    animate.push((t) => mouth.scale.setScalar(3.6 + Math.sin(t * 3) * 0.35));
    // Lavastrom und Teich
    const flow = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([new THREE.Vector3(-0.9, 3.3, -1.1), new THREE.Vector3(-0.2, 1.5, -0.1), new THREE.Vector3(0.7, 0.05, 0.9), new THREE.Vector3(1.8, 0.03, 2), new THREE.Vector3(2.4, 0.03, 3.6), new THREE.Vector3(2.9, -0.2, 5.6)]),
      40,
      0.22,
      6,
    );
    add(flow, lava);
    add(new THREE.CircleGeometry(1.25, 20).rotateX(-Math.PI / 2), lava, 2.2, 0.05, 2.4);
    add(new THREE.CircleGeometry(0.8, 16).rotateX(-Math.PI / 2), lava, -3.4, 0.05, 2.6);
    const column = new THREE.CylinderGeometry(0.34, 0.38, 1, 6).translate(0, 0.5, 0);
    const basalt = std(0x34292a);
    for (const [cx, cz] of [
      [3.8, -1.8],
      [-4.1, 0.6],
      [0.6, -4.4],
    ]) {
      for (let i = 0; i < 6; i++) {
        const m = add(column, basalt, cx + Math.cos(i * 1.05) * 0.6, 0, cz + Math.sin(i * 1.05) * 0.6);
        m.scale.y = 0.6 + rng() * 2;
      }
    }
    const rib = new THREE.TorusGeometry(1.2, 0.12, 6, 20, Math.PI);
    const bone = std(0xcab89a);
    for (let i = 0; i < 4; i++) add(rib, bone, -0.4 + i * 0.55, 0, 3.6 - i * 0.2, 1 - i * 0.12, Math.PI / 2 - 0.2);
    halo(0xff5a10, 2.2, 0.5, 2.4, 3, 0.35);
  } else if (id === 'frost') {
    const ice = std(0x9fd8ff, { roughness: 0.15, metalness: 0.25, emissive: 0x123a5a, flatShading: true });
    add(new THREE.CircleGeometry(2.3, 28).rotateX(-Math.PI / 2), std(0x2e6aa0, { roughness: 0.08, metalness: 0.4, flatShading: false }), 1.6, 0.04, 2);
    add(colossusGeometry(), std(0x8090b8, { roughness: 0.6 }), -1.2, -0.15, -1.7, 0.24, 0.45);
    const pine = snowPineGeometry();
    const pineMat = std(0xffffff, { vertexColors: true });
    ring(14, 3.9, 5.4, (x, z) => {
      if (x > 0 && z > 0.8) return;
      add(pine, pineMat, x, 0, z, 0.3 + rng() * 0.22, rng() * TAU);
    });
    const cluster = iceClusterGeometry(3);
    for (const [x, z, s] of [
      [3.9, 1, 0.8],
      [-3.6, 2.4, 0.65],
      [2.2, -3.6, 1.1],
      [-0.4, 4.6, 0.45],
    ]) add(cluster, ice, x, 0, z, s, rng() * TAU);
    // Lagerfeuer
    const fire = halo(0xff9a3c, -1.9, 0.45, 2.7, 1.7, 0.9);
    add(new THREE.ConeGeometry(0.22, 0.55, 6), glowing({ color: 0xffa040 }, 2), -1.9, 0.3, 2.7);
    animate.push((t) => fire.scale.setScalar(1.7 + Math.sin(t * 13) * 0.14 + Math.sin(t * 7) * 0.1));
  } else {
    add(new THREE.CircleGeometry(1.9, 28).rotateX(-Math.PI / 2), std(0x0a3a3c, { roughness: 0.05, metalness: 0.5, emissive: 0x06302a, flatShading: false }), 1.8, 0.04, 2.2);
    const stem = stemGeometry();
    const cap = capGeometry();
    const stemMat = std(0xa8c8c0, { flatShading: false, emissive: 0x0c241e });
    const caps = CAP_COLORS.map((color) => glowing({ vertexColors: true, color, roughness: 0.55, side: THREE.DoubleSide }, 0.85));
    const shroom = (x: number, z: number, h: number, r: number, c: number) => {
      const s = add(stem, stemMat, x, -0.05, z);
      s.scale.set(0.5 + h * 0.22, h, 0.5 + h * 0.22);
      const m = add(cap, caps[c], x, h - 0.1, z, 1, rng() * TAU);
      m.scale.set(r, r * 0.95, r);
      halo(CAP_COLORS[c], x, h - 0.2, z, r * 2.6, 0.18);
    };
    shroom(-1.4, -1.6, 4.3, 2.6, 0);
    shroom(2.6, -2.2, 2.6, 1.4, 1);
    shroom(-3.8, 0.9, 2, 1.1, 2);
    shroom(-2.4, 3.1, 0.9, 0.75, 1);
    shroom(4.2, 0.1, 1.3, 0.7, 3);
    const tiny = paint(new THREE.SphereGeometry(1, 8, 5, 0, TAU, 0, Math.PI / 2), (c) => c.setScalar(0.9));
    ring(36, 2.6, 5.4, (x, z, i) => {
      const s = 0.16 + rng() * 0.22;
      add(tiny, caps[i % 5], x, 0.14, z, s);
    });
  }

  // ---------------- Schwebeteilchen
  const m = look.motes;
  const pos = new Float32Array(m.count * 3);
  const col = new Float32Array(m.count * 3);
  const seed: number[][] = [];
  const a = new THREE.Color(m.color);
  const b = new THREE.Color(m.color2);
  const c = new THREE.Color();
  for (let i = 0; i < m.count; i++) {
    seed.push([rng() * TAU, Math.sqrt(rng()) * RADIUS * 1.15, rng() * 9, 0.5 + rng()]);
    c.copy(a).lerp(b, rng()).toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ map: glowTex, size: m.size * 1.7, vertexColors: true, transparent: true, depthWrite: false, blending: id === 'frost' ? THREE.NormalBlending : THREE.AdditiveBlending }));
  points.frustumCulled = false;
  group.add(points);
  animate.push((t) => {
    for (let i = 0; i < m.count; i++) {
      const [ang, r, h, v] = seed[i];
      const y = (((h + t * m.speed * v) % 9) + 9) % 9;
      pos[i * 3] = Math.cos(ang + t * 0.08 * v) * r + Math.sin(t * v + h) * 0.25;
      pos[i * 3 + 1] = y - 0.6;
      pos[i * 3 + 2] = Math.sin(ang + t * 0.08 * v) * r;
    }
    geo.attributes.position.needsUpdate = true;
  });

  const hemi = new THREE.HemisphereLight(look.hemi[0], look.hemi[1], look.hemi[2]);
  const sun = new THREE.DirectionalLight(look.sun[0], look.sun[1]);
  sun.position.set(6, 9, 7);
  const rimLight = new THREE.DirectionalLight(look.motes.color2, 0.9);
  rimLight.position.set(-7, 3, -6);
  group.add(hemi, sun, rimLight);

  return {
    group,
    sky: { top: new THREE.Color(look.top), bottom: new THREE.Color(look.bottom) },
    update: (t) => {
      for (const f of animate) f(t);
    },
  };
}
