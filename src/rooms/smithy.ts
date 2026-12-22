import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TAU } from '../math';
import { makeCharMaterial } from '../models';
import { mulberry32 } from '../noise';
import { makeLook } from '../render/look';
import { chainGeometry, motes, polishedFloor, Room, stainedGlass, wall, type Opening } from '../render/room';
import { makeFlame } from '../scenery';
import { detailed } from '../world';
import { weaponById } from '../weapons';

const FLOOR = -2.85;
const BACK = -5;

/**
 * Schmiede: Gewölbe mit offener Esse, Mondlicht durch schmale Fenster,
 * Werkzeug an der Wand, Ketten und Laternen unter schweren Balken.
 */
export function buildSmithyRoom(scene: THREE.Scene): Room {
  const look = makeLook({
    exposure: 1,
    shaft: new THREE.Color(0x8fb4ff),
    shaftPower: 13,
    shaftFall: 0.02,
    haze: 0.02,
    raysPower: 0,
    aoTint: new THREE.Color(0x0a0608),
    aoPower: 1,
    bloom: 1.2,
    lift: new THREE.Vector3(0.006, 0.003, 0.006),
    gain: new THREE.Vector3(1.04, 1, 0.96),
    saturation: 1.12,
    contrast: 1.07,
    wetBase: 0.1,
  });
  const room = new Room(scene, look, new THREE.Vector3(0, 0.6, 2.2));
  room.envPower = 1.1;
  scene.background = new THREE.Color(0x07060a);
  scene.fog = new THREE.Fog(0x0a070a, 13, 32);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0, rz = 0): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(0, ry, rz);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  const iron = detailed(new THREE.MeshStandardMaterial({ color: 0x565b68, metalness: 0.9, roughness: 0.4 }), 1.4, 1, 0.25);
  const black = new THREE.MeshStandardMaterial({ color: 0x24252c, metalness: 0.75, roughness: 0.5 });
  const wood = detailed(new THREE.MeshStandardMaterial({ color: 0x5a3b24, roughness: 0.82 }), 0.8, 0.28, 0.7);
  const beam = detailed(new THREE.MeshStandardMaterial({ color: 0x3a281c, roughness: 0.88 }), 0.6, 0.6, 0.8);

  // ---- Mauer mit Esse und zwei Mondfenstern
  const mouth: Opening = { x: 0, y: -2.1, w: 4, h: 3.7, shape: 'round' };
  const slits: Opening[] = [-3.95, 3.95].map((x) => ({ x, y: 1.35, w: 1.15, h: 2.9, shape: 'pointed' as const }));
  wall(scene, { x0: -15, x1: 15, y0: FLOOR, y1: 7.5, z: BACK, bw: 0.95, bh: 0.44, color: 0x3c3438, trim: 0x5c4c48, openings: [mouth, ...slits], seed: 3 });
  for (const o of slits) stainedGlass(scene, o, BACK - 0.2, [0x28406c, 0x3a5a90, 0x5f86c4], 0.8);
  room.sun(0x9dbcff, 6.5, new THREE.Vector3(-0.5, 0.52, -0.7));
  // Feuerraum: tiefe Nische aus Schamott
  wall(scene, { x0: -2.6, x1: 2.6, y0: -2.4, y1: 2.4, z: BACK - 2, bw: 0.6, bh: 0.27, color: 0x4a2a20, seed: 8 });
  const soot = detailed(new THREE.MeshStandardMaterial({ color: 0x2c1c18, roughness: 0.95 }), 0.9);
  add(new THREE.BoxGeometry(0.4, 5, 2), soot, -2.3, -0.2, BACK - 1);
  add(new THREE.BoxGeometry(0.4, 5, 2), soot, 2.3, -0.2, BACK - 1);
  add(new RoundedBoxGeometry(5, 0.42, 1.9, 2, 0.06), detailed(new THREE.MeshStandardMaterial({ color: 0x4f443f, roughness: 0.85 }), 0.5), 0, -2.18, BACK + 0.35);
  add(new RoundedBoxGeometry(4.6, 0.55, 1.5, 2, 0.06), detailed(new THREE.MeshStandardMaterial({ color: 0x352c2c, roughness: 0.9 }), 0.5), 0, -2.6, BACK + 0.4);

  // Glutbett: Kohlen mit heißem Kern
  const rnd = mulberry32(31);
  const COALS = 150;
  const heat = { value: 1 };
  const coalMat = new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 1, flatShading: true });
  coalMat.customProgramCacheKey = () => 'coal';
  coalMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = room.time;
    sh.uniforms.uHeat = heat;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoal;\nvarying float vCoalR;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoal = position;\nvCoalR = fract(instanceMatrix[3].x * 5.3 + instanceMatrix[3].z * 3.1);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoal;\nvarying float vCoalR;\nuniform float uTime, uHeat;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 q = vCoal * 9.0 + vCoalR * 30.0;
          float crack = abs(sin(q.x + sin(q.y * 1.7)) * sin(q.z + sin(q.x * 1.3)));
          float breath = 0.6 + 0.4 * sin(uTime * (1.2 + vCoalR * 1.6) + vCoalR * 20.0);
          float hot = (1.0 - smoothstep(0.0, 0.55, crack)) * breath + smoothstep(0.2, -0.8, vCoal.y) * 0.8;
          totalEmissiveRadiance += mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.62, 0.2), hot) * hot * 3.2 * uHeat;
        }`,
      );
  };
  const coals = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.17, 1), coalMat, COALS);
  const d = new THREE.Object3D();
  for (let i = 0; i < COALS; i++) {
    const x = (rnd() - 0.5) * 3.7;
    const z = BACK + 0.75 - rnd() * 1.9;
    d.position.set(x, -1.96 + rnd() * 0.16 + Math.max(0, 1 - Math.abs(x) / 1.9) * 0.3 * (1 - Math.abs(z - BACK + 0.3)), z);
    d.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    d.scale.set(0.6 + rnd() * 0.9, 0.5 + rnd() * 0.6, 0.6 + rnd() * 0.9);
    d.updateMatrix();
    coals.setMatrixAt(i, d.matrix);
  }
  coals.frustumCulled = false;
  scene.add(coals);
  for (const [x, z, w, h] of [
    [0, -0.35, 2.6, 2.7],
    [-0.95, -0.1, 1.7, 1.9],
    [0.9, -0.15, 1.8, 2.05],
    [-0.4, 0.2, 1.3, 1.3],
    [0.45, 0.25, 1.2, 1.15],
  ]) {
    const f = makeFlame(w, h, x * 5 + z, room.time, 0.62);
    f.position.set(x, -1.95, BACK + z);
    scene.add(f);
  }
  room.lamp(0, -1, BACK + 0.9, 0xff8a40, 8, 1.7, 1);
  room.lamp(0, -1.2, BACK - 0.6, 0xff7a30, 3.6, 0.9, 1);
  // Rauchfang aus Blech
  const hood = new THREE.CylinderGeometry(1.1, 2.75, 1.9, 4, 1, true).rotateY(Math.PI / 4);
  add(hood, detailed(new THREE.MeshStandardMaterial({ color: 0x4a4650, metalness: 0.8, roughness: 0.5, side: THREE.DoubleSide }), 0.9, 1, 0.3), 0, 2.95, BACK + 0.5).scale.z = 0.5;

  // ---- Amboss
  const s = new THREE.Shape();
  s.moveTo(-1.12, 0);
  s.lineTo(1.24, 0);
  s.lineTo(1.24, -0.2);
  s.lineTo(1.02, -0.3);
  s.quadraticCurveTo(0.5, -0.46, 0.44, -0.72);
  s.quadraticCurveTo(0.46, -0.96, 0.98, -1.04);
  s.lineTo(1.0, -1.22);
  s.lineTo(-1.0, -1.22);
  s.lineTo(-0.98, -1.04);
  s.quadraticCurveTo(-0.46, -0.96, -0.44, -0.72);
  s.quadraticCurveTo(-0.5, -0.46, -0.95, -0.36);
  s.lineTo(-1.12, -0.26);
  add(new THREE.ExtrudeGeometry(s, { depth: 0.72, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, -0.36), iron, 0, -0.56, 0);
  const horn = new THREE.ConeGeometry(0.3, 1.15, 28, 6).rotateZ(Math.PI / 2);
  const hp = horn.attributes.position as THREE.BufferAttribute;
  // Horn: oben flach, nach vorn leicht hochgezogen
  for (let i = 0; i < hp.count; i++) {
    const k = (0.575 - hp.getX(i)) / 1.15;
    hp.setY(i, Math.min(hp.getY(i), 0.16) * 0.85 + k * k * 0.12);
  }
  horn.computeVertexNormals();
  add(horn, iron, -1.66, -0.7, 0);
  add(new THREE.CylinderGeometry(1.12, 1.26, 1.08, 28, 1), wood, 0, FLOOR + 0.54, 0);
  for (const y of [0.24, 0.84]) add(new THREE.CylinderGeometry(1.262 - y * 0.13, 1.275 - y * 0.13, 0.1, 40, 1, true), black, 0, FLOOR + y, 0);

  // ---- Boden
  const floor = polishedFloor(scene, { y: FLOOR, radius: 24, color: 0x1c181c, color2: 0x3a3032, inlay: 0x6a5040, rosette: 0, slab: 1.15, gloss: 0.5 });
  look.wet = floor.wet;

  // ---- Balken, Ketten, Laternen
  for (const z of [-3.4, 0.2]) add(new RoundedBoxGeometry(30, 0.55, 0.55, 2, 0.07), beam, 0, 4.55, z);
  for (const x of [-6.4, -2.1, 2.1, 6.4]) add(new RoundedBoxGeometry(0.42, 0.42, 9, 2, 0.06), beam, x, 5.0, -1);
  const link = chainGeometry(16);
  const swing: { m: THREE.Object3D; p: number; a: number }[] = [];
  const hang = (x: number, y: number, z: number, p: number, a = 0.035): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const c = new THREE.Mesh(link, black);
    c.castShadow = true;
    g.add(c);
    scene.add(g);
    swing.push({ m: g, p, a });
    return g;
  };
  const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa040).multiplyScalar(2.6) });
  for (const [x, z] of [
    [-2.75, -2.6],
    [2.9, -2.6],
  ]) {
    const g = hang(x, 4.3, z, x);
    const lamp = new THREE.Group();
    lamp.position.y = -2.85;
    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, px = 0, pz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, y, pz);
      lamp.add(m);
    };
    part(new THREE.CylinderGeometry(0.13, 0.13, 0.32, 12), glass, 0);
    part(new THREE.ConeGeometry(0.27, 0.2, 6), black, 0.29);
    part(new THREE.CylinderGeometry(0.22, 0.25, 0.07, 6), black, -0.22);
    for (let i = 0; i < 6; i++) part(new THREE.CylinderGeometry(0.012, 0.012, 0.42, 5), black, 0, Math.cos((i / 6) * TAU) * 0.2, Math.sin((i / 6) * TAU) * 0.2);
    g.add(lamp);
    room.lamp(x, 1.5, z, 0xffa04a, 5, 1, 0.4);
  }
  for (const [x, z] of [
    [-1.35, -3.4],
    [1.5, -3.4],
  ]) {
    const g = hang(x, 4.3, z, x * 3, 0.05);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 20, Math.PI * 1.4).rotateZ(Math.PI * 0.9), black);
    hook.position.y = -2.85;
    g.add(hook);
  }
  room.tick((t) => {
    for (const w of swing) w.m.rotation.z = Math.sin(t * 0.9 + w.p) * w.a;
    heat.value = 0.85 + Math.sin(t * 1.3) * 0.12 + Math.sin(t * 7.1) * 0.04;
  });

  // ---- Waffen an der Wand
  const rack = (x: number): void => {
    add(new RoundedBoxGeometry(2.7, 0.14, 0.12, 2, 0.03), wood, x, 0.92, BACK + 0.62);
    add(new RoundedBoxGeometry(2.7, 0.14, 0.12, 2, 0.03), wood, x, -0.95, BACK + 0.62);
  };
  rack(-3.95);
  rack(3.95);
  const show: [string, number, number][] = [
    ['sword', -4.7, 0.05],
    ['throwaxe', -3.9, -0.05],
    ['katana', -3.15, 0.08],
    ['hammer', 3.2, -0.06],
    ['spear', 4.0, 0],
    ['scythe', 4.75, 0.06],
  ];
  for (const [id, x, tilt] of show) {
    const def = weaponById(id);
    const model = def.build(makeCharMaterial(def.color, 0.5, THREE.DoubleSide, 0.3)).root;
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const k = Math.min(2.5 / Math.max(size.y, 0.01), 1.1 / Math.max(size.x, 0.01));
    const g = new THREE.Group();
    model.position.copy(box.getCenter(new THREE.Vector3())).multiplyScalar(-1);
    g.add(model);
    g.scale.setScalar(k);
    g.rotation.z = tilt;
    g.position.set(x, 0, BACK + 0.78);
    g.traverse((o) => (o.castShadow = true));
    scene.add(g);
  }

  // ---- Fass, Barren, Kohlenhaufen
  const barrel = new THREE.LatheGeometry(
    [
      [0, 0],
      [0.52, 0],
      [0.62, 0.35],
      [0.66, 0.62],
      [0.62, 0.9],
      [0.53, 1.25],
      [0.47, 1.25],
      [0.47, 1.12],
      [0, 1.12],
    ].map(([a, b]) => new THREE.Vector2(a, b)),
    30,
  );
  add(barrel, wood, -2.85, FLOOR, -2.3);
  for (const y of [0.2, 0.62, 1.05]) add(new THREE.TorusGeometry(y === 0.62 ? 0.665 : 0.6, 0.028, 6, 36).rotateX(Math.PI / 2), black, -2.85, FLOOR + y, -2.3);
  const water = new THREE.MeshStandardMaterial({ color: 0x0a1a24, roughness: 0.04, metalness: 0.4 });
  add(new THREE.CircleGeometry(0.47, 28).rotateX(-Math.PI / 2), water, -2.85, FLOOR + 1.16, -2.3);
  add(new RoundedBoxGeometry(1.5, 0.8, 0.9, 2, 0.05), wood, 3.05, FLOOR + 0.4, -2.2, -0.35);
  const ingot = new THREE.CylinderGeometry(0.1, 0.15, 0.62, 4).rotateY(Math.PI / 4).rotateZ(Math.PI / 2);
  const steel = new THREE.MeshStandardMaterial({ color: 0xaab4c4, metalness: 0.95, roughness: 0.25 });
  const hot = new THREE.MeshStandardMaterial({ color: 0x301008, emissive: 0xff5a18, emissiveIntensity: 2.6, roughness: 0.6 });
  for (let i = 0; i < 6; i++) add(ingot, i === 5 ? hot : steel, 2.75 + (i % 3) * 0.28 + (i > 2 ? 0.12 : 0), FLOOR + 0.9 + (i > 2 ? 0.2 : 0), -2.15 + (i % 2) * 0.1, Math.PI / 2 - 0.35);
  room.lamp(3.1, FLOOR + 1.3, -2, 0xff6a20, 2.6, 1, 0.3);
  const lump = detailed(new THREE.MeshStandardMaterial({ color: 0x18161a, roughness: 0.55, flatShading: true }), 0.9);
  const heap = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.2, 0), lump, 60);
  for (let i = 0; i < 60; i++) {
    const a = rnd() * TAU;
    const r = Math.sqrt(rnd()) * 0.95;
    d.position.set(-4.7 + Math.cos(a) * r, FLOOR + Math.max(0.05, 0.75 - r * 0.8) * (0.4 + rnd() * 0.7), -2.6 + Math.sin(a) * r);
    d.rotation.set(rnd() * 3, rnd() * 3, 0);
    d.scale.setScalar(0.6 + rnd() * 0.8);
    d.updateMatrix();
    heap.setMatrixAt(i, d.matrix);
  }
  heap.castShadow = heap.receiveShadow = true;
  scene.add(heap);

  // ---- Grundlicht
  scene.add(new THREE.HemisphereLight(0x8a9ad8, 0x3a1c10, 0.42));
  const key = new THREE.DirectionalLight(0xffe2c8, 1.35);
  key.position.set(-3, 5, 7);
  scene.add(key);

  motes(room, 180, [12, 7.5, 7], [0, 1, -1], 0xffb878, 0.1, 0.04);
  room.focus.dist = 10.4;
  room.focus.range = 3.6;
  room.focus.amount = 0.6;
  return room;
}
