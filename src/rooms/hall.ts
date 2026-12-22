import * as THREE from 'three';
import { TAU } from '../math';
import { mulberry32 } from '../noise';
import { makeLook } from '../render/look';
import { archGeometry, banner, brazier, candles, motes, pierGeometry, polishedFloor, Room, stainedGlass, wall, type Candle, type Opening } from '../render/room';
import { detailed } from '../world';

const FLOOR = -0.5;
const BACK = -7.6;

/**
 * Heldenhalle: ein Kirchenschiff im Abendlicht. Die Sonne steht hinter den
 * Buntglasfenstern, ihre Strahlen fallen bis aufs Podest.
 */
export function buildHall(scene: THREE.Scene): { room: Room; setColor(c: THREE.Color): void } {
  const look = makeLook({
    exposure: 0.94,
    shaft: new THREE.Color(0xffd6a4),
    shaftPower: 6.5,
    haze: 0.014,
    shaftFall: 0.02,
    raysPower: 0,
    aoTint: new THREE.Color(0x0a0c1c),
    aoPower: 1,
    bloom: 1.15,
    lift: new THREE.Vector3(0.004, 0.005, 0.012),
    gain: new THREE.Vector3(1.03, 1, 0.98),
    saturation: 1.12,
    contrast: 1.06,
    wetBase: 0.2,
  });
  const room = new Room(scene, look, new THREE.Vector3(0, 1.4, 2.5));
  room.envPower = 0.9;
  scene.background = new THREE.Color(0x090a13);
  scene.fog = new THREE.Fog(0x0c0d1a, 14, 34);

  const windows: Opening[] = [-7.4, -3.7, 0, 3.7, 7.4].map((x) => ({ x, y: x ? 1 : 0.8, w: x ? 1.85 : 2.1, h: x ? 6.3 : 7.2, shape: 'pointed' as const }));
  wall(scene, { x0: -17, x1: 17, y0: FLOOR, y1: 11, z: BACK, color: 0x3a3a4c, trim: 0x65606e, openings: windows, seed: 21 });
  const accent = { value: new THREE.Color(0x8fd8ff) };
  for (const o of windows) stainedGlass(scene, o, BACK - 0.2, [0x1b3c9c, 0x9c1c34, 0xffffff], 1.35, accent);
  room.sun(0xffcf9a, 6, new THREE.Vector3(0.33, 0.44, -0.84));

  scene.add(new THREE.HemisphereLight(0x8f9cd8, 0x2a1c18, 0.3));
  const key = new THREE.DirectionalLight(0xffe4c8, 1.55);
  key.position.set(-3, 4.5, 6);
  scene.add(key);

  // ---- Pfeiler mit Spitzbögen
  const pale = detailed(new THREE.MeshStandardMaterial({ color: 0x565468, roughness: 0.8 }), 0.5, 1, 0.45);
  const pier = pierGeometry(6.4, 0.3);
  const arch = archGeometry(3.7 - 0.5, 0.42, 0.7);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  for (const x of [-9.25, -5.55, -1.85, 1.85, 5.55, 9.25]) add(pier, pale, x, FLOOR, -5.4);
  for (const x of [-7.4, -3.7, 0, 3.7, 7.4]) add(arch, pale, x, FLOOR + 6.4, -5.4);
  for (const s of [-1, 1]) {
    add(pier, pale, s * 5.55, FLOOR, -1.6);
    add(arch, pale, s * 5.55, FLOOR + 6.4, -3.5, Math.PI / 2);
  }

  // ---- Boden, Podest, Teppichstufen
  const floor = polishedFloor(scene, { y: FLOOR, radius: 26, color: 0x1c1d2a, color2: 0x3b3a4c, inlay: 0xd8a84a, rosette: 4.6, slab: 1.25, gloss: 0.9 });
  look.wet = floor.wet;
  const gold = new THREE.MeshStandardMaterial({ color: 0xe0ae50, roughness: 0.26, metalness: 0.95 });
  const step = (r: number, y0: number, h: number, color: number, rough: number) => {
    const pts = [
      [0, 0],
      [r, 0],
      [r, h * 0.55],
      [r - 0.03, h * 0.62],
      [r - 0.03, h * 0.86],
      [r - 0.07, h],
      [0, h],
    ].map(([a, b]) => new THREE.Vector2(a, b));
    add(new THREE.LatheGeometry(pts, 72), detailed(new THREE.MeshStandardMaterial({ color, roughness: rough }), 0.8, 1, 0.3), 0, y0, 0);
  };
  step(2.45, FLOOR, 0.2, 0x34333f, 0.55);
  step(2.02, FLOOR + 0.2, 0.15, 0x282834, 0.45);
  step(1.62, FLOOR + 0.35, 0.15, 0x3a3945, 0.35);
  for (const [r, y] of [
    [1.6, -0.012],
    [2.0, -0.162],
    [2.43, -0.312],
  ])
    add(new THREE.TorusGeometry(r, 0.02, 8, 96).rotateX(Math.PI / 2), gold, 0, y, 0);

  // ---- Banner, Feuer, Kerzen
  const cloth = { value: new THREE.Color(0x1f4c7a) };
  for (const s of [-1, 1]) {
    banner(room, s * 1.85, 5.2, -4.72, 0.78, 3, cloth);
    banner(room, s * 5.55, 5.2, -0.9, 1.15, 3.7, cloth);
    banner(room, s * 5.55, 5.2, -4.72, 0.95, 3.4, cloth);
  }
  const iron = new THREE.MeshStandardMaterial({ color: 0x3a3a44, roughness: 0.42, metalness: 0.85 });
  for (const s of [-1, 1]) brazier(room, s * 3.35, FLOOR, -2.5, 1, iron);
  const rnd = mulberry32(11);
  const lights: Candle[] = [];
  for (const a0 of [0.62, 2.52, -0.55, 3.7])
    for (let i = 0; i < 9; i++) {
      const a = a0 + (rnd() - 0.5) * 0.42;
      const r = 2.85 + rnd() * 0.75;
      lights.push({ x: Math.cos(a) * r, y: FLOOR, z: Math.sin(a) * r, h: 0.12 + rnd() * 0.42 });
    }
  // Leuchter an den Pfeilern
  const ringGeo = new THREE.TorusGeometry(0.42, 0.025, 8, 40).rotateX(Math.PI / 2);
  for (const x of [-1.85, 1.85, -5.55, 5.55]) {
    add(ringGeo, iron, x, 1.62, -5.4).castShadow = false;
    for (let i = 0; i < 8; i++) lights.push({ x: x + Math.cos((i / 8) * TAU) * 0.42, y: 1.62, z: -5.4 + Math.sin((i / 8) * TAU) * 0.42, h: 0.16 + (i % 3) * 0.03 });
    room.lamp(x, 2, -4.9, 0xffa050, 3.4, 0.8, 0.5);
  }
  candles(room, lights);
  for (const s of [-1, 1]) {
    room.lamp(s * 2.6, 0, 1.7, 0xffa050, 3.6, 0.9, 0.5);
    room.lamp(s * 2.6, 0, -1.4, 0xffa050, 3.2, 0.7, 0.5);
  }

  motes(room, 260, [15, 7, 10], [0, 3, -2], 0xffd9a0, 0.05, 0.035);
  room.focus.dist = 8.4;
  room.focus.range = 3.4;
  room.focus.amount = 0.75;

  const dark = new THREE.Color(0x0c1020);
  return {
    room,
    setColor(c) {
      accent.value.copy(c).lerp(new THREE.Color(1, 1, 1), 0.12);
      const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
      cloth.value.setHSL(hsl.h, Math.min(1, hsl.s * 0.8), 0.17).lerp(dark, 0.12);
    },
  };
}
