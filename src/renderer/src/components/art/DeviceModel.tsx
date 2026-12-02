// Real-time 3D device models (three.js). The models themselves live in ./models (procedural, original:
// no vendor meshes, photos or logos; or a pack's own .glb). This component owns the renderer, camera,
// lights, floor shadow and glow, and the animation loop: lighting elements follow the device's lighting
// settings live (colour, effect, per-key and zone colours). Drag to rotate. Falls back to the SVG art
// without WebGL.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { DeviceCategory, Model3D } from '../../../../shared/types';
import { t } from '../../i18n';
import { api } from '../../api';
import { DeviceArt, normalizeArtKind } from './DeviceArt';
import type { KeySpec } from './keyboard-layout';
import { zoneColor } from './keyboard-sizes';
import { BUNDLED_VIEW, buildModel, bundledGlb, glbModel, type ModelResult } from './models';

interface Props {
  kind: string;
  /** Per-product shape parameters (device.json "model"). */
  shape?: Model3D;
  /** Keyboard board to model (detected form factor). */
  keys?: KeySpec[];
  /** Needed to fetch a pack's own .glb (shape.file). */
  deviceId?: string;
  category?: DeviceCategory;
  /** Lighting colour (#rrggbb or a CSS variable such as var(--accent)). */
  glow?: string;
  /** Key colours by key id (per-key lighting) or by zone id (zone lighting). */
  zoneColors?: Record<string, string>;
  /** Lighting effect value from the device settings (off, static, breathing, spectrum, wave, ...). */
  effect?: string;
  dim?: boolean;
  className?: string;
  label?: string;
}

/** A pack's own model, served read-only by the main process from the pack folder. */
async function fetchGlb(deviceId: string): Promise<ArrayBuffer | null> {
  try {
    const bytes = await api.invoke('devices:modelFile', deviceId);
    return bytes ? bytes.slice().buffer : null;
  } catch { return null; }
}

/** Bytes of a base64 data URL (bundled models), without fetch: the page's CSP does not allow data: connections. */
function dataUrlBytes(url: string): ArrayBuffer | null {
  try {
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  } catch { return null; }
}

function resolveColor(c: string | undefined, el: HTMLElement): THREE.Color {
  let v = (c ?? 'var(--accent)').trim();
  const m = /^var\((--[\w-]+)\)$/.exec(v);
  if (m) v = getComputedStyle(el).getPropertyValue(m[1]).trim() || '#ff4d6d';
  try { return new THREE.Color(v); } catch { return new THREE.Color('#ff4d6d'); }
}

function radialTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

function webglAvailable(): boolean {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const mesh = x as THREE.Mesh;
    mesh.geometry?.dispose?.();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}

