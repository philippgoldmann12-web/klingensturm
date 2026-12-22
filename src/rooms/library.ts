import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU } from '../math';
import { mulberry32 } from '../noise';
import { makeLook } from '../render/look';
import { bookshelves, candles, motes, pierGeometry, polishedFloor, Room, stainedGlass, wall, type Candle, type Opening, type Shelf } from '../render/room';
import { detailed } from '../world';

const FLOOR = -2.44;
const BACK = -8.4;

/** Aufgeschlagenes Buch: Einband und zwei gewölbte Seitenstapel. */
function openBook(): THREE.BufferGeometry {
  const color = (g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const out = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(hex);
    const n = out.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
    out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return out;
  };
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const cover = new THREE.BoxGeometry(0.44, 0.02, 0.6).translate(s * 0.225, 0, 0);
    const page = new THREE.BoxGeometry(0.41, 0.05, 0.55, 10, 1, 1).translate(s * 0.21, 0.035, 0);
    const p = page.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const k = Math.abs(p.getX(i)) / 0.42;
      if (p.getY(i) > 0.03) p.setY(i, p.getY(i) + Math.sin(Math.min(1, k * 1.15) * Math.PI) * 0.055 - k * 0.012);
    }
    page.computeVertexNormals();
    for (const g of [cover, page]) g.rotateZ(s * 0.24);
    parts.push(color(cover, 0x5a2420), color(page, 0xe8d8b0));
  }
  return mergeGeometries(parts)!;
}

/**
 * Reliktkammer: runde Bibliothek unter einer Fensterrose. Bücher und Kerzen
 * schweben um das Podest, das Licht der Rose fällt genau darauf.
 */
