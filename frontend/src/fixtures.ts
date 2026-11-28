import { MathUtils, Vector3 } from 'three';

export const TABLE = { width: 2.28, depth: 1.12, surface: .755 };
export const CARD = { width: .063, length: .088, thickness: .00055, fanSpacing: .0009 };

export type Wall = 'controls' | 'counter' | 'score' | 'tv';

interface Mount {
  position: Vector3;
  yaw: number;
  width: number;
  pixels: number;
  rows: number;
}

// The normals follow the plaster beside the steps and the face of the hearth.
// Positions are in room coordinates, independent of the chair and camera.
export const plasterWall = { x: -3.72, z: -.04, yaw: MathUtils.degToRad(111) };
export const chimney = { x: -1.41, z: -2.54, yaw: MathUtils.degToRad(26) };
// Centered above the landscape painting, on the same plaster plane.
export const interFlag = {
  position: new Vector3(1.81, 3.14, .205), yaw: MathUtils.degToRad(-65),
  width: 1.30, height: 1.30 * 2 / 3,
};
export const frameDepth = .033;

export function localPoint(base: { x: number; z: number; yaw: number }, x: number, y: number, z: number): Vector3 {
  return new Vector3(base.x + x * Math.cos(base.yaw) + z * Math.sin(base.yaw), y,
    base.z - x * Math.sin(base.yaw) + z * Math.cos(base.yaw));
}

export const cupboard = {
  x: .84, z: -2.52, yaw: MathUtils.degToRad(10),
  width: 1.52, depth: .72, top: 1.73, topThickness: .044,
};
const setCenter = localPoint(cupboard, .016, cupboard.top, -.012);
export const receiver = {
  x: setCenter.x, z: setCenter.z, yaw: MathUtils.degToRad(15),
  width: 1.05, height: 1.05 * 431 / 600, depth: .57, feet: .034,
};
export const receiverBottom = cupboard.top + receiver.feet;
export const receiverFront = localPoint(receiver, 0, receiverBottom + receiver.height / 2, receiver.depth / 2);

function wallMount(wall: typeof chimney, y: number, width: number, pixels: number, rows: number, offset = 0): Mount {
  return { position: localPoint(wall, offset, y, frameDepth), yaw: wall.yaw, width, pixels, rows };
}

export const mounts: Record<Wall, Mount> = {
  controls: wallMount(plasterWall, 2.02, 1.48, 440, 560, -1.96),
  counter: wallMount(chimney, 3.025, 1.55, 536, 228),
  score: wallMount(chimney, 2.282, 1.55, 536, 264),
  tv: { position: receiverFront, yaw: receiver.yaw, width: receiver.width, pixels: 600, rows: 431 },
};

// Aerial endpoints are relative to the base of the receiver.
export function aerial(side: number) {
  const start = new Vector3(side*.07, receiver.height-.014, -.11);
  const tip = new Vector3(side*.28, receiver.height+.235, -.14);
  return { start, tip };
}
