/// <reference types="vite/client" />
import * as THREE from 'three';
import type { GLTFLoader, GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { CARD, TABLE } from './fixtures';
import type { PlayerActor, PlayerReaction } from './room';

import type { CharacterClass } from './cast';

let loader: Promise<GLTFLoader> | undefined;
const sources = new Map<CharacterClass, Promise<GLTF>>();

function source(kind: CharacterClass): Promise<GLTF> {
  loader ??= Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]).then(([{ GLTFLoader }, { MeshoptDecoder }]) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
  if (!sources.has(kind)) sources.set(kind, loader.then(assetLoader => assetLoader.loadAsync(`${import.meta.env.BASE_URL}cast/${kind}.glb`)));
  return sources.get(kind)!;
}

function normalized(name: string): string { return name.toLowerCase().replace(/^bip01/, '').replace(/[^a-z0-9]/g, ''); }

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

// A virtual fingertip gives the last phalanx a direction on rigs without tip bones.
function fingerChain(base?: THREE.Bone, middle?: THREE.Bone, end?: THREE.Bone) {
  if (!base || !end) return [];
  const previous = middle ?? base;
  const tip = new THREE.Bone();
  const knuckle = end.getWorldPosition(new THREE.Vector3());
  const extension = knuckle.clone().sub(previous.getWorldPosition(new THREE.Vector3()));
  end.add(tip);
  tip.position.copy(end.worldToLocal(knuckle.addScaledVector(extension, .72)));
  return middle ? [base, middle, end, tip] : [base, end, tip];
}

function poseFinger(chain: THREE.Bone[], along: THREE.Vector3, palm: THREE.Vector3, bends: number[]) {
  for (let i = 0; i < chain.length - 1; i++) {
    const angle = bends[i];
    const target = chain[i].getWorldPosition(new THREE.Vector3())
      .addScaledVector(along, Math.cos(angle)).addScaledVector(palm, Math.sin(angle));
    aimBone(chain[i], chain[i + 1], target);
  }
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

function pressThumb(thumb: THREE.Bone[], target: THREE.Vector3, along: THREE.Vector3, across: THREE.Vector3) {
  // The thumb presses the paper against the side of the bent index finger.
  // Leave the index in its normal curl instead of pulling its tip toward the thumb.
  const pole = target.clone().addScaledVector(across, .06).addScaledVector(along, -.035);
  const tip = thumb.at(-1)!;
  if (thumb.length === 4) {
    const distal = thumb[2].getWorldPosition(new THREE.Vector3());
    const length = distal.distanceTo(tip.getWorldPosition(new THREE.Vector3()));
    const padDirection = along.clone().addScaledVector(across, -.38).normalize();
    solveLimb(thumb[0], thumb[1], thumb[2], target.clone().addScaledVector(padDirection, -length), pole);
    aimBone(thumb[2], tip, target);
  } else {
    solveLimb(thumb[0], thumb[1], tip, target, pole);
  }
}

// Sample the actual skinned surface (including glove plates) during pose fitting.
function visitSkin(meshes: THREE.SkinnedMesh[], bones: THREE.Bone[], visit: (point: THREE.Vector3) => void) {
  const vertex = new THREE.Vector3();
  for (const mesh of meshes) {
    const joints = mesh.geometry.attributes.skinIndex;
    const included = mesh.skeleton.bones.map(bone => bones.includes(bone));
    if (!included.some(Boolean)) continue;
    for (let i = 0; i < joints.count; i++) {
      if (included[joints.getX(i)]) visit(mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld));
    }
  }
}

