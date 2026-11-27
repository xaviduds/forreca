import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { riggedPlayer } from './rigged-player';

export const TABLE = { width: 2.28, depth: 1.12, surface: .755 };
export const SEATED_EYE = 1.205;

const materials = new Map<number, THREE.MeshStandardMaterial>();
const cube = new THREE.BoxGeometry(1, 1, 1);
const sphere = new THREE.SphereGeometry(1, 24, 16);
const rounded = new Map<string, RoundedBoxGeometry>();
const headShape = new THREE.SphereGeometry(1, 32, 24);
const headVertices = headShape.attributes.position;
for (let index = 0; index < headVertices.count; index++) {
  const x = headVertices.getX(index);
  const y = headVertices.getY(index);
  const z = headVertices.getZ(index);
  const jaw = THREE.MathUtils.clamp((-y - .14) * 1.5, 0, 1);
  headVertices.setXYZ(index, x * .080 * (1 + Math.min(0, y) * .25), y * .105, z * (.087 + jaw * .012) + jaw * .013);
}
headShape.computeVertexNormals();

type Point = [number, number, number];

function solid(color: number): THREE.MeshStandardMaterial {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .88 }));
  return materials.get(color)!;
}

function add(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, location: Point) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...location);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent: THREE.Object3D, color: number, size: Point, location: Point) {
  const mesh = add(parent, cube, solid(color), location);
  mesh.scale.set(...size);
  return mesh;
}

function cushion(parent: THREE.Object3D, material: THREE.Material, size: Point, location: Point, corner = .034) {
  const key = [...size, corner].join(',');
  if (!rounded.has(key)) rounded.set(key, new RoundedBoxGeometry(...size, 3, corner));
  return add(parent, rounded.get(key)!, material, location);
}

function oval(parent: THREE.Object3D, color: number, size: Point, location: Point) {
  const mesh = add(parent, sphere, solid(color), location);
  mesh.scale.set(...size);
  return mesh;
}

function limb(parent: THREE.Object3D, color: number, from: Point, to: Point, width: number, depth = width) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const midpoint = a.clone().lerp(b, .5);
  const mesh = oval(parent, color, [width, a.distanceTo(b) * .60, depth], [midpoint.x, midpoint.y, midpoint.z]);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  return mesh;
}

function placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
  const direction = to.clone().sub(from);
  mesh.scale.y = direction.length() * .61;
  mesh.position.copy(from).lerp(to, .5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
}

function playerHand(parent: THREE.Group, color: number, side: number): THREE.Group {
  const hand = new THREE.Group();
  parent.add(hand);
  oval(hand, color, [.031, .018, .039], [0, 0, .019]);
  const fingers: { mesh: THREE.Mesh; y: number; z: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const fingerX = (i - 1.5) * .014;
    const length = [.024, .031, .029, .020][i];
    const finger = oval(hand, color, [.0085, .010, length], [fingerX, -.002, .040 + length * .36]);
    finger.rotation.x = -.14;
    fingers.push({ mesh: finger, y: finger.position.y, z: finger.position.z });
  }
  oval(hand, color, [.011, .014, .027], [-side * .028, .004, .026]).rotation.y = -side * .42;
  hand.userData.fingers = fingers;
  return hand;
}

function curlFingers(hand: THREE.Group, amount: number): void {
  const fingers = hand.userData.fingers as { mesh: THREE.Mesh; y: number; z: number }[];
  for (const { mesh, y, z } of fingers) {
    mesh.rotation.x = -.14 - amount * 1.28;
    mesh.position.y = y - amount * .011;
    mesh.position.z = z - amount * .020;
  }
}

