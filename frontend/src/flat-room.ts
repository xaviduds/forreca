import * as THREE from 'three';
import { cupboard, receiver, receiverBottom, localPoint, aerial, interFlag } from './fixtures';
import { RoomWalls } from './walls';
import { SEATED_EYE, TABLE } from './room';

// CSS perspective keeps the same wall controls usable on devices without WebGL.
export function createFlatRoom(container: HTMLElement): RoomWalls {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, SEATED_EYE, .91);
  const room = new RoomWalls(container, camera, () => {});
  container.classList.add('flat-room');
  const radius = 8;
  for (let i = 0; i < 6; i++) {
    const side = document.createElement('img');
    side.src = `${import.meta.env.BASE_URL}room/cube/${i}.webp`;
    side.alt = '';
    side.className = 'flat-sky';
    const angle = i * Math.PI/2;
    const vertical = i === 4 ? 1 : i === 5 ? -1 : 0;
    room.place(side, vertical ? 0 : radius*Math.sin(angle), SEATED_EYE + radius*vertical,
      .91 - (vertical ? 0 : radius*Math.cos(angle)), (radius*2+.018)/512,
      vertical * Math.PI/2, vertical ? 0 : -angle);
    side.style.pointerEvents = 'none';
  }
  const flag = document.createElement('img');
  flag.src = `${import.meta.env.BASE_URL}room/inter-flag.webp`;
  flag.alt = 'Sport Club Internacional';
  flag.width = 600;
  flag.height = 400;
  const { x, y, z } = interFlag.position;
  room.place(flag, x, y, z, interFlag.width / flag.width, 0, interFlag.yaw);
  flag.style.pointerEvents = 'none';
  flag.style.filter = 'brightness(.79) sepia(.16)';

  const placeFace = (className: string, fixture: typeof cupboard | typeof receiver,
    x: number, y: number, z: number, width: number, height: number, pitch = 0, yaw = 0) => {
    const element = document.createElement('div');
    element.className = className;
    element.setAttribute('aria-hidden', 'true');
    element.style.width = '400px';
    element.style.height = 400 * height / width + 'px';
    const center = localPoint(fixture, x, y, z);
    room.place(element, center.x, center.y, center.z, width / 400, pitch, fixture.yaw + yaw);
    element.style.pointerEvents = 'none';
  };
  const { width, top: cabinetTop, depth } = cupboard;
  placeFace('flat-cabinet', cupboard, 0, cabinetTop / 2, depth / 2, width, cabinetTop);
  placeFace('flat-timber', cupboard, 0, cabinetTop, 0, width, depth, -Math.PI / 2);
  for (const side of [-1, 1]) {
    placeFace('flat-timber', cupboard, side * width / 2, cabinetTop / 2, 0, depth, cabinetTop, 0, side * Math.PI / 2);
    placeFace('flat-crt-side', receiver, side * receiver.width / 2, receiverBottom + receiver.height / 2, 0,
      receiver.depth, receiver.height, 0, side * Math.PI / 2);
    placeFace('flat-crt-foot', receiver, side * .35, cupboard.top + receiver.feet / 2, .178, .107, receiver.feet);
    const { start, tip } = aerial(side);
    const middle = start.clone().lerp(tip, .5);
    const at = localPoint(receiver, middle.x, receiverBottom+middle.y, middle.z);
    const strip = document.createElement('i');
    strip.className = 'flat-aerial';
    strip.setAttribute('aria-hidden', 'true');
    strip.style.width = '3px';
    strip.style.height = start.distanceTo(tip)*500 + 'px';
    const pole = room.place(strip, at.x, at.y, at.z, 1/500, 0, receiver.yaw);
    pole.rotateZ(-Math.atan2(tip.x-start.x, tip.y-start.y));
    strip.style.pointerEvents = 'none';
  }
  placeFace('flat-crt-top', receiver, 0, receiverBottom + receiver.height, 0, receiver.width, receiver.depth, -Math.PI / 2);
  const top = document.createElement('div');
  top.className = 'flat-felt';
  top.style.backgroundImage = `url(${import.meta.env.BASE_URL}room/felt.webp)`;
  room.place(top, 0, TABLE.surface, 0, TABLE.width/1024, -Math.PI/2);
  top.style.pointerEvents = 'none';
  const observer = new ResizeObserver(() => room.resize(container.clientWidth, container.clientHeight));
  observer.observe(container);
  let drag: {id: number; x: number; y: number} | null = null;
  container.addEventListener('pointerdown', event => {
    if (event.button || event.target !== container) return;
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
    container.setPointerCapture(event.pointerId);
  });
  container.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    room.pan(event.clientX-drag.x,event.clientY-drag.y);
    drag.x = event.clientX; drag.y = event.clientY;
  });
  const end = () => { drag = null; };
  container.addEventListener('pointerup', end);
  container.addEventListener('pointercancel', end);
  room.resize(container.clientWidth, container.clientHeight);
  return room;
}