export function buildLibrary(scene: THREE.Scene): { room: Room; setColor(c: THREE.Color): void } {
  const look = makeLook({
    exposure: 0.95,
    shaft: new THREE.Color(0xffd8a8),
    shaftPower: 3.6,
    shaftFall: 0.02,
    haze: 0.011,
    raysPower: 0,
    aoTint: new THREE.Color(0x0a0814),
    aoPower: 1,
    bloom: 1.15,
    lift: new THREE.Vector3(0.005, 0.004, 0.01),
    gain: new THREE.Vector3(1.03, 1, 0.98),
    saturation: 1.12,
    contrast: 1.06,
    wetBase: 0.2,
  });
  const room = new Room(scene, look, new THREE.Vector3(0, 0.8, 2));
  room.envPower = 1;
  scene.background = new THREE.Color(0x080710);
  scene.fog = new THREE.Fog(0x0c0a16, 13, 34);

  const rose: Opening = { x: 0, y: 2.55, w: 4.3, h: 4.3, shape: 'circle' };
  wall(scene, { x0: -16, x1: 16, y0: FLOOR, y1: 9, z: BACK, color: 0x353142, trim: 0x625a6a, openings: [rose], seed: 14 });
  const accent = { value: new THREE.Color(0xffcf5a) };
  stainedGlass(scene, rose, BACK - 0.2, [0x20408c, 0x7a1f4c, 0xffffff], 1.7, accent);
  const sun = room.sun(0xffd4a0, 3.6, new THREE.Vector3(0.1, 0.47, -0.87));
  scene.add(new THREE.HemisphereLight(0x8c94d8, 0x2c1a14, 0.38));
  const key = new THREE.DirectionalLight(0xffe8cc, 1.2);
  key.position.set(-3, 5, 7);
  scene.add(key);

  // ---- Regale im Halbkreis
  const shelves: Shelf[] = [];
  for (const s of [-1, 1])
    for (const deg of [35, 56, 77]) {
      const a = (deg / 180) * Math.PI * s;
      shelves.push({ x: Math.sin(a) * 7.6, y: FLOOR, z: -Math.cos(a) * 7.6 + 0.4, ry: -a, w: 2.55, rows: 11 });
    }
  bookshelves(scene, shelves, 0x4a2e1e, 77);

  const pale = detailed(new THREE.MeshStandardMaterial({ color: 0x4e4a5a, roughness: 0.8 }), 0.5, 1, 0.45);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  const pier = pierGeometry(9, 0.24);
  for (const s of [-1, 1])
    for (const deg of [24, 45.5, 66.5]) {
      const a = (deg / 180) * Math.PI * s;
      add(pier, pale, Math.sin(a) * 7.3, FLOOR, -Math.cos(a) * 7.3 + 0.4).rotation.y = -a;
    }

  // ---- Boden und Podest
  const floor = polishedFloor(scene, { y: FLOOR, radius: 24, color: 0x191722, color2: 0x393346, inlay: 0xd8a84a, rosette: 4.4, slab: 1.2, gloss: 0.85 });
  look.wet = floor.wet;
  const gold = new THREE.MeshStandardMaterial({ color: 0xe0ae50, roughness: 0.26, metalness: 0.95 });
  const marble = detailed(new THREE.MeshStandardMaterial({ color: 0x3e3a4a, roughness: 0.38 }), 0.8, 1, 0.25);
  const lathe = (pts: [number, number][], mat: THREE.Material) => add(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 64), mat, 0, FLOOR, 0);
  lathe([[0, 0], [2.1, 0], [2.1, 0.16], [2.04, 0.2], [2.04, 0.24], [0, 0.24]], marble);
  lathe([[0, 0.24], [1.62, 0.24], [1.62, 0.38], [1.56, 0.44], [0, 0.44]], marble);
  lathe([[0, 0.44], [1.1, 0.44], [1.06, 0.56], [0.8, 0.72], [0.66, 0.95], [0.64, 1.15], [0.74, 1.34], [1.02, 1.46], [1.2, 1.54], [1.24, 1.62], [1.24, 1.74], [1.19, 1.8], [0, 1.8]], marble);
  for (const [r, y] of [
    [2.07, 0.21],
    [1.6, 0.41],
    [0.66, 1.05],
    [1.24, 1.68],
  ])
    add(new THREE.TorusGeometry(r, 0.024, 8, 90).rotateX(Math.PI / 2), gold, 0, FLOOR + y, 0);
  // Goldkrallen rund um die Säule
  const claw = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(1.08, 0.5, 0), new THREE.Vector3(0.78, 0.8, 0), new THREE.Vector3(0.7, 1.1, 0), new THREE.Vector3(0.88, 1.4, 0), new THREE.Vector3(1.22, 1.58, 0)]), 16, 0.035, 8);
  for (let i = 0; i < 8; i++) add(claw, gold, 0, FLOOR, 0).rotation.y = (i / 8) * TAU;

  // ---- schwebende Bücher
  const bookGeo = openBook();
  const bookMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide });
  const books = [
    [-2.7, 1.9, -1.8, 1.05],
    [2.75, 2.7, -2.3, 1],
    [-2.3, -0.1, -1.2, 0.8],
    [2.5, 0.5, -1.5, 0.9],
    [-3.6, 3.4, -3.4, 1],
    [1.7, 3.8, -3.8, 0.9],
  ].map(([x, y, z, s], i) => {
    const m = add(bookGeo, bookMat, x, y, z);
    m.scale.setScalar(s);
    return { m, x, y, i };
  });
  room.tick((t) => {
    for (const b of books) {
      b.m.position.y = b.y + Math.sin(t * 0.7 + b.i * 1.9) * 0.14;
      b.m.position.x = b.x + Math.sin(t * 0.31 + b.i * 2.7) * 0.12;
      b.m.rotation.set(0.75 + Math.sin(t * 0.5 + b.i) * 0.1, (b.x < 0 ? 0.5 : -0.5) + Math.sin(t * 0.27 + b.i * 1.3) * 0.25, Math.sin(t * 0.43 + b.i * 2) * 0.1);
    }
  });

  // ---- Kerzen: schwebend und um das Podest
  const rnd = mulberry32(5);
  const list: Candle[] = [];
  for (let i = 0; i < 30; i++) {
    const a = rnd() * TAU;
    const r = 3 + rnd() * 3.2;
    const z = -1.8 + Math.sin(a) * r * 0.75;
    if (z > 2.4) continue;
    list.push({ x: Math.cos(a) * r, y: 0.6 + rnd() * 4, z, h: 0.2 + rnd() * 0.2, float: 0.12 });
  }
  for (const a0 of [0.55, 2.6, -0.5, 3.65])
    for (let i = 0; i < 8; i++) {
      const a = a0 + (rnd() - 0.5) * 0.45;
      const r = 2.45 + rnd() * 0.7;
      list.push({ x: Math.cos(a) * r, y: FLOOR, z: Math.sin(a) * r, h: 0.12 + rnd() * 0.4 });
    }
  candles(room, list);
  for (const s of [-1, 1]) {
    room.lamp(s * 2.3, FLOOR + 0.6, 1.4, 0xffa050, 3.6, 0.9, 0.5);
    room.lamp(s * 2.3, FLOOR + 0.6, -1.3, 0xffa050, 3.6, 0.7, 0.5);
    room.lamp(s * 4.6, 1.8, -3.4, 0xffa050, 5, 1.1, 0.3);
    room.lamp(s * 5.4, -0.6, -2.6, 0xffa050, 4, 0.8, 0.3);
  }
  const relic = room.lamp(0, 1.1, 0.6, 0xffcf5a, 4, 0.35, 0);

  motes(room, 260, [14, 8, 11], [0, 1.4, -2], 0xffdca8, 0.05, 0.036);
  room.focus.dist = 9.5;
  room.focus.range = 2.8;
  room.focus.amount = 0.8;
  const white = new THREE.Color(1, 0.86, 0.66);
  return {
    room,
    setColor(c) {
      accent.value.copy(c).lerp(new THREE.Color(1, 1, 1), 0.1);
      sun.color.copy(c).lerp(white, 0.72);
      relic.color = c.getHex();
    },
  };
}
