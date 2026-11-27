import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { PlayerActor, PlayerReaction } from './room';

type ModelKind = 'knight' | 'mage' | 'rogue' | 'rogue_hooded' | 'barbarian' | 'skeleton_mage' | 'skeleton_warrior';
const modelFiles: Record<ModelKind, string> = {
  knight: 'Knight.glb', mage: 'Mage.glb', rogue: 'Rogue.glb', rogue_hooded: 'Rogue_Hooded.glb',
  barbarian: 'Barbarian.glb', skeleton_mage: 'Skeleton_Mage.glb', skeleton_warrior: 'Skeleton_Warrior.glb',
};
const loader = new GLTFLoader();
const sources = new Map<ModelKind, Promise<GLTF>>();
const forward = new THREE.Vector3(0, 0, 1);

function source(kind: ModelKind): Promise<GLTF> {
  if (!sources.has(kind)) sources.set(kind, loader.loadAsync(`/models/${modelFiles[kind]}`));
  return sources.get(kind)!;
}

function normalized(name: string): string { return name.toLowerCase().replace(/mixamorig/g, '').replace(/[^a-z0-9]/g, ''); }

function findBone(model: THREE.Object3D, ...names: string[]): THREE.Bone | undefined {
  const wanted = names.map(normalized);
  let result: THREE.Bone | undefined;
  model.traverse(object => {
    if (!result && object instanceof THREE.Bone && wanted.includes(normalized(object.name))) result = object;
  });
  return result;
}

function aimBone(bone: THREE.Bone, child: THREE.Bone, destination: THREE.Vector3): void {
  bone.updateWorldMatrix(true, true);
  const origin = bone.getWorldPosition(new THREE.Vector3());
  const from = child.getWorldPosition(new THREE.Vector3()).sub(origin);
  const to = destination.clone().sub(origin);
  if (from.lengthSq() < 1e-12 || to.lengthSq() < 1e-12) return;
  const delta = new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  const rotation = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  const parent = bone.parent?.getWorldQuaternion(new THREE.Quaternion()).invert() ?? new THREE.Quaternion();
  bone.quaternion.copy(parent.multiply(rotation));
  bone.updateWorldMatrix(false, true);
}

function solveLimb(root: THREE.Bone | undefined, middle: THREE.Bone | undefined, end: THREE.Bone | undefined, target: THREE.Vector3, pole: THREE.Vector3): void {
  if (!root || !middle || !end) return;
  root.updateWorldMatrix(true, true);
  const a = root.getWorldPosition(new THREE.Vector3());
  const b = middle.getWorldPosition(new THREE.Vector3());
  const c = end.getWorldPosition(new THREE.Vector3());
  const upper = a.distanceTo(b), lower = b.distanceTo(c);
  if (upper < .001 || lower < .001) return;
  const direction = target.clone().sub(a);
  const distance = THREE.MathUtils.clamp(direction.length(), Math.abs(upper - lower) + .0001, upper + lower - .0001);
  direction.normalize();
  const bend = pole.clone().sub(a);
  bend.addScaledVector(direction, -bend.dot(direction));
  if (bend.lengthSq() < .000001) bend.copy(new THREE.Vector3(0, 0, 1).cross(direction));
  bend.normalize();
  const along = (upper * upper + distance * distance - lower * lower) / (2 * distance);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  const elbow = a.clone().addScaledVector(direction, along).addScaledVector(bend, height);
  aimBone(root, middle, elbow);
  aimBone(middle, end, a.addScaledVector(direction, distance));
}

function rotateInSeat(bone: THREE.Bone | undefined, seat: THREE.Object3D, x: number, y: number, z: number): void {
  if (!bone) return;
  const seatRotation = seat.getWorldQuaternion(new THREE.Quaternion());
  const delta = seatRotation.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))).multiply(seatRotation.clone().invert());
  const target = delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  const parent = bone.parent?.getWorldQuaternion(new THREE.Quaternion()).invert() ?? new THREE.Quaternion();
  bone.quaternion.copy(parent.multiply(target));
  bone.updateWorldMatrix(false, true);
}

function chooseModel(seed: number, canonicalIndex: number, joana: boolean): ModelKind {
  if (joana) return 'mage';
  const roster: ModelKind[] = ['knight', 'mage', 'rogue', 'rogue_hooded', 'barbarian', 'skeleton_mage', 'skeleton_warrior'];
  let random = (seed ^ 0x739b12a5) >>> 0;
  for (let i = roster.length - 1; i > 0; i--) {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const j = random % (i + 1);
    [roster[i], roster[j]] = [roster[j], roster[i]];
  }
  return roster[canonicalIndex % roster.length];
}

function randomVariant(seed: number, id: string): number {
  let value = seed ^ 0x61767235;
  for (const char of id) value = Math.imul(value ^ char.codePointAt(0)!, 16777619);
  return value >>> 0;
}