function grainTexture(planks: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  let seed = 8561;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const strips = planks ? 8 : 1;
  const span = 512 / strips;
  for (let row = 0; row < strips; row++) {
    const y = row * span;
    const grey = Math.round(183 + random() * 32);
    ctx.fillStyle = `rgb(${grey},${grey},${grey})`;
    ctx.fillRect(0, y, 512, span);
    for (let i = 0; i < span * 1.3; i++) {
      const start = y + random() * span;
      const strength = random();
      ctx.strokeStyle = strength > .72 ? '#ffffff38' : '#17141125';
      ctx.lineWidth = .5 + random() * 1.8;
      ctx.beginPath();
      ctx.moveTo(-64, start);
      ctx.bezierCurveTo(120, start - 6 * strength, 306, start + 5 * strength, 580, start - 3 * strength);
      ctx.stroke();
    }
    if (planks) {
      ctx.fillStyle = '#362c24';
      ctx.fillRect(0, y, 512, 2);
      ctx.fillRect(((row * 173) % 390) + 58, y, 2, span);
      ctx.fillStyle = '#e3d0b693';
      ctx.fillRect(0, y + 2, 512, 1);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

export function woodFinish(color: number, flooring = false): THREE.MeshStandardMaterial {
  const texture = grainTexture(flooring);
  if (flooring) texture.repeat.set(3, 4);
  return new THREE.MeshStandardMaterial({ color, map: texture, roughness: flooring ? .75 : .48 });
}

function fabricFinish(color: number): THREE.MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#bbb5aa';
  ctx.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 64; i += 2) {
    ctx.fillStyle = '#00000024';
    ctx.fillRect(i, 0, 1, 64);
    ctx.fillStyle = '#ffffff28';
    ctx.fillRect(0, i, 64, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(6, 6);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ color, map, roughness: 1 });
}

function recliner(x: number, angle: number, color: number): THREE.Group {
  const chair = new THREE.Group();
  chair.position.set(x, 0, -2.08);
  chair.rotation.y = angle;
  const fabric = fabricFinish(color);
  cushion(chair, solid(0x3a271f), [.79, .13, .79], [0, .09, -.016]);
  cushion(chair, fabric, [.83, .30, .78], [0, .27, -.02], .065);
  cushion(chair, fabric, [.63, .15, .64], [0, .43, .02], .07);
  const back = cushion(chair, fabric, [.72, .64, .19], [0, .72, -.32], .084);
  back.rotation.x = -.22;
  cushion(chair, fabric, [.68, .17, .18], [0, 1.0, -.39], .077).rotation.x = -.22;
  for (const side of [-1, 1]) {
    cushion(chair, fabric, [.13, .19, .74], [side * .35, .50, -.006], .05);
    box(chair, 0x32221a, [.07, .085, .09], [side * .31, .052, .27]);
  }
  cushion(chair, fabric, [.61, .22, .085], [0, .30, .37]).rotation.x = .10;
  return chair;
}

function screenTexture(unlocked = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  const tint = ctx.createRadialGradient(260, 156, 15, 256, 156, 280);
  tint.addColorStop(0, unlocked ? '#762f38' : '#25433f');
  tint.addColorStop(1, '#101919');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 512, 320);
  ctx.fillStyle = '#0003';
  for (let y = 0; y < 320; y += 4) ctx.fillRect(0, y, 512, 1);
  ctx.strokeStyle = '#a3baac55';
  ctx.strokeRect(24, 20, 464, 280);
  ctx.fillStyle = '#d0dfca';
  ctx.font = '28px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(unlocked ? 'JOANA DESBLOQUEADA' : 'SEM SINAL', 256, 168);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function setRoomTv(screen: THREE.Mesh, unlocked: boolean): void {
  const material = screen.material as THREE.MeshBasicMaterial;
  material.map?.dispose();
  material.map = screenTexture(unlocked);
}