function fingerDepth(meshes: THREE.SkinnedMesh[], finger: THREE.Bone[], fan: THREE.Group, nearThumb: boolean) {
  const inverse = fan.matrixWorld.clone().invert();
  let depth = nearThumb ? Infinity : -Infinity;
  visitSkin(meshes, finger, point => {
    point.applyMatrix4(inverse);
    if (Math.abs(point.x) <= CARD.width / 2 && Math.abs(point.y) <= CARD.length / 2) {
      depth = nearThumb ? Math.min(depth, point.z) : Math.max(depth, point.z);
    }
  });
  return Number.isFinite(depth) ? depth : 0;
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

function createRuntime(gltf: GLTF, seat: THREE.Group, fan: THREE.Group, variant: number): Runtime {
  const group = new THREE.Group();
  const model = clone(gltf.scene);
  group.add(model);
  const skeletons = new Set<THREE.Skeleton>();
  const bones: THREE.Bone[] = [];
  const meshes: THREE.SkinnedMesh[] = [];
  model.traverse(object => {
    if (object instanceof THREE.Bone) bones.push(object);
    if (object instanceof THREE.Mesh) {
      object.castShadow = object.receiveShadow = true;
      // Animated limbs and hats extend beyond their bind-pose bounds.
      object.frustumCulled = false;
    }
    if (object instanceof THREE.SkinnedMesh) {
      skeletons.add(object.skeleton);
      meshes.push(object);
    }
  });
  model.updateMatrixWorld(true);
  // All cast assets use meters. Seat the pelvis without rescaling the head or limbs.
  const hips = findBone(model, 'Pelvis')!;
  const pelvis = hips.getWorldPosition(new THREE.Vector3());
  model.position.set(-pelvis.x, .535 - pelvis.y, -.015 - pelvis.z);
  model.updateMatrixWorld(true);
  // Close the jaw in the bind pose so the lips and teeth follow the head together.
  const jaw = findBone(model, 'MJaw');
  const lowerLip = findBone(model, 'MBottomLip');
  const upperLip = findBone(model, 'MUpperLip');
  if (jaw && lowerLip && upperLip) {
    const lower = lowerLip.getWorldPosition(new THREE.Vector3());
    const upper = upperLip.getWorldPosition(new THREE.Vector3());
    lower.y += Math.max(0, upper.y - lower.y) * .42;
    aimBone(jaw, lowerLip, lower);
  }
  const rest = bones.map(bone => ({ bone, quaternion: bone.quaternion.clone(), position: bone.position.clone() }));
  const chest = findBone(model, 'Spine2');
  const head = findBone(model, 'Head');
  const rigs = [-1, 1].map(side => {
    const prefix = side < 0 ? 'R' : 'L';
    const joint = (name: string) => findBone(model, prefix + name);
    return {
      side, restDrop: undefined as number | undefined,
      upper: joint('UpperArm'), lower: joint('Forearm'), hand: joint('Hand'),
      thumb: fingerChain(joint('Finger0'), joint('Finger01'), joint('Finger02')),
      digits: [1, 2, 3, 4].map(i => fingerChain(joint(`Finger${i}`), joint(`Finger${i}1`), joint(`Finger${i}2`))),
      middle: joint('Finger2'), index: joint('Finger1'), pinky: joint('Finger4'),
      thigh: joint('Thigh'), knee: joint('Calf'), foot: joint('Foot'), toe: joint('Toe0'),
    };
  });
  const eyes = ['L', 'R'].map(side => ({
    eye: findBone(model, side + 'Eye'), upper: findBone(model, side + 'EyeBlinkTop'),
    lower: findBone(model, side + 'EyeBlinkBottom'),
  }));
  let gripFit: { indexDepth: number; thumbOffset: number } | undefined;
  const offset = (variant % 419) / 53;
  const vector = (x: number, y: number, z: number) => seat.localToWorld(new THREE.Vector3(x, y, z));
  return {
    group,
    pose(time, thinking, packets, played, reaction?: PlayerReaction, bid?) {
      for (const { bone, quaternion, position } of rest) { bone.quaternion.copy(quaternion); bone.position.copy(position); }
      model.updateMatrixWorld(true);
      const beat = time * .001 + offset;
      const response = reaction?.amount ?? 0;
      const hit = Boolean(reaction?.hit);
      const pulse = reaction?.moving ? Math.sin(reaction.progress * Math.PI * 4) : 0;
      const holding = !packets && fan.children.some(card => card.visible);
      const bothHands = bid !== undefined && bid.count > 5;
      if (holding && bothHands) {
        fan.position.set(.07, TABLE.surface + (fan.children.length * CARD.fanSpacing) / 2 + .001, .62);
        fan.rotation.set(-Math.PI / 2, 0, 0);
        fan.updateWorldMatrix(true, true);
      }
      rotateInSeat(chest, seat, .045 + (hit ? -.055 * response : 0) + Math.sin(beat * 1.4) * .006, 0, Math.sin(beat * .8) * .007);
      rotateInSeat(head, seat, .035 + (holding ? .12 : 0) + (thinking ? .08 : 0) + (!hit ? response * .075 : -.025 * response),
        Math.sin(beat * .47) * .075 + (!hit ? pulse * response * .17 : 0), .018 * Math.sin(offset));
      const blink = time > 0 ? Math.max(0, 1 - Math.abs(((time * .001 + offset) % (3.8 + offset * .16)) - .12) / .12) : 0;
      const seatRotation = seat.getWorldQuaternion(new THREE.Quaternion());
      for (const {eye, upper, lower} of eyes) {
        rotateInSeat(eye, seat, holding ? .13 : .025, .032 * Math.sin(beat * .83), 0);
        if (blink > 0) {
          for (const [lid, drop] of [[upper, -.008], [lower, .002]] as const) {
            if (!lid?.parent) continue;
            const destination = lid.getWorldPosition(new THREE.Vector3());
            destination.y += blink * drop;
            lid.position.copy(lid.parent.worldToLocal(destination));
          }
        }
      }
      for (const rig of rigs) {
        const { side } = rig;
        solveLimb(rig.thigh, rig.knee, rig.foot, vector(side * .12, .065, .385), vector(side * .12, .49, .44));
        if (rig.foot && rig.toe) aimBone(rig.foot, rig.toe, vector(side * .12, .045, .54));
        const grip = holding && side > 0 && !bothHands;
        const count = side < 0 ? Math.min(bid?.count ?? 0, 5) : Math.max(0, (bid?.count ?? 0) - 5);
        const signal = bid !== undefined && !packets && !(played && side < 0) && (side < 0 || bothHands);
        const lift = signal ? bid.lift : 0;
        const wrist = grip ? vector(.170, .877 + .003 * Math.sin(beat), .266) : vector(side * .205, TABLE.surface + .043, .40);
        if (packets) wrist.copy(packets[side < 0 ? 0 : 1]).add(new THREE.Vector3(0, -.014, 0));
        else if (played && side < 0) wrist.lerp(played, .76);
        else wrist.lerp(vector(side * .245, 1.14 + .012 * pulse * response, .25), lift);
        const resting = !grip && !signal && !packets && !(played && side < 0);
        wrist.y = Math.max(wrist.y, TABLE.surface + .043);
        if (resting) wrist.y -= rig.restDrop ?? 0;
        const elbowPole = vector(side * .30, grip ? .70 : .745 + .11 * lift, .103);
        solveLimb(rig.upper, rig.lower, rig.hand, wrist, elbowPole);
        if (!rig.hand || !rig.middle) continue;
        const direction = (grip ? new THREE.Vector3(-.87, .30, .33)
          : new THREE.Vector3(side * .06, lift - .035, .95 * (1 - lift) + .08)).normalize().applyQuaternion(seatRotation);
        aimBone(rig.hand, rig.middle, rig.hand.getWorldPosition(new THREE.Vector3()).add(direction));
        const axis = rig.middle.getWorldPosition(new THREE.Vector3()).sub(rig.hand.getWorldPosition(new THREE.Vector3())).normalize();
        const desired = (grip ? new THREE.Vector3(.12, -.16, 1)
          : new THREE.Vector3(-side, 0, 0)).applyQuaternion(seatRotation);
        desired.addScaledVector(axis, -desired.dot(axis)).normalize();
        if (rig.index && rig.pinky) {
          const across = rig.index.getWorldPosition(new THREE.Vector3()).sub(rig.pinky.getWorldPosition(new THREE.Vector3()));
          across.addScaledVector(axis, -across.dot(axis)).normalize();
          const twist = Math.atan2(axis.dot(across.clone().cross(desired)), across.dot(desired));
          const rotation = new THREE.Quaternion().setFromAxisAngle(axis, twist).multiply(rig.hand.getWorldQuaternion(new THREE.Quaternion()));
          // Pronation belongs to the forearm. Putting the whole turn at the wrist
          // collapses the skinned joint, particularly on a palm-up card hold.
          if (rig.lower) {
            const forearmAxis = rig.hand.getWorldPosition(new THREE.Vector3()).sub(rig.lower.getWorldPosition(new THREE.Vector3())).normalize();
            const forearm = new THREE.Quaternion().setFromAxisAngle(forearmAxis, twist * .85)
              .multiply(rig.lower.getWorldQuaternion(new THREE.Quaternion()));
            rig.lower.quaternion.copy(rig.lower.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(forearm));
            rig.lower.updateWorldMatrix(false, true);
          }
          rig.hand.quaternion.copy(rig.hand.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rotation));
          rig.hand.updateWorldMatrix(false, true);
        }

        // Finger directions come from the palm, so both skeleton types can share a pose.
        const palm = desired.clone().cross(axis).multiplyScalar(-side).normalize();
        for (const [i, chain] of rig.digits.entries()) {
          // The four fingers run from index to pinky. The thumb opens for five.
          const extended = signal && i < count;
          const along = axis.clone().addScaledVector(desired, (.95 - i) * .14).normalize();
          let bends = [1.25, 2.65, 3.40];
          if (extended) bends = [0, .03, .05];
          else if (grip && i === 0) bends = [1.02, 2.29, 2.93];
          else if (grip) bends = [1.10 + i * .09, 2.25 + i * .09, 2.88 + i * .09];
          else if (!signal) bends = [.045, .16, .21];
          poseFinger(chain, along, palm, bends);
        }
        const thumb = rig.thumb;
        if (grip && thumb.length >= 3) {
          const index = rig.digits[0];
          const contact = index[1].getWorldPosition(new THREE.Vector3())
            .lerp(index[2].getWorldPosition(new THREE.Vector3()), .68);
          const normal = desired.clone().applyQuaternion(seatRotation.clone().invert());
          const horizontal = new THREE.Vector3(0, 1, 0).cross(normal).normalize();
          const vertical = normal.clone().cross(horizontal);
          fan.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(horizontal, vertical, normal));
          const center = new THREE.Vector3(-.016, .029, 0).applyQuaternion(fan.quaternion);
          fan.position.copy(seat.worldToLocal(contact.clone())).add(center);
          fan.updateWorldMatrix(true, true);
          const halfStack = ((fan.children.length - 1) * CARD.fanSpacing + CARD.thickness) / 2;
          if (!gripFit) {
            const indexDepth = fingerDepth(meshes, index, fan, false);
            let thumbOffset = indexDepth + .006;
            // Fit the thumb pad to the opposite side of the paper. Its visible
            // surface differs from the fingertip joint on each character.
            for (let i = 0; i < 3; i++) {
              pressThumb(thumb, contact.clone().addScaledVector(desired, thumbOffset), axis, desired);
              thumbOffset += indexDepth - fingerDepth(meshes, thumb, fan, true);
            }
            gripFit = { indexDepth, thumbOffset };
          }
          fan.translateZ(gripFit.indexDepth + halfStack);
          pressThumb(thumb, contact.addScaledVector(desired, gripFit.thumbOffset + 2 * halfStack), axis, desired);
          fan.updateWorldMatrix(true, true);
        } else if (!signal) {
          const thumbDirection = axis.clone().addScaledVector(desired, .83).normalize();
          poseFinger(thumb, thumbDirection, palm, [.06, .14, .21]);
          if (resting && rig.restDrop === undefined) {
            let lowest = Infinity;
            visitSkin(meshes, [rig.hand, ...thumb, ...rig.digits.flat()], point => { lowest = Math.min(lowest, point.y); });
            rig.restDrop = Number.isFinite(lowest) ? Math.max(0, lowest - TABLE.surface - .002) : 0;
          }
        } else if (count === 5) {
          poseFinger(thumb, desired.clone().addScaledVector(axis, .36).normalize(), palm, [.05, .08, .1]);
        } else if (thumb.length >= 3 && rig.middle) {
          // Tuck the thumb pad against the palm below the middle knuckle.
          const pad = rig.middle.getWorldPosition(new THREE.Vector3()).addScaledVector(axis, -.016).addScaledVector(palm, .018);
          pressThumb(thumb, pad, axis.clone().multiplyScalar(.35).sub(desired).normalize(), palm);
        }
      }
      model.updateMatrixWorld(true);
    },
    dispose() {
      for (const skeleton of skeletons) skeleton.dispose();
    },
  };
}

/** Attach the character once its model is ready. */
export function riggedPlayer(seat: PlayerActor, id: string, seed: number, kind: CharacterClass): PlayerActor {
  const variant = randomVariant(seed, id);
  const { figure, handFan } = seat;
  let runtime: Runtime | null = null;
  let disposed = false;
  figure.userData.modelKind = kind;
  figure.userData.modelReady = false;
  const actor: PlayerActor = {
    figure, handFan,
    pose(...args) { runtime?.pose(...args); },
    dispose() { disposed = true; runtime?.dispose(); },
  };
  actor.ready = source(kind).then(gltf => {
    if (disposed) return;
    runtime = createRuntime(gltf, figure, handFan, variant);
    figure.add(runtime.group);
    handFan.scale.setScalar(1);
    figure.userData.modelReady = true;
    runtime.pose(0, false);
  }).catch(error => {
    figure.userData.modelError = String(error);
    console.warn(`Forreca: could not load local ${kind} character; keeping the chair and cards.`, error);
  });
  return actor;
}