interface Runtime {
  group: THREE.Group;
  pose: PlayerActor['pose'];
  dispose(): void;
}

function createRuntime(gltf: GLTF, kind: ModelKind, seat: THREE.Group, fan: THREE.Group, variant: number, joana: boolean): Runtime {
  const group = new THREE.Group();
  const model = clone(gltf.scene);
  group.add(model);
  const ownedMaterials = new Set<THREE.Material>();
  const skeletons = new Set<THREE.Skeleton>();
  const bones: THREE.Bone[] = [];
  model.traverse(object => {
    if (object instanceof THREE.Bone) bones.push(object);
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = false;
    const local = (material: THREE.Material) => {
      const copy = material.clone();
      if (copy instanceof THREE.MeshStandardMaterial) {
        copy.roughness = Math.max(.58, copy.roughness);
        copy.metalness = Math.min(.35, copy.metalness);
        copy.color.multiply(new THREE.Color(joana ? 0xffedf5 : [0xffffff, 0xf4f6ff, 0xfff9ef][variant % 3]));
      }
      ownedMaterials.add(copy);
      return copy;
    };
    object.material = Array.isArray(object.material) ? object.material.map(local) : local(object.material);
    if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
  });

  // The CC0 RPG characters keep their original weighted skeletons and atlas.
  // Unused combat/dance clips are removed from the bundled assets; seated IK
  // drives the actual joints and never competes with a running action mixer.
  // This call also refreshes SkinnedMesh.bindMatrixInverse; updateWorldMatrix
  // alone would double-transform the bounds of the differently scaled rigs.
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const height = bounds.getSize(new THREE.Vector3()).y;
  model.scale.multiplyScalar(1.35 / Math.max(height, .001));
  model.position.x -= bounds.getCenter(new THREE.Vector3()).x * model.scale.x;
  model.position.z -= bounds.getCenter(new THREE.Vector3()).z * model.scale.z;
  model.updateMatrixWorld(true);
  const hips = findBone(model, 'Hips');
  model.updateMatrixWorld(true);
  if (hips) {
    const local = group.worldToLocal(hips.getWorldPosition(new THREE.Vector3()));
    model.position.add(new THREE.Vector3(-local.x, .61 - local.y, -.015 - local.z));
  }
  // The source pack is deliberately chibi. Fit heads, helmets and mitts to the
  // domestic chairs without enlarging the room or hiding the card fan.
  findBone(model, 'Head')?.scale.multiplyScalar(.64);
  findBone(model, 'Hand.L')?.scale.multiplyScalar(.80);
  findBone(model, 'Hand.R')?.scale.multiplyScalar(.80);
  model.updateMatrixWorld(true);
  const rest = bones.map(bone => ({ bone, quaternion: bone.quaternion.clone(), position: bone.position.clone() }));
  const chest = findBone(model, 'Chest', 'Spine2');
  const head = findBone(model, 'Head');
  const rigs = [-1, 1].map(side => {
    const label = side < 0 ? 'Right' : 'Left';
    const suffix = side < 0 ? 'R' : 'L';
    return {
      side,
      upper: findBone(model, `${label}Arm`, `UpperArm.${suffix}`),
      lower: findBone(model, `${label}ForeArm`, `LowerArm.${suffix}`),
      hand: findBone(model, `Wrist.${suffix}`, `${label}Hand`),
      middle: findBone(model, `Hand.${suffix}`, `${label}HandMiddle1`),
      index: findBone(model, `${label}HandIndex1`, `Index.${suffix}`),
      pinky: findBone(model, `${label}HandPinky1`, `Ring1.${suffix}`),
      thigh: findBone(model, `UpperLeg.${suffix}`, `${label}UpLeg`),
      knee: findBone(model, `LowerLeg.${suffix}`, `${label}Leg`),
      foot: findBone(model, `Foot.${suffix}`, `${label}Foot`),
      toe: findBone(model, `Toes.${suffix}`, `${label}ToeBase`),
      fingers: bones.filter(bone => normalized(bone.name).includes(`${label.toLowerCase()}hand`) && /(?:index|middle|ring|pinky)[123]$/.test(normalized(bone.name))),
    };
  });
  const offset = (variant % 419) / 53;
  const vector = (x: number, y: number, z: number) => seat.localToWorld(new THREE.Vector3(x, y, z));
  return {
    group,
    pose(time, thinking, packets, played, reaction?: PlayerReaction) {
      for (const { bone, quaternion, position } of rest) { bone.quaternion.copy(quaternion); bone.position.copy(position); }
      model.updateMatrixWorld(true);
      const beat = time * .001 + offset;
      const response = reaction?.amount ?? 0;
      const hit = Boolean(reaction?.hit);
      const pulse = reaction?.moving ? Math.sin(reaction.progress * Math.PI * 4) : 0;
      fan.position.set(-.025, .866 + .003 * Math.sin(beat * 1.1), .29);
      fan.rotation.set(-.025, .10, -.045 + .012 * Math.sin(beat * .8));
      fan.updateWorldMatrix(true, true);
      const holding = !packets && fan.children.some(card => card.visible);
      rotateInSeat(chest, seat, (hit ? -.035 * response : 0) + Math.sin(beat * 1.4) * .006, 0, Math.sin(beat * .8) * .007);
      rotateInSeat(head, seat, .025 + (holding ? .04 : 0) + (thinking ? .055 : 0) + (!hit ? response * .075 : -.025 * response),
        Math.sin(beat * .64) * .035 + (!hit ? pulse * response * .17 : 0), 0);
      for (const rig of rigs) {
        const { side } = rig;
        solveLimb(rig.thigh, rig.knee, rig.foot, vector(side * .12, .065, .385), vector(side * .12, .49, .44));
        if (rig.foot && rig.toe) aimBone(rig.foot, rig.toe, vector(side * .12, .045, .54));
        const target = new THREE.Vector3(side * .17, .79, .39);
        if (holding) {
          const spread = Math.min(.085, .032 + (fan.children.length - 1) * .009);
          target.set(side * spread, -.065, -.010).applyQuaternion(fan.quaternion).add(fan.position);
        }
        let wrist = vector(target.x, target.y, target.z);
        if (packets) wrist = packets[side < 0 ? 0 : 1].clone().add(new THREE.Vector3(0, -.014, 0));
        else if (played && side > 0) wrist.lerp(played, .76);
        if (hit && response && !packets) wrist.lerp(vector(side * .24, 1.205 + pulse * .025, .23), response);
        solveLimb(rig.upper, rig.lower, rig.hand, wrist, vector(side * .38, hit && response ? .99 : .78, .12));
        if (rig.hand && rig.middle) {
          const fingerTarget = wrist.clone().add(new THREE.Vector3(0, .035, .050).applyQuaternion(seat.getWorldQuaternion(new THREE.Quaternion())));
          aimBone(rig.hand, rig.middle, fingerTarget);
          if (rig.index && rig.pinky) {
            const main = rig.middle.getWorldPosition(new THREE.Vector3()).sub(rig.hand.getWorldPosition(new THREE.Vector3())).normalize();
            const across = rig.index.getWorldPosition(new THREE.Vector3()).sub(rig.pinky.getWorldPosition(new THREE.Vector3())).normalize();
            const normal = across.cross(main).normalize();
            const desired = forward.clone().applyQuaternion(seat.getWorldQuaternion(new THREE.Quaternion()));
            if (normal.dot(desired) < 0) normal.negate();
            desired.addScaledVector(main, -desired.dot(main)).normalize();
            const twist = Math.atan2(main.dot(normal.clone().cross(desired)), normal.dot(desired));
            const world = new THREE.Quaternion().setFromAxisAngle(main, twist).multiply(rig.hand.getWorldQuaternion(new THREE.Quaternion()));
            const parent = rig.hand.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
            rig.hand.quaternion.copy(parent.multiply(world));
          }
        }
        const curl = holding ? .85 : hit ? response * .95 : .12;
        for (const finger of rig.fingers) finger.rotateX(-curl * (/[23]$/.test(finger.name) ? 1.1 : .4));
      }
      model.updateMatrixWorld(true);
    },
    dispose() {
      for (const material of ownedMaterials) material.dispose();
      for (const skeleton of skeletons) skeleton.dispose();
    },
  };
}