export function DeviceModel({ kind, shape, keys, deviceId, category, glow, zoneColors, effect, dim, className, label }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(() => !webglAvailable());
  const live = useRef({ glow, zoneColors, effect, dim });
  live.current = { glow, zoneColors, effect, dim };
  const k = normalizeArtKind(kind);
  const shapeKey = JSON.stringify(shape ?? null);
  const keysKey = keys ? `${keys.length}:${keys.map((x) => x.id).join(',').length}:${Math.max(...keys.map((x) => x.x + x.w))}` : '';

  useEffect(() => {
    const el = host.current;
    if (!el || failed) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    } catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.5;

    const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 400);
    // Lights follow the camera's azimuth so every model gets the same studio look: key from the upper
    // left of the view, a cool rim from behind, a soft hemisphere fill.
    const rig = new THREE.Group();
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(-9, 15, 11);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -14; key.shadow.camera.right = 14; key.shadow.camera.top = 14; key.shadow.camera.bottom = -14;
    key.shadow.radius = 7;
    key.shadow.bias = -0.0005;
    rig.add(key);
    const rim = new THREE.DirectionalLight(0x8fb0ff, 1.5);
    rim.position.set(10, 7, -13);
    rig.add(rim);
    scene.add(rig);
    scene.add(new THREE.HemisphereLight(0x8a96b8, 0x08090d, 0.4));

    const fill = new THREE.PointLight(0xffffff, 30, 30, 2);
    scene.add(fill);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.45 }));
    shadow.rotation.x = -Math.PI / 2; shadow.receiveShadow = true;
    scene.add(shadow);
    const floorGlow = new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const glowDisc = new THREE.Mesh(new THREE.PlaneGeometry(22, 14), floorGlow);
    glowDisc.rotation.x = -Math.PI / 2; glowDisc.position.y = 0.01;
    scene.add(glowDisc);

    let model: ModelResult = buildModel(k, shape, keys);
    let disposed = false;
    const target = new THREE.Vector3();
    let radius = 6;
    let elevation = 0.4;
    const place = (m: ModelResult) => {
      scene.add(m.root);
      const box = new THREE.Box3().setFromObject(m.root);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      radius = sphere.radius;
      target.copy(sphere.center);
      target.y = Math.max(box.min.y + (box.max.y - box.min.y) * 0.42, 0);
      elevation = m.view.elevation;
      rig.rotation.y = m.view.azimuth;
      fill.position.set(Math.sin(m.view.azimuth) * radius * 0.8, Math.max(1, box.max.y * 0.35), Math.cos(m.view.azimuth) * radius * 0.8);
      glowDisc.scale.setScalar(Math.max(0.7, radius / 7.5));
    };
    place(model);
    // A pack's own glb (or the bundled Blender model of a mouse style) replaces the procedural model once loaded.
    const styleGlb = bundledGlb(k, shape);
    const glbSource = shape?.file && deviceId ? fetchGlb(deviceId)
      : styleGlb ? styleGlb().then((m) => dataUrlBytes(m.default)).catch(() => null) : null;
    const glbView = !shape?.file && styleGlb ? BUNDLED_VIEW[category ?? 'mouse'] : undefined;
    // 4) readiness for tooling (gallery capture): the final model is in place.
    const markReady = () => { el.dataset.modelReady = '1'; };
    el.dataset.modelReady = glbSource ? '0' : '1';
    if (glbSource) {
      void glbSource.then(async (buf) => {
        if (!buf || disposed) { markReady(); return; }
        try {
          const next = await glbModel(buf, category ?? 'mouse', glbView);
          if (disposed) { disposeTree(next.root); return; }
          scene.remove(model.root);
          disposeTree(model.root);
          model = next;
          place(model);
          resize();
        } catch { /* keep the procedural model */ }
        markReady();
      });
    }

    // Drag to rotate (vertical drag changes the elevation a little); the idle sway resumes after release.
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let dragX = 0, dragY = 0, dragging = false, lastX = 0, lastY = 0, idleAt = 0;
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY; el.setPointerCapture(e.pointerId); el.classList.add('grabbing'); };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      dragX += (e.clientX - lastX) * 0.01;
      dragY = Math.max(-0.35, Math.min(0.5, dragY + (e.clientY - lastY) * 0.005));
      lastX = e.clientX; lastY = e.clientY;
    };
    const up = () => { dragging = false; idleAt = performance.now() + 2500; el.classList.remove('grabbing'); };
    const keyNudge = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { dragX -= 0.25; idleAt = performance.now() + 2500; e.preventDefault(); }
      if (e.key === 'ArrowRight') { dragX += 0.25; idleAt = performance.now() + 2500; e.preventDefault(); }
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', keyNudge);

    let aspect = 1;
    const frameCamera = () => {
      const el2 = elevation + dragY;
      const vfov = THREE.MathUtils.degToRad(camera.fov);
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
      const fit = Math.min(vfov, hfov);
      const dist = (radius / Math.sin(fit / 2)) / (model.view.fill ?? 0.9);
      const az = model.view.azimuth;
      camera.position.set(target.x + Math.sin(az) * Math.cos(el2) * dist, target.y + Math.sin(el2) * dist, target.z + Math.cos(az) * Math.cos(el2) * dist);
      camera.lookAt(target);
    };
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      aspect = w / h;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      frameCamera();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Pause while scrolled out of view.
    let visible = true;
    const io = new IntersectionObserver((entries) => { visible = entries.some((x) => x.isIntersecting); });
    io.observe(el);

    const tmp = new THREE.Color();
    const keyColor = new THREE.Color();
    let raf = 0;
    const start = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (document.hidden || !visible) return;
      const time = (now - start) / 1000;
      const { glow: g, zoneColors: zc, effect: fx, dim: dm } = live.current;
      const base = resolveColor(g, el);
      const anim = !reduce;
      let level = dm || fx === 'off' ? 0.06 : 1;
      if (anim && fx === 'breathing' && !dm) level = 0.15 + 0.85 * (0.5 + 0.5 * Math.sin(time * 2.2));
      const hue = (offset = 0) => tmp.setHSL((((time * 0.08) + offset) % 1 + 1) % 1, 0.9, 0.55);
      const cycling = anim && (fx === 'spectrum' || fx === 'wave' || fx === 'random' || fx === 'audioMeter');
      const single = cycling ? hue().clone() : base.clone();
      for (const m of model.lights) { m.emissive.copy(single); m.emissiveIntensity = 2.2 * level; }
      if (model.zoneLights) {
        for (const [zone, mats] of Object.entries(model.zoneLights)) {
          const zc2 = !cycling ? zoneColor(zc, zone) : undefined;
          const c = zc2 ? resolveColor(zc2, el) : single;
          for (const m of mats) { m.emissive.copy(c); m.emissiveIntensity = 2.2 * level; }
        }
      }
      if (model.keys) {
        const { mesh, specs, width } = model.keys;
        specs.forEach((s, i) => {
          if (anim && (fx === 'wave' || fx === 'spectrum')) keyColor.copy(hue(fx === 'wave' ? -s.x / width * 0.6 : 0));
          else {
            // Per-key colours (key ids) win over zone colours, which win over the effect colour.
            const kc = zc?.[s.id] ?? zoneColor(zc, s.zone);
            if (kc) keyColor.copy(resolveColor(kc, el)); else keyColor.copy(base);
          }
          mesh.setColorAt(i, keyColor.multiplyScalar(level));
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      fill.color.set(0xffffff); fill.intensity = 16;
      floorGlow.color.copy(single).multiplyScalar((model.floorGlow ?? 0.6) * level + 0.04);
      const sway = anim && !dragging && now > idleAt ? Math.sin(time * 0.35) * (model.sway ?? 0.22) : 0;
      if (!dragging && now > idleAt) { dragX *= 0.96; dragY *= 0.97; }
      model.root.rotation.y = sway + dragX;
      frameCamera();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('keydown', keyNudge);
      disposeTree(scene);
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [k, failed, shapeKey, keysKey, deviceId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <DeviceArt kind={kind} glow={glow} zoneColors={zoneColors} dim={dim} className={className} />;
  return (
    <div ref={host} className={`device-model ${className ?? ''}`} role="img" tabIndex={0}
      aria-label={label ?? t('stage.model')} title={t('stage.drag')} />
  );
}