export function buildRoom(scene: THREE.Scene): THREE.Mesh {
  const floor = add(scene, new THREE.PlaneGeometry(5.7, 6.25), woodFinish(0x92684b, true), [0, 0, -.2]);
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;
  floor.receiveShadow = true;

  const backWall = box(scene, 0x7b8070, [5.70, 2.63, .11], [0, 1.315, -3.20]);
  backWall.castShadow = false;
  backWall.receiveShadow = true;
  for (const side of [-1, 1]) {
    const wall = box(scene, 0x8a8c7b, [.11, 2.63, 6.25], [side * 2.83, 1.315, -.13]);
    wall.castShadow = false;
    wall.receiveShadow = true;
    box(scene, 0x6a513e, [.027, .094, 6.25], [side * 2.76, .047, -.13]).castShadow = false;
  }
  box(scene, 0x8a8c7b, [5.7, 2.63, .11], [0, 1.315, 2.97]).castShadow = false;
  box(scene, 0xa5a092, [5.7, .10, 6.25], [0, 2.67, -.13]).castShadow = false;
  box(scene, 0x6a513e, [5.58, .094, .03], [0, .047, -3.13]).castShadow = false;

  const rug = add(scene, new THREE.PlaneGeometry(3.45, 2.54), fabricFinish(0x785a48), [0, .006, -.04]);
  rug.rotation.x = -Math.PI / 2;
  rug.castShadow = false;
  rug.receiveShadow = true;
  scene.add(recliner(-1.06, .39, 0x815640), recliner(1.06, -.39, 0x755145));

  const walnut = woodFinish(0x815b44);
  const television = new THREE.Group();
  television.position.x = .30;
  scene.add(television);
  const cabinet = cushion(television, walnut, [1.04, .54, .41], [0, .313, -2.72], .018);
  cabinet.receiveShadow = true;
  cushion(television, walnut, [1.09, .03, .45], [0, .594, -2.72], .011);
  for (const x of [-.43, .43]) {
    cushion(television, walnut, [.042, .067, .042], [x, .045, -2.57], .009);
    cushion(television, solid(0xa68255), [.075, .012, .02], [x * .47, .33, -2.495], .005);
  }

  cushion(television, solid(0x272a27), [.60, .44, .39], [0, .83, -2.73], .066);
  cushion(television, solid(0x332f29), [.61, .435, .10], [0, .828, -2.553], .038);
  cushion(television, solid(0x111b1a), [.535, .353, .048], [-.009, .842, -2.491], .027);
  const screen = new THREE.Mesh(new RoundedBoxGeometry(.503, .317, .006, 4, .002),
    new THREE.MeshBasicMaterial({ map: screenTexture(), toneMapped: false }));
  screen.position.set(-.012, .843, -2.464);
  television.add(screen);
  oval(television, 0xb7533d, [.010, .010, .007], [.268, .662, -2.497]);
  box(television, 0x8c8573, [.006, .205, .006], [-.043, 1.126, -2.65]).rotation.z = .38;
  box(television, 0x8c8573, [.006, .185, .006], [.041, 1.12, -2.65]).rotation.z = -.34;

  for (const x of [-1.72, 1.72]) {
    cushion(scene, walnut, [.40, .029, .41], [x, .466, -2.15], .013);
    for (const dx of [-.161, .161]) {
      for (const dz of [-.163, .163]) box(scene, 0x694b38, [.027, .45, .027], [x + dx, .226, -2.15 + dz]);
    }
  }
  for (let i = 0; i < 3; i++) {
    const book = box(scene, [0x86463d, 0x516a61, 0x9a774b][i], [.226, .018, .15], [-1.72, .494 + i * .019, -2.15]);
    book.rotation.y = i * .14 - .14;
  }
  oval(scene, 0xa7785d, [.094, .090, .094], [1.72, .545, -2.16]);
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.4;
    const leaf = oval(scene, i % 2 ? 0x60754a : 0x406241, [.047, .120, .013],
      [1.72 + Math.cos(angle) * .063, .686 + (i % 3) * .026, -2.16 + Math.sin(angle) * .070]);
    leaf.rotation.set(.25, angle, Math.cos(angle) * .69);
  }

  const windowX = -1.70;
  cushion(scene, walnut, [1.30, 1.00, .05], [windowX, 1.78, -3.119], .009);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.22, .93),
    new THREE.MeshBasicMaterial({ color: 0x536e85, toneMapped: false }));
  glass.position.set(windowX, 1.78, -3.088);
  scene.add(glass);
  for (let i = 0; i < 6; i++) {
    const building = box(scene, 0x384a56, [.15 + i * .006, .15 + (i % 3) * .055, .018],
      [windowX - .53 + i * .20, 1.39 + (i % 3) * .027, -3.073]);
    building.castShadow = false;
  }
  box(scene, 0x715c46, [.025, .93, .022], [windowX, 1.78, -3.056]);
  box(scene, 0x715c46, [1.22, .025, .022], [windowX, 1.78, -3.056]);
  for (const side of [-1, 1]) {
    for (let pleat = 0; pleat < 3; pleat++) {
      oval(scene, 0x968270, [.054, .56, .039], [windowX + side * (.49 + pleat * .074), 1.77, -3.023]);
    }
  }
  cushion(scene, walnut, [1.51, .027, .15], [windowX, 1.26, -3.044], .008);
  for (const x of [-.37, .38, 1.58]) {
    cushion(scene, walnut, [.34, .412, .027], [x, 1.68 + x * .04, -3.113], .009);
    box(scene, 0xb5a68c, [.298, .368, .008], [x, 1.68 + x * .04, -3.094]);
    oval(scene, x > 1 ? 0x7b9271 : 0x8a6955, [.073, .104, .005], [x + .023, 1.68 + x * .04, -3.088]);
  }

  const lampX = 2.19;
  oval(scene, 0x504337, [.16, .025, .16], [lampX, .027, -2.44]);
  box(scene, 0x625445, [.024, 1.43, .024], [lampX, .731, -2.44]);
  const shade = add(scene, new THREE.CylinderGeometry(.115, .205, .245, 36),
    new THREE.MeshStandardMaterial({ color: 0xd4b68b, emissive: 0x8a5125, emissiveIntensity: .55, roughness: .9 }),
    [lampX, 1.46, -2.44]);
  shade.castShadow = false;
  const warm = new THREE.PointLight(0xffc486, 8.5, 3.7, 2);
  warm.position.set(lampX, 1.36, -2.44);
  scene.add(warm);
  return screen;
}