/** Upgrade an already usable seat asynchronously, retaining its chair and fan. */
export function riggedPlayer(fallback: PlayerActor, id: string, seed: number, canonicalIndex: number, joana: boolean): PlayerActor {
  const variant = randomVariant(seed, id);
  const kind = chooseModel(seed, canonicalIndex, joana);
  const figure = fallback.figure;
  const handFan = fallback.handFan;
  let runtime: Runtime | null = null;
  let disposed = false;
  const oldChildren = [...figure.children];
  figure.userData.modelKind = kind;
  figure.userData.modelReady = false;
  const actor: PlayerActor = {
    figure, handFan,
    pose(...args) { if (runtime) runtime.pose(...args); else fallback.pose(...args); },
    dispose() { disposed = true; runtime?.dispose(); },
  };
  actor.ready = source(kind).then(gltf => {
    if (disposed) return;
    runtime = createRuntime(gltf, kind, figure, handFan, variant, joana);
    // Keep the actual wooden chair; replace only the procedural body.
    for (const child of oldChildren) if (child instanceof THREE.Group) figure.remove(child);
    figure.add(runtime.group);
    figure.add(handFan);
    handFan.scale.setScalar(1);
    figure.userData.modelReady = true;
    runtime.pose(0, false);
  }).catch(error => {
    figure.userData.modelError = String(error);
    console.warn(`Forreca: could not load local ${kind} character; keeping the usable seat.`, error);
  });
  return actor;
}
