import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { cupboard, receiver, receiverBottom, frameDepth, mounts, aerial, interFlag } from './fixtures';
import { riggedPlayer } from './rigged-player';
import type { CharacterClass } from './cast';

export { TABLE } from './fixtures';
export const SEATED_EYE = 1.27;
const directory = `${import.meta.env.BASE_URL}room/`;
const radius = 7.5;
const roomAngle = 2.34;

export function surfaceMap(name: string, repeatX: number, repeatY: number, loaded: () => void): THREE.Texture {
  const map = new THREE.TextureLoader().load(directory + name + '.webp', loaded);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.anisotropy = 8;
  return map;
}

export function woodFinish(loaded: () => void): THREE.MeshStandardMaterial {
  const map = surfaceMap('walnut', 2, 1, loaded);
  return new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: .0006, roughness: .43 });
}

function roomFurniture(loaded: () => void): THREE.Group {
  const fixtures = new THREE.Group();
  const wood = woodFinish(loaded);
  wood.color.setHex(0xc5aa85);
  const doorWood = wood.clone();
  doorWood.map = wood.map!.clone();
  doorWood.map.center.set(.5, .5);
  doorWood.map.rotation = Math.PI / 2;
  doorWood.bumpMap = doorWood.map;
  const edge = new THREE.MeshStandardMaterial({ color: 0x48301e, roughness: .56 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x27251f, roughness: .61, metalness: .62 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xa88448, roughness: .39, metalness: .77 });
  const box = (parent: THREE.Group, material: THREE.Material, size: [number, number, number],
    at: [number, number, number], bevel = .004) => {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(...size, 2, bevel), material);
    mesh.position.set(...at);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const handle = (parent: THREE.Group, x: number, y: number, z: number) => {
    const knob = new THREE.Mesh(new THREE.SphereGeometry(.021, 14, 10), brass);
    knob.scale.set(1, 1, .73);
    knob.position.set(x, y, z);
    knob.castShadow = true;
    parent.add(knob);
  };

  const flagMap = new THREE.TextureLoader().load(directory + 'inter-flag.webp', loaded);
  flagMap.colorSpace = THREE.SRGBColorSpace;
  flagMap.anisotropy = 8;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(interFlag.width, interFlag.height),
    new THREE.MeshStandardMaterial({ map: flagMap, color: 0xe5cdb2, roughness: .96 }));
  flag.position.copy(interFlag.position);
  flag.rotation.y = interFlag.yaw;
  fixtures.add(flag);

  const cabinet = new THREE.Group();
  cabinet.position.set(cupboard.x, 0, cupboard.z);
  cabinet.rotation.y = cupboard.yaw;
  fixtures.add(cabinet);
  const { width, depth, top, topThickness } = cupboard;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) box(cabinet, edge, [.085, .16, .088], [x*(width/2-.105), .08, z*(depth/2-.105)], .009);
  }
  box(cabinet, wood, [width-.076, top-.19, depth-.07], [0, (top+.086)/2, 0], .009);
  box(cabinet, edge, [width-.045, .058, depth-.046], [0, .148, 0], .008);
  box(cabinet, edge, [width-.045, .04, depth-.034], [0, top-topThickness-.017, 0]);
  box(cabinet, wood, [width, topThickness, depth], [0, top-topThickness/2, 0], .009);
  const front = depth/2-.024;
  for (const side of [-1, 1]) {
    const x = side * (width-.14)/4;
    box(cabinet, edge, [(width-.145)/2, 1.13, .032], [x, .76, front]);
    box(cabinet, doorWood, [(width-.145)/2-.019, 1.11, .029], [x, .76, front+.014]);
    box(cabinet, edge, [(width-.145)/2-.105, .98, .021], [x, .76, front+.022]);
    box(cabinet, doorWood, [(width-.145)/2-.134, .952, .023], [x, .76, front+.031], .006);
    handle(cabinet, side*.066, 1.09, front+.059);
  }
  box(cabinet, wood, [width-.148, top-1.445, .038], [0, (1.35+top-.07)/2, front+.009], .007);
  for (const x of [-.31, .31]) handle(cabinet, x, (1.35+top-.07)/2, front+.046);

  const set = new THREE.Group();
  set.position.set(receiver.x, receiverBottom, receiver.z);
  set.rotation.y = receiver.yaw;
  fixtures.add(set);
  const plastic = new THREE.MeshStandardMaterial({ color: 0x35352d, roughness: .49, metalness: .09 });
  const shell = new RoundedBoxGeometry(receiver.width, receiver.height, receiver.depth, 5, .043);
  const coords = shell.attributes.position;
  for (let i = 0; i < coords.count; i++) {
    const rear = THREE.MathUtils.smoothstep(.065-coords.getZ(i), 0, receiver.depth*.56);
    coords.setXYZ(i, coords.getX(i)*(1-.23*rear), coords.getY(i)*(1-.16*rear)+.022*rear, coords.getZ(i));
  }
  shell.computeVertexNormals();
  const chassis = new THREE.Mesh(shell, plastic);
  chassis.position.y = receiver.height/2;
  chassis.castShadow = chassis.receiveShadow = true;
  set.add(chassis);
  for (const x of [-.35, .35]) {
    box(set, iron, [.107, receiver.feet, .34], [x, -receiver.feet/2, .008], .006);
  }
  const nickel = new THREE.MeshStandardMaterial({ color: 0xaeab99, metalness: .77, roughness: .37 });
  for (const side of [-1, 1]) {
    const { start, tip } = aerial(side);
    const length = start.distanceTo(tip);
    const direction = tip.clone().sub(start).normalize();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(.0026, .0045, length, 10), nickel);
    rod.position.addVectors(start, tip).multiplyScalar(.5);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    set.add(rod);
    box(set, plastic, [.036, .018, .041], [start.x, receiver.height-.004, start.z], .006);
    for (let i = 0; i < 9; i++) {
      box(set, iron, [.002, .135, .007], [side*(receiver.width/2), receiver.height*.62, .065+i*.016], .001);
    }
  }
  // Surround the faceplate and leave a visible seam around the deep picture tube.
  box(set, edge, [receiver.width+.008, receiver.height+.004, .084],
    [0, receiver.height/2, receiver.depth/2-.045], .027);

  // Reveal the HTML faces beneath the canvas only at their physical depth.
  const openingMaterial = new THREE.MeshBasicMaterial({ color: 0, opacity: 0, transparent: true, depthWrite: true, blending: THREE.NoBlending });
  for (const [id, panel] of Object.entries(mounts)) {
    const h = panel.width * panel.rows / panel.pixels;
    const radius = (id === 'tv' ? 23 : 3) * panel.width / panel.pixels;
    const shape = new THREE.Shape();
    const x = panel.width / 2, y = h / 2;
    shape.moveTo(-x + radius, -y);
    shape.lineTo(x-radius, -y); shape.quadraticCurveTo(x,-y,x,-y+radius);
    shape.lineTo(x,y-radius); shape.quadraticCurveTo(x,y,x-radius,y);
    shape.lineTo(-x+radius,y); shape.quadraticCurveTo(-x,y,-x,y-radius);
    shape.lineTo(-x,-y+radius); shape.quadraticCurveTo(-x,-y,-x+radius,-y);
    const opening = new THREE.Mesh(new THREE.ShapeGeometry(shape), openingMaterial);
    opening.position.copy(panel.position);
    opening.rotation.y = panel.yaw;
    opening.translateZ(.0005);
    fixtures.add(opening);
  }

  for (const id of ['controls', 'counter', 'score'] as const) {
    const panel = mounts[id], height = panel.width*panel.rows/panel.pixels;
    const backing = new THREE.Group();
    backing.position.copy(panel.position);
    backing.rotation.y = panel.yaw;
    fixtures.add(backing);
    box(backing, wood, [panel.width, height, frameDepth], [0, 0, -frameDepth/2-.001], .006);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(panel.width+.13, height+.13), new THREE.ShadowMaterial({ opacity: .23 }));
    shadow.position.z = -frameDepth-.002;
    shadow.receiveShadow = true;
    backing.add(shadow);
  }
  return fixtures;
}