const skin = [0xe9b594, 0xc98b61, 0x98664b, 0x704937, 0xd79f78, 0xad7758];
const cloth = [0xa75345, 0x3a5267, 0x735f4d, 0x8c505a, 0x47604a, 0x8c8265, 0x595875, 0x416266];
const hair = [0x292521, 0x544035, 0x3f2c23, 0x8d7451, 0x665751, 0x724b38];

function appearance(seed: number, id: string) {
  let state = seed ^ 0x5a3826b1;
  for (const char of id) state = Math.imul(state ^ char.codePointAt(0)!, 16777619);
  return (choices: number): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % choices;
  };
}

function palette(seed: number, id: string, joana = false) {
  const pick = appearance(seed, id);
  return {
    complexion: skin[pick(skin.length)],
    outfit: joana ? 0x9c2936 : cloth[pick(cloth.length)],
    hairstyle: pick(5), sweater: pick(2) === 1, cap: pick(3) === 0,
    hairColor: hair[pick(hair.length)], capColor: joana ? 0x9c2936 : cloth[pick(cloth.length)],
    figureScale: .96 + pick(9) * .01,
  };
}

export interface PlayerReaction {
  hit: boolean;
  /** Normalized one-shot gesture timeline; static accessibility poses use 0.5. */
  progress: number;
  amount: number;
  moving: boolean;
}

export interface PlayerActor {
  figure: THREE.Group;
  handFan: THREE.Group;
  ready?: Promise<void>;
  dispose?(): void;
  pose(time: number, thinking: boolean, packets?: readonly [THREE.Vector3, THREE.Vector3], played?: THREE.Vector3, reaction?: PlayerReaction): void;
}

