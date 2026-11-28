import * as THREE from 'three';
import { CSS3DObject, CSS3DRenderer } from 'three/addons/renderers/CSS3DRenderer.js';

import { mounts, type Wall } from './fixtures';
export type { Wall } from './fixtures';

const cssPixelsPerMeter = 256;

export class RoomWalls {
  private renderer = new CSS3DRenderer();
  private cssCamera = new THREE.PerspectiveCamera();
  private magnification = 1;
  private yaw = 0;
  private pitch = .045;
  private scene = new THREE.Scene();
  private panels = new Map<Wall, CSS3DObject>();

  constructor(private container: HTMLElement, private camera: THREE.PerspectiveCamera, private invalidate: () => void) {
    this.renderer.domElement.className = 'wall-renderer';
    this.renderer.domElement.style.overflow = 'clip';
    const materials = new URL(`${import.meta.env.BASE_URL}room/`, document.baseURI);
    this.renderer.domElement.style.setProperty('--wood-grain', `url("${new URL('walnut.webp', materials).href}")`);
    this.renderer.domElement.style.setProperty('--surface-grain', `url("${new URL('patina.webp', materials).href}")`);
    this.renderer.domElement.style.setProperty('--sign-art', `url("${new URL('tavern-sign.webp', materials).href}")`);
    container.append(this.renderer.domElement);
    container.addEventListener('wheel', this.onWheel, { passive: false });
  }

  mount(id: Wall, element: HTMLElement): void {
    const m = mounts[id];
    element.dataset.wall = id;
    element.style.width = m.pixels + 'px';
    element.style.height = m.rows + 'px';
    const object = this.place(element, m.position.x, m.position.y, m.position.z, m.width / m.pixels, 0, m.yaw);
    this.panels.set(id, object);
  }

  place(element: HTMLElement, x: number, y: number, z: number, scale: number, pitch = 0, yaw = 0): CSS3DObject {
    const object = new CSS3DObject(element);
    object.position.set(x, y, z).multiplyScalar(cssPixelsPerMeter);
    object.rotation.set(pitch, yaw, 0, 'YXZ');
    object.scale.setScalar(cssPixelsPerMeter * scale);
    this.scene.add(object);
    this.renderer.domElement.append(element);
    return object;
  }

  private framing(id: Wall, camera: THREE.PerspectiveCamera) {
    const panel = this.panels.get(id);
    if (!panel) return;
    const m = mounts[id];
    const delta = panel.position.clone().divideScalar(cssPixelsPerMeter).sub(camera.position);
    const direction = delta.clone().normalize();
    const right = direction.clone().cross(camera.up).normalize();
    const up = right.clone().cross(direction);
    const tangent = new THREE.Vector3(Math.cos(m.yaw), 0, -Math.sin(m.yaw));
    const halfHeight = m.width * m.rows / (2 * m.pixels);
    let extent = 0;
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const corner = delta.clone().addScaledVector(tangent, side * m.width / 2);
        corner.y += end * halfHeight;
        const depth = corner.dot(direction);
        extent = Math.max(extent, Math.abs(corner.dot(right)) / (depth * camera.aspect), Math.abs(corner.dot(up)) / depth);
      }
    }
    return {
      yaw: Math.atan2(delta.x, -delta.z),
      pitch: -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)),
      zoom: Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / (extent * (id === 'tv' ? 1.22 : 1.14)),
    };
  }

  resetLook(): void {
    this.container.removeAttribute('data-reading');
    this.yaw = this.camera.aspect < .8 ? .125 : 0;
    this.pitch = .045;
    this.setMagnification(1);
    this.positionCamera();
  }

  focusWall(id: Wall): void {
    const frame = this.framing(id, this.camera);
    if (!frame) return;
    this.container.dataset.reading = id;
    this.yaw = frame.yaw;
    this.pitch = frame.pitch;
    this.setMagnification(frame.zoom);
    this.positionCamera();
  }

  private onWheel = (event: WheelEvent): void => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-scroll]') : null;
    if (target && target.scrollHeight > target.clientHeight + 2 && !event.ctrlKey) {
      if ((event.deltaY < 0 && target.scrollTop > 0) || (event.deltaY > 0 && target.scrollTop + target.clientHeight < target.scrollHeight - 1)) return;
    }
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.container.clientHeight : 1);
    this.setMagnification(this.magnification * Math.exp(-THREE.MathUtils.clamp(delta, -450, 450) * .002));
    this.render();
    this.invalidate();
  };

  private setMagnification(value: number): void {
    this.magnification = THREE.MathUtils.clamp(value, 1, 10);
    if (this.magnification === 1) {
      this.camera.clearViewOffset();
      return;
    }
    // Crop the normal view symmetrically, keeping the lens and optical axis fixed.
    const width = this.camera.aspect;
    const cropWidth = width / this.magnification;
    const cropHeight = 1 / this.magnification;
    this.camera.setViewOffset(width, 1, (width - cropWidth) / 2, (1 - cropHeight) / 2, cropWidth, cropHeight);
  }

  positionCamera(): void {
    const direction = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      -Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    this.camera.lookAt(this.camera.position.clone().add(direction));
    this.camera.updateMatrixWorld(true);
    this.render();
    this.invalidate();
  }

  pan(dx: number, dy: number): void {
    this.yaw = THREE.MathUtils.clamp(this.yaw + dx * .005 / this.magnification, -2.25, 1.9);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * .004 / this.magnification, -.91, .8);
    this.positionCamera();
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    const roomFov = 2 * Math.atan(Math.tan(Math.PI / 6) / this.camera.aspect);
    this.camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(roomFov), 74, 81);
    this.camera.updateProjectionMatrix();
    const reading = this.container.dataset.reading as Wall | undefined;
    if (reading) this.focusWall(reading);
    else {
      this.setMagnification(this.magnification);
      this.positionCamera();
    }
  }

  render(): void {
    this.cssCamera.projectionMatrix.copy(this.camera.projectionMatrix);
    this.cssCamera.quaternion.copy(this.camera.quaternion);
    this.cssCamera.position.copy(this.camera.position).multiplyScalar(cssPixelsPerMeter);
    this.cssCamera.updateMatrixWorld();
    this.renderer.render(this.scene, this.cssCamera);
  }

  dispose(): void {
    this.container.removeEventListener('wheel', this.onWheel);
    this.renderer.domElement.remove();
  }
}