export function buildRoom(scene: THREE.Scene, loaded: () => void): void {
  const sky = new GroundedSkybox(new THREE.TextureLoader().load(directory + 'lounge.webp', loaded), SEATED_EYE, radius, 64);
  sky.material.map!.colorSpace = THREE.SRGBColorSpace;
  sky.material.toneMapped = false;
  sky.position.set(0, SEATED_EYE, .91);
  sky.rotation.y = roomAngle;
  sky.renderOrder = -10;
  scene.add(sky);

  new HDRLoader().load(directory + 'lounge-light.hdr', light => {
    light.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = light;
    scene.environmentRotation.y = roomAngle;
    scene.environmentIntensity = .46;
    loaded();
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: .30 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = .001;
  floor.receiveShadow = true;
  scene.add(floor);
  const weave = surfaceMap('kilim', 4, 3, loaded);
  const rug = new THREE.Mesh(new RoundedBoxGeometry(3.55, .009, 2.85, 2, .004),
    new THREE.MeshStandardMaterial({ color: 0xc2ab90, map: weave, bumpMap: weave, bumpScale: .0012, roughness: 1 }));
  rug.position.y = .007;
  rug.receiveShadow = true;
  scene.add(rug);
  scene.add(roomFurniture(loaded));
}

export interface PlayerReaction {
  hit: boolean;
  progress: number;
  amount: number;
  moving: boolean;
}

export interface BidGesture { count: number; lift: number }

export interface PlayerActor {
  figure: THREE.Group;
  handFan: THREE.Group;
  ready?: Promise<void>;
  dispose?(): void;
  pose(time: number, thinking: boolean, packets?: readonly [THREE.Vector3, THREE.Vector3], played?: THREE.Vector3, reaction?: PlayerReaction, bid?: BidGesture): void;
}

let chair: THREE.Group | undefined;
function woodenChair(loaded: () => void): THREE.Group {
  if (chair) return chair.clone();
  chair = new THREE.Group();
  const wood = woodFinish(loaded);
  const hide = surfaceMap('saddle', 1, 1, loaded);
  const upholstery = new THREE.MeshStandardMaterial({ map: hide, color: 0xbba48c, bumpMap: hide, bumpScale: .0007, roughness: .64 });
  function part(width: number, height: number, depth: number, x: number, y: number, z: number, material: THREE.Material, bevel: number) {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(width, height, depth, 3, bevel), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    chair!.add(mesh);
    return mesh;
  }
  part(.46,.045,.45,0,.413,.005,wood,.014);
  part(.443,.045,.432,0,.442,.01,upholstery,.020);
  part(.45,.074,.043,0,.868,-.214,wood,.015).rotation.x = -.10;
  part(.40,.223,.044,0,.723,-.203,upholstery,.019).rotation.x = -.10;
  for (const side of [-1,1]) {
    part(.034,.86,.035,side*.209,.442,-.193,wood,.006).rotation.x = -.057;
    part(.036,.40,.037,side*.20,.211,.184,wood,.006).rotation.z = side*.032;
    part(.018,.028,.366,side*.200,.189,0,wood,.006);
  }
  part(.408,.027,.019,0,.181,-.178,wood,.006);
  return chair.clone();
}

export function buildPlayer(id: string, seed: number, position: THREE.Vector3, kind: CharacterClass | null, loaded: () => void): PlayerActor {
  const figure = new THREE.Group();
  figure.position.set(position.x, 0, position.z);
  figure.rotation.y = Math.atan2(-position.x, -position.z);
  const handFan = new THREE.Group();
  handFan.position.set(-.03, .866, .29);
  figure.add(handFan);
  const actor: PlayerActor = { figure, handFan, pose() {} };
  if (!kind) return actor;
  figure.add(woodenChair(loaded));
  return riggedPlayer(actor, id, seed, kind);
}