export function buildPlayer(id: string, seed: number, position: THREE.Vector3, joana: boolean, own = false, canonicalIndex = 0): PlayerActor {
  const { complexion, outfit, hairstyle, sweater, cap, hairColor, capColor, figureScale } = palette(seed, id, joana);
  const figure = new THREE.Group();
  figure.position.set(position.x, 0, position.z);
  figure.rotation.y = Math.atan2(-position.x, -position.z);
  const chair = solid(0x514133);
  cushion(figure, chair, [.445, .047, .43], [0, .432, .011], .015);
  cushion(figure, chair, [.436, .39, .041], [0, .69, -.191], .018).rotation.x = -.10;
  for (const x of [-.181, .181]) {
    for (const z of [-.16, .18]) box(figure, 0x544638, [.031, .422, .035], [x, .21, z]);
  }
  const body = new THREE.Group();
  body.scale.setScalar(figureScale);
  figure.add(body);

  const trousers = 0x3a4144;
  for (const side of [-1, 1]) {
    limb(body, trousers, [side * .105, .502, .005], [side * .105, .473, .339], .101, .085);
    limb(body, trousers, [side * .105, .479, .315], [side * .107, .133, .374], .057);
    oval(body, 0x3f3933, [.065, .046, .120], [side * .110, .063, .419]);
  }
  oval(body, outfit, [.144, .163, .103], [0, .633, -.016]);
  oval(body, outfit, [.201, .204, .115], [0, .810, .001]);
  oval(body, complexion, [.058, .073, .055], [0, 1.007, .026]);
  const arms = new THREE.Group();
  body.add(arms);
  const handFan = new THREE.Group();
  body.add(handFan);
  const armRigs = [-1, 1].map(side => {
    const shoulder = new THREE.Vector3(side * .181, .893, .024);
    const sleeve = limb(arms, outfit, [0, 0, 0], [0, 1, 0], .055, .057);
    const upper = sweater ? null : limb(arms, complexion, [0, 0, 0], [0, 1, 0], .043);
    const forearm = limb(arms, sweater ? outfit : complexion, [0, 0, 0], [0, 1, 0], .037, .041);
    const hand = playerHand(arms, complexion, side);
    return { side, shoulder, sleeve, upper, forearm, hand };
  });
  if (sweater) {
    cushion(body, solid(outfit), [.123, .065, .057], [0, .973, -.061], .022);
    box(body, 0x776e5e, [.008, .213, .009], [0, .845, .114]);
  } else {
    oval(body, 0x463c35, [.061, .022, .009], [0, .976, .094]);
    box(body, 0xcfbe9d, [.052, .010, .01], [.105, .882, .105]);
  }

  const head = new THREE.Group();
  head.position.set(0, 1.134, .039);
  body.add(head);
  add(head, headShape, solid(complexion), [0, 0, 0]);
  for (const side of [-1, 1]) {
    oval(head, complexion, [.015, .027, .019], [side * .077, -.013, .002]);
    oval(head, 0xebe0cc, [.020, .009, .009], [side * .031, .011, .080]);
    oval(head, 0x4e4036, [.009, .009, .004], [side * .029, .011, .088]);
    const brow = oval(head, hairColor, [.019, .004, .005], [side * .032, .028, .083]);
    brow.rotation.z = side * -.11;
  }
  oval(head, complexion, [.016, .027, .019], [0, -.007, .085]).rotation.x = .24;
  oval(head, complexion, [.019, .014, .025], [0, -.024, .095]);
  const mouth = oval(head, 0x804b40, [.023, .003, .005], [0, -.050, .089]);
  if (hairstyle !== 4 || cap) {
    oval(head, hairColor, [.079, .052, .089], [0, .072, -.014]);
    if (hairstyle === 1 || hairstyle === 3) oval(head, hairColor, [.082, .091, .046], [0, .007, -.059]);
    if (hairstyle === 2) {
      for (let i = -2; i <= 2; i++) {
        oval(head, hairColor, [.026, .036, .028], [i * .026, .079 - .003 * Math.abs(i), .025]);
      }
    }
  }
  if (cap) {
    oval(head, capColor, [.083, .045, .094], [0, .077, -.008]);
    oval(head, capColor, [.072, .006, .064], [0, .060, .073]).rotation.x = .11;
  }
  if (own) {
    // The camera occupies this seat. Only its arms can enter the view.
    for (const child of [...figure.children]) if (child !== body) figure.remove(child);
    for (const child of [...body.children]) if (child !== arms) body.remove(child);
  }
  const offset = appearance(seed, id)(300) / 39;
  const actor: PlayerActor = {
    figure, handFan,
    pose(time, thinking, packets, played, reaction) {
      const beat = time * .001 + offset;
      const response = reaction?.amount ?? 0;
      const hit = Boolean(reaction?.hit);
      const reactionBeat = (reaction?.progress ?? 0) * Math.PI * 4;
      handFan.position.set(-.041 + .006 * Math.sin(beat), .924 + .006 * Math.sin(beat * 1.3), .253);
      handFan.rotation.set(-.05, .15 + .06 * Math.sin(beat * .8), -.07 + .02 * Math.sin(beat));
      const holding = !packets && handFan.children.some(card => card.visible);
      if (own) figure.visible = Boolean(packets) || (hit && response > .001);
      body.rotation.x = hit ? -.055 * response : 0;
      body.rotation.z = Math.sin(beat * 1.42) * .009;
      head.rotation.x = packets ? .29 : .08 + (holding ? .08 : 0) + (thinking ? .13 : 0) + Math.sin(beat * 1.25) * .09;
      head.rotation.y = Math.sin(beat * .91) * .12;
      head.rotation.z = Math.sin(beat * .77) * .026;
      if (response) {
        head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, hit ? -.035 : .30, response);
        const shake = !hit && reaction?.moving ? Math.sin(reactionBeat) * .22 : 0;
        head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, shake, response);
        head.rotation.z *= 1 - response;
      }
      mouth.scale.set(.023 + (hit ? response * .004 : 0), .003 + response * (hit ? .002 : 0), .005);
      for (const [i, rig] of armRigs.entries()) {
        const { side, shoulder, sleeve, upper, forearm, hand } = rig;
        const wrist = new THREE.Vector3(
          side * (.162 + Math.sin(beat * 1.3 + i) * .010),
          .775 + Math.sin(beat * 1.7 + i) * .005,
          .402 + Math.sin(beat * 1.15 + i) * .017,
        );
        if (holding) {
          const span = Math.min(.056, .017 + (handFan.children.length - 1) * .006);
          wrist.set(side * span, -.041, -.033).applyQuaternion(handFan.quaternion).add(handFan.position);
        }
        if (packets) wrist.copy(body.worldToLocal(packets[i].clone())).add(new THREE.Vector3(0, -.012, -.035));
        else if (played && side === 1) wrist.lerp(body.worldToLocal(played.clone()), .66);
        if (hit && response && !packets) {
          const pump = reaction?.moving ? Math.sin(reactionBeat) * .030 : 0;
          const target = new THREE.Vector3(side * (own ? .20 : .226), (own ? 1.04 : 1.225) + pump, own ? .42 : .195);
          wrist.lerp(target, response);
        }
        const elbow = new THREE.Vector3(shoulder.x + side * .052, .751, .185).lerp(wrist, packets ? .34 : .12);
        if (hit && response && !packets) {
          const target = new THREE.Vector3(side * .30, .98, .155);
          elbow.lerp(target, response);
        }
        const cuff = shoulder.clone().lerp(elbow, .49);
        placeLimb(sleeve, shoulder, upper ? cuff : elbow);
        if (upper) placeLimb(upper, cuff, elbow);
        placeLimb(forearm, elbow, wrist);
        hand.position.copy(wrist);
        hand.rotation.set(packets ? -.17 : Math.sin(beat * 1.75 + i) * .07, packets ? side * -.35 : side * -.20, side * .06);
        if (holding && !(played && side === 1)) hand.rotation.set(-.66, side * -.22, side * -.12);
        curlFingers(hand, holding ? .55 : !packets && hit ? response : 0);
        if (hit && response && !packets) {
          hand.rotation.x = THREE.MathUtils.lerp(hand.rotation.x, -.75, response);
          hand.rotation.y = THREE.MathUtils.lerp(hand.rotation.y, side * -.25, response);
          hand.rotation.z = THREE.MathUtils.lerp(hand.rotation.z, side * -.23, response);
        }
      }
    },
  };
  actor.pose(0, false);
  return own ? actor : riggedPlayer(actor, id, seed, canonicalIndex, joana);
}

export function buildCardGrip(id: string, seed: number): THREE.Group {
  const { complexion, outfit } = palette(seed, id);
  const nailColor = new THREE.Color(complexion).lerp(new THREE.Color(0xffedda), .35).getHex();
  const hands = new THREE.Group();
  for (const side of [-1, 1]) {
    const group = new THREE.Group();
    group.position.x = side * .046;
    group.rotation.z = side * .16;
    const sleeve = oval(group, outfit, [.026, .076, .026], [0, -.055, .028]);
    sleeve.castShadow = false;
    oval(group, complexion, [.021, .034, .019], [0, -.005, .022]).castShadow = false;
    oval(group, complexion, [.028, .032, .016], [0, .025, .019]).castShadow = false;
    for (let i = 0; i < 4; i++) {
      const finger = oval(group, complexion, [.0075, .020 - i * .0013, .009], [(i - 1.5) * .012, .046 - Math.abs(i - 1.5) * .004, -.017]);
      finger.rotation.x = -.30;
      finger.castShadow = false;
    }
    const thumb = oval(group, complexion, [.0105, .024, .010], [-side * .018, .043, .029]);
    thumb.rotation.z = side * .54;
    thumb.castShadow = false;
    const nail = oval(group, nailColor, [.0064, .008, .0012], [-side * .023, .054, .038]);
    nail.rotation.z = side * .54;
    nail.castShadow = false;
    hands.add(group);
  }
  return hands;
}
