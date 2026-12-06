import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import {
  GeometryLodCache,
  loadPersistedGraphicsSettings,
  resolveRenderConfig,
  savePersistedGraphicsSettings,
  type DeviceRenderCapabilities,
  type GraphicsPresetId,
} from '../graphics';
import { createRock01, type BuiltRock } from '../rocks/Rock01';
import { createRock02 } from '../rocks/Rock02';
import { createRock03 } from '../rocks/Rock03';
import { createRock04 } from '../rocks/Rock04';
import { createRock05 } from '../rocks/Rock05';
import { createRock06 } from '../rocks/Rock06';
import { createRock07 } from '../rocks/Rock07';
import { createRock08 } from '../rocks/Rock08';
import { createRock09 } from '../rocks/Rock09';
import { createRock10 } from '../rocks/Rock10';
import { GraphicsQualityBar } from './GraphicsQualityBar';

export type RockVariantId = '01' | '02' | '03' | '04' | '05' | '06' | '07' | '08' | '09' | '10';
export type RockViewMode = 'ALL' | RockVariantId;

const VIEW_MODES: readonly RockViewMode[] = [
  'ALL',
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
];

interface RockVariantDef {
  id: RockVariantId;
  label: string;
  sizeHint: string;
  gridPos: [number, number]; // [x, z] in meters on the shared 1:1 preview grid
  create: (maxAnisotropy: number) => BuiltRock;
}

/**
 * Two-row preview grid at strict 1:1 world scale:
 * - Front row (z = +2.45m): smaller fist-to-knee rocks (Rock01–Rock05) stay crisp & close
 * - Back row (z = -1.35m): larger waist-to-human-height boulders (Rock06–Rock10) stand clearly behind
 */
const VARIANT_DEFS: readonly RockVariantDef[] = [
  { id: '01', label: 'Rock01', sizeHint: '0.15m', gridPos: [-4.0, 2.45], create: createRock01 },
  { id: '02', label: 'Rock02', sizeHint: '0.25m', gridPos: [-2.0, 2.45], create: createRock02 },
  { id: '03', label: 'Rock03', sizeHint: '0.40m', gridPos: [0.0, 2.45], create: createRock03 },
  { id: '04', label: 'Rock04', sizeHint: '0.55m', gridPos: [2.0, 2.45], create: createRock04 },
  { id: '05', label: 'Rock05', sizeHint: '0.70m', gridPos: [4.0, 2.45], create: createRock05 },
  { id: '06', label: 'Rock06', sizeHint: '0.90m', gridPos: [-5.1, -1.35], create: createRock06 },
  { id: '07', label: 'Rock07', sizeHint: '1.10m', gridPos: [-2.55, -1.35], create: createRock07 },
  { id: '08', label: 'Rock08', sizeHint: '1.35m', gridPos: [0.0, -1.35], create: createRock08 },
  { id: '09', label: 'Rock09', sizeHint: '1.60m', gridPos: [2.65, -1.35], create: createRock09 },
  { id: '10', label: 'Rock10', sizeHint: '2.00m', gridPos: [5.45, -1.35], create: createRock10 },
];

declare global {
  interface Window {
    __ROCK_VIEWER__?: {
      setView: (pos: [number, number, number], target: [number, number, number]) => void;
      resetView: () => void;
      getCamera: () => { pos: number[]; target: number[] };
      setVariant: (mode: RockViewMode) => void;
      getVariant: () => RockViewMode;
      setQuality: (preset: GraphicsPresetId) => void;
      setHdr: (enabled: boolean) => void;
      getInfo: () => {
        mode: RockViewMode;
        variants: {
          id: RockVariantId;
          label: string;
          triangleCount: number;
          drawCalls: number;
          height: number;
          widthX: number;
          widthZ: number;
        }[];
        isSoftwareGl: boolean;
      };
    };
  }
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function probeCapabilities(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): DeviceRenderCapabilities {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const maxTextureSize = renderer.capabilities.maxTextureSize || 2048;
  const maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || maxTextureSize);
  const maxAnisotropy = Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1);

  let supportsHalfFloatRT = false;
  let maxSamplesSdr = 0;
  let maxSamplesHdr = 0;

  if (isWebGL2) {
    const gl2 = gl as WebGL2RenderingContext;
    const rawMaxSamples = Math.min(8, Number(gl2.getParameter(gl2.MAX_SAMPLES) || 0));
    if (rawMaxSamples >= 2) {
      maxSamplesSdr = Math.min(4, rawMaxSamples);
    }
    const hasHalfFloatExt = Boolean(gl.getExtension('EXT_color_buffer_float'));
    if (hasHalfFloatExt) {
      supportsHalfFloatRT = true;
      maxSamplesHdr = maxSamplesSdr;
    }
  }

  return {
    isWebGL2,
    isSoftwareGl,
    isLowEndMobile: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') && maxTextureSize <= 4096,
    devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2.5),
    maxTextureSize,
    maxRenderbufferSize,
    maxAnisotropy,
    maxSamplesSdr,
    maxSamplesHdr,
    supportsHalfFloatRT,
    supportsDisplayHdr: false,
    supportsDisplayP3: false,
  };
}

function createStudioBackdropTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#d8e3e9');
  grad.addColorStop(0.45, '#ccd7de');
  grad.addColorStop(0.75, '#bfc9d1');
  grad.addColorStop(1.0, '#aeb9c2');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function computeCameraPose(
  mode: RockViewMode,
  rocks: BuiltRock[],
  fovDeg: number,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3; minDistance: number; maxDistance: number } {
  const vFovHalf = THREE.MathUtils.degToRad(fovDeg * 0.5);
  const tanV = Math.tan(vFovHalf);
  const tanH = tanV * Math.max(0.35, aspect);

  if (mode === 'ALL') {
    const halfSpanX = 7.05; // covers -5.1m..+5.45m plus Rock10 width & margin
    const halfSpanY = 2.05;
    const distV = (halfSpanY * 1.45) / tanV;
    const distH = (halfSpanX * 1.12) / tanH;
    const distance = Math.max(distV, distH);

    const azimuth = THREE.MathUtils.degToRad(4);
    const elevation = THREE.MathUtils.degToRad(24);
    const target = new THREE.Vector3(0.15, 0.55, 0.45);
    const horiz = distance * Math.cos(elevation);
    const position = new THREE.Vector3(
      target.x + Math.sin(azimuth) * horiz,
      target.y + distance * Math.sin(elevation),
      target.z + Math.cos(azimuth) * horiz,
    );
    return { position, target, minDistance: 2.2, maxDistance: 48 };
  }

  const idx = Math.max(0, VARIANT_DEFS.findIndex((v) => v.id === mode));
  const active = rocks[idx];
  const b = active.actualBounds;
  const radius = Math.max(0.12, Math.hypot(b.widthX * 0.5, b.height * 0.5, b.widthZ * 0.5));
  const distV = (b.height * 0.5 * 1.9) / tanV;
  const distH = (Math.max(b.widthX, b.widthZ) * 0.5 * 1.85) / tanH;
  const distance = Math.max(distV, distH, radius * 2.5);

  const azimuth = THREE.MathUtils.degToRad(32);
  const elevation = THREE.MathUtils.degToRad(20);
  const target = new THREE.Vector3(0, b.height * 0.46, 0);
  const horiz = distance * Math.cos(elevation);
  const position = new THREE.Vector3(
    target.x + Math.sin(azimuth) * horiz,
    target.y + distance * Math.sin(elevation),
    target.z + Math.cos(azimuth) * horiz,
  );

  return {
    position,
    target,
    minDistance: Math.max(0.18, radius * 1.15),
    maxDistance: Math.max(12, radius * 18),
  };
}

interface ViewportEngineHandle {
  applySettings: (preset: GraphicsPresetId, hdrEnabled: boolean) => void;
  applyViewMode: (mode: RockViewMode) => void;
}

/**
 * Interactive same-screen 3D preview of all ten procedural WILD RISE rock models
 * (Rock01 at ~0.15m up to Rock10 at ~2.00m), preserving true 1:1 relative scale,
 * clear labels, and centralized 'rock' LOD switching across SD–UHD presets.
 */
export function RockViewport() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const engineRef = useRef<ViewportEngineHandle | null>(null);

  const initialSaved = useRef(loadPersistedGraphicsSettings());
  const [viewMode, setViewMode] = useState<RockViewMode>('ALL');
  const [preset, setPreset] = useState<GraphicsPresetId>(initialSaved.current.preset);
  const [hdrEnabled, setHdrEnabled] = useState<boolean>(initialSaved.current.hdrEnabled);

  const settingsRef = useRef<{
    viewMode: RockViewMode;
    preset: GraphicsPresetId;
    hdrEnabled: boolean;
  }>({
    viewMode: 'ALL',
    preset: initialSaved.current.preset,
    hdrEnabled: initialSaved.current.hdrEnabled,
  });

  const handleSelectViewMode = useCallback((nextMode: RockViewMode) => {
    settingsRef.current.viewMode = nextMode;
    setViewMode(nextMode);
    engineRef.current?.applyViewMode(nextMode);
  }, []);

  const handleSelectPreset = useCallback((nextPreset: GraphicsPresetId) => {
    settingsRef.current.preset = nextPreset;
    setPreset(nextPreset);
    savePersistedGraphicsSettings({
      preset: nextPreset,
      hdrEnabled: settingsRef.current.hdrEnabled,
      autoMode: false,
    });
    engineRef.current?.applySettings(nextPreset, settingsRef.current.hdrEnabled);
  }, []);

  const handleToggleHdr = useCallback(() => {
    const nextHdr = !settingsRef.current.hdrEnabled;
    settingsRef.current.hdrEnabled = nextHdr;
    setHdrEnabled(nextHdr);
    savePersistedGraphicsSettings({
      preset: settingsRef.current.preset,
      hdrEnabled: nextHdr,
      autoMode: false,
    });
    engineRef.current?.applySettings(settingsRef.current.preset, nextHdr);
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    const root = rootRef.current;
    if (!mount || !root) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, mount.clientWidth || window.innerWidth);
    const height = Math.max(1, mount.clientHeight || window.innerHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setSize(width, height, false);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.setAttribute('data-testid', 'rock-canvas');

    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const backdropTexture = createStudioBackdropTexture();
    scene.background = backdropTexture;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.28;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const rocks: BuiltRock[] = VARIANT_DEFS.map((def) => def.create(maxAniso));
    const lodCache = new GeometryLodCache();
    const lodSets = rocks.map((rock, idx) =>
      lodCache.getOrBuild(VARIANT_DEFS[idx].label, 'rock', rock.meshes.rock.geometry),
    );
    for (const rock of rocks) {
      scene.add(rock.group);
    }

    // Matte studio shadow-catcher ground plane at y = 0 so every rock sits cleanly grounded
    const groundGeo = new THREE.PlaneGeometry(36, 26);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.ShadowMaterial({ opacity: 0.18 });
    const groundPlane = new THREE.Mesh(groundGeo, groundMat);
    groundPlane.position.set(0, 0, 0.5);
    groundPlane.receiveShadow = true;
    scene.add(groundPlane);

    // Outdoor daylight 3-point lighting rig tailored for stony facets & crevices
    const hemiLight = new THREE.HemisphereLight('#d6e5f0', '#6a655c', 1.18);
    hemiLight.position.set(0, 20, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff2dc', 2.45);
    keyLight.position.set(9, 14, 10);
    keyLight.target.position.set(0, 0.6, 0.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.015;
    keyLight.shadow.radius = 1.5;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight('#a7c4d8', 0.68);
    fillLight.position.set(-10, 6, -5);
    fillLight.target.position.set(0, 0.5, 0.4);
    scene.add(fillLight);
    scene.add(fillLight.target);

    const rimLight = new THREE.DirectionalLight('#eef2eb', 0.48);
    rimLight.position.set(-4, 9, -12);
    rimLight.target.position.set(0, 0.8, 0.2);
    scene.add(rimLight);
    scene.add(rimLight.target);

    const fov = 34;
    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.05, 160);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.78;
    controls.zoomSpeed = 1.05;
    controls.panSpeed = 0.75;
    controls.minDistance = 0.22;
    controls.maxDistance = 48;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI * 0.495;

    const caps = probeCapabilities(renderer, isSoftwareGl);

    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let fxaaPass: ShaderPass | null = null;
    let activeUseComposer = false;
    let shadowMode: 'all' | 'single' = 'all';
    let vpWidth = width;
    let vpHeight = height;

    const updateShadowFrustum = () => {
      const cam = keyLight.shadow.camera;
      if (shadowMode === 'all') {
        cam.left = -9.5;
        cam.right = 9.5;
        cam.top = 6.2;
        cam.bottom = -6.2;
        cam.near = 2;
        cam.far = 36;
      } else {
        cam.left = -3.2;
        cam.right = 3.2;
        cam.top = 3.2;
        cam.bottom = -3.2;
        cam.near = 2;
        cam.far = 32;
      }
      cam.updateProjectionMatrix();
    };

    const rebuildComposer = (
      w: number,
      h: number,
      pixelRatio: number,
      samples: number,
      halfFloat: boolean,
      bloomOn: boolean,
      fxaaOn: boolean,
    ) => {
      composer?.dispose();
      composer = null;
      bloomPass = null;
      fxaaPass = null;

      const rt = new THREE.WebGLRenderTarget(
        Math.max(1, Math.round(w * pixelRatio)),
        Math.max(1, Math.round(h * pixelRatio)),
        {
          type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          samples,
        },
      );

      composer = new EffectComposer(renderer, rt);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);

      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      if (bloomOn) {
        bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.12, 0.38, 0.95);
        composer.addPass(bloomPass);
      }

      composer.addPass(new OutputPass());

      if (fxaaOn) {
        fxaaPass = new ShaderPass(FXAAShader);
        const invW = 1 / Math.max(1, Math.round(w * pixelRatio));
        const invH = 1 / Math.max(1, Math.round(h * pixelRatio));
        fxaaPass.uniforms.resolution.value.set(invW, invH);
        composer.addPass(fxaaPass);
      }
    };

    const applyRenderSettings = (nextPreset: GraphicsPresetId, nextHdr: boolean) => {
      const cfg = resolveRenderConfig(nextPreset, nextHdr, vpWidth, vpHeight, caps);

      renderer.setPixelRatio(cfg.effectivePixelRatio);
      renderer.setSize(vpWidth, vpHeight, false);
      renderer.toneMapping =
        cfg.toneMapping === 'aces-filmic' ? THREE.ACESFilmicToneMapping : THREE.NeutralToneMapping;
      renderer.toneMappingExposure = cfg.toneMappingExposure;

      renderer.shadowMap.enabled = cfg.shadowsEnabled;
      renderer.shadowMap.type =
        cfg.shadowAlgorithm === 'pcf-soft' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

      keyLight.castShadow = cfg.shadowsEnabled;
      if (cfg.shadowsEnabled && cfg.shadowMapSize > 0) {
        if (keyLight.shadow.mapSize.x !== cfg.shadowMapSize) {
          keyLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
          keyLight.shadow.map?.dispose();
          keyLight.shadow.map = null;
        }
        keyLight.shadow.bias = -0.00035;
        keyLight.shadow.normalBias = 0.014;
        keyLight.shadow.radius = cfg.shadowRadius;
        updateShadowFrustum();
      }

      keyLight.intensity = cfg.keyLightIntensity;
      hemiLight.intensity = cfg.hemiLightIntensity;
      fillLight.intensity = cfg.fillLightIntensity;
      rimLight.intensity = cfg.rimLightIntensity;
      scene.environmentIntensity = cfg.environmentIntensity;
      groundPlane.visible = cfg.shadowsEnabled;

      for (let i = 0; i < rocks.length; i++) {
        const rock = rocks[i];
        const targetGeo = lodSets[i][nextPreset];
        if (rock.meshes.rock.geometry !== targetGeo) {
          rock.meshes.rock.geometry = targetGeo;
        }
        rock.materials.stone.normalScale.set(
          cfg.barkNormalEnabled ? Math.max(0.55, cfg.barkNormalScale) : 0,
          cfg.barkNormalEnabled ? Math.max(0.55, cfg.barkNormalScale) : 0,
        );
        rock.materials.stone.envMapIntensity = cfg.hdrActive ? 0.36 : 0.28;
        rock.meshes.rock.castShadow = cfg.shadowsEnabled;
        rock.meshes.rock.receiveShadow = cfg.shadowsEnabled;
      }

      activeUseComposer = cfg.useComposer;
      if (activeUseComposer) {
        rebuildComposer(
          vpWidth,
          vpHeight,
          cfg.effectivePixelRatio,
          cfg.msaaSamples,
          cfg.usingHalfFloatBuffer,
          cfg.bloomEnabled,
          cfg.fxaaEnabled,
        );
        if (bloomPass) {
          bloomPass.strength = cfg.bloomStrength * 0.85;
          bloomPass.radius = cfg.bloomRadius;
          bloomPass.threshold = cfg.bloomThreshold;
        }
      } else {
        composer?.dispose();
        composer = null;
        bloomPass = null;
        fxaaPass = null;
      }

      root.setAttribute('data-quality', cfg.preset);
      root.setAttribute('data-hdr', cfg.hdrActive ? 'on' : 'off');
      root.setAttribute('data-shadows', cfg.shadowsEnabled ? 'on' : 'off');
    };

    const drawFrame = () => {
      if (activeUseComposer && composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    const _proj = new THREE.Vector3();
    const updateProjectedLabels = () => {
      const mode = settingsRef.current.viewMode;
      const vw = Math.max(1, mount.clientWidth || window.innerWidth);
      const vh = Math.max(1, mount.clientHeight || window.innerHeight);

      camera.updateMatrixWorld();
      for (let i = 0; i < VARIANT_DEFS.length; i++) {
        const el = labelRefs.current[i];
        if (!el) continue;
        if (mode !== 'ALL') {
          el.style.opacity = '0';
          continue;
        }
        const [rx, rz] = VARIANT_DEFS[i].gridPos;
        const frontOffset = Math.max(0.24, rocks[i].actualBounds.widthZ * 0.54 + 0.14);
        _proj.set(rx, 0, rz + frontOffset).project(camera);
        if (_proj.z < -1 || _proj.z > 1) {
          el.style.opacity = '0';
          continue;
        }
        const sx = (_proj.x * 0.5 + 0.5) * vw;
        const sy = (-_proj.y * 0.5 + 0.5) * vh;
        if (sx < 22 || sx > vw - 22 || sy < 64 || sy > vh - 66) {
          el.style.opacity = '0';
          continue;
        }
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, 0)`;
        el.style.opacity = '1';
      }
    };

    let userHasOrbited = false;

    const layoutAndFrame = (mode: RockViewMode, recenterCamera: boolean) => {
      for (let i = 0; i < rocks.length; i++) {
        const def = VARIANT_DEFS[i];
        const rock = rocks[i];
        if (mode === 'ALL') {
          rock.group.visible = true;
          rock.group.position.set(def.gridPos[0], 0, def.gridPos[1]);
        } else {
          rock.group.visible = def.id === mode;
          rock.group.position.set(0, 0, 0);
        }
      }
      shadowMode = mode === 'ALL' ? 'all' : 'single';
      updateShadowFrustum();
      root.setAttribute('data-variant', mode);

      if (recenterCamera) {
        userHasOrbited = false;
        const w = Math.max(1, mount.clientWidth || window.innerWidth);
        const h = Math.max(1, mount.clientHeight || window.innerHeight);
        const pose = computeCameraPose(mode, rocks, fov, w / h);
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
        controls.minDistance = pose.minDistance;
        controls.maxDistance = pose.maxDistance;
        controls.update();
      }
    };

    layoutAndFrame(settingsRef.current.viewMode, true);
    applyRenderSettings(settingsRef.current.preset, settingsRef.current.hdrEnabled);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let timeoutId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let dampingFramesRemaining = 0;
    let pendingSettings: { preset: GraphicsPresetId; hdr: boolean } | null = null;
    let pendingViewMode: RockViewMode | null = null;
    let pendingResize: { width: number; height: number } | null = null;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync !== 'function') {
        timeoutId = window.setTimeout(cb, 25);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 25);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        if (pendingResize) {
          const r = pendingResize;
          pendingResize = null;
          vpWidth = r.width;
          vpHeight = r.height;
          camera.aspect = r.width / r.height;
          camera.updateProjectionMatrix();
          applyRenderSettings(settingsRef.current.preset, settingsRef.current.hdrEnabled);
          if (!userHasOrbited && !pendingViewMode) {
            const pose = computeCameraPose(
              settingsRef.current.viewMode,
              rocks,
              fov,
              r.width / r.height,
            );
            camera.position.copy(pose.position);
            controls.target.copy(pose.target);
            controls.minDistance = pose.minDistance;
            controls.maxDistance = pose.maxDistance;
            controls.update();
          }
        }
        if (pendingViewMode) {
          const m = pendingViewMode;
          pendingViewMode = null;
          layoutAndFrame(m, true);
        }
        if (pendingSettings) {
          const s = pendingSettings;
          pendingSettings = null;
          applyRenderSettings(s.preset, s.hdr);
        }

        const moved = controls.update();
        drawFrame();
        updateProjectedLabels();
        root?.setAttribute('data-ready', 'true');

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (!isSoftwareGl && (moved || dampingFramesRemaining > 0)) {
            if (dampingFramesRemaining > 0) dampingFramesRemaining--;
            requestRender();
          } else if (renderDirty || pendingSettings || pendingViewMode || pendingResize) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    engineRef.current = {
      applySettings: (nextPreset, nextHdr) => {
        if (disposed) return;
        pendingSettings = { preset: nextPreset, hdr: nextHdr };
        requestRender();
      },
      applyViewMode: (nextMode) => {
        if (disposed) return;
        pendingViewMode = nextMode;
        requestRender();
      },
    };

    const onControlStart = () => {
      userHasOrbited = true;
      renderer.domElement.style.cursor = 'grabbing';
      dampingFramesRemaining = 45;
      requestRender();
    };
    const onControlEnd = () => {
      renderer.domElement.style.cursor = 'grab';
      dampingFramesRemaining = 45;
      requestRender();
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    const onResize = () => {
      const w = Math.max(1, mount.clientWidth || window.innerWidth);
      const h = Math.max(1, mount.clientHeight || window.innerHeight);
      pendingResize = { width: w, height: h };
      requestRender();
    };
    window.addEventListener('resize', onResize);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(frameId);
      clearTimeout(timeoutId);
      renderBusy = false;
    };
    const onContextRestored = () => {
      pendingSettings = {
        preset: settingsRef.current.preset,
        hdr: settingsRef.current.hdrEnabled,
      };
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const onDblClick = () => {
      layoutAndFrame(settingsRef.current.viewMode, true);
      requestRender();
    };
    renderer.domElement.addEventListener('dblclick', onDblClick);

    window.__ROCK_VIEWER__ = {
      setView: (pos, target) => {
        camera.position.set(pos[0], pos[1], pos[2]);
        controls.target.set(target[0], target[1], target[2]);
        controls.update();
        drawFrame();
        updateProjectedLabels();
      },
      resetView: () => {
        layoutAndFrame(settingsRef.current.viewMode, true);
        drawFrame();
        updateProjectedLabels();
      },
      getCamera: () => ({
        pos: [
          Number(camera.position.x.toFixed(2)),
          Number(camera.position.y.toFixed(2)),
          Number(camera.position.z.toFixed(2)),
        ],
        target: [
          Number(controls.target.x.toFixed(2)),
          Number(controls.target.y.toFixed(2)),
          Number(controls.target.z.toFixed(2)),
        ],
      }),
      setVariant: (nextMode) => {
        pendingViewMode = null;
        settingsRef.current.viewMode = nextMode;
        setViewMode(nextMode);
        layoutAndFrame(nextMode, true);
        drawFrame();
        updateProjectedLabels();
      },
      getVariant: () => settingsRef.current.viewMode,
      setQuality: (nextPreset) => {
        pendingSettings = null;
        settingsRef.current.preset = nextPreset;
        setPreset(nextPreset);
        savePersistedGraphicsSettings({
          preset: nextPreset,
          hdrEnabled: settingsRef.current.hdrEnabled,
          autoMode: false,
        });
        applyRenderSettings(nextPreset, settingsRef.current.hdrEnabled);
        drawFrame();
      },
      setHdr: (nextHdr) => {
        pendingSettings = null;
        settingsRef.current.hdrEnabled = nextHdr;
        setHdrEnabled(nextHdr);
        savePersistedGraphicsSettings({
          preset: settingsRef.current.preset,
          hdrEnabled: nextHdr,
          autoMode: false,
        });
        applyRenderSettings(settingsRef.current.preset, nextHdr);
        drawFrame();
      },
      getInfo: () => ({
        mode: settingsRef.current.viewMode,
        variants: rocks.map((r, i) => ({
          id: VARIANT_DEFS[i].id,
          label: VARIANT_DEFS[i].label,
          triangleCount: r.triangleCount,
          drawCalls: r.drawCalls,
          height: r.actualBounds.height,
          widthX: r.actualBounds.widthX,
          widthZ: r.actualBounds.widthZ,
        })),
        isSoftwareGl,
      }),
    };

    requestRender();

    return () => {
      disposed = true;
      engineRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(timeoutId);
      delete window.__ROCK_VIEWER__;
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      composer?.dispose();
      lodCache.dispose();
      for (const r of rocks) r.dispose();
      groundGeo.dispose();
      groundMat.dispose();
      backdropTexture.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={rootRef}
      data-testid="rock-viewport"
      className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#c8d2d9]"
    >
      <div ref={canvasMountRef} className="w-full h-full" />

      {/* Quiet world-projected labels beneath all 10 rocks in ALL grid preview mode */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[5] overflow-hidden select-none"
      >
        {VARIANT_DEFS.map((v, i) => (
          <div
            key={v.id}
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            className="fixed top-0 left-0 flex flex-col items-center opacity-0 transition-opacity duration-150 tabular-nums"
          >
            <span className="text-[11px] font-semibold tracking-[0.04em] text-[#17232b] leading-tight">
              {v.label}
            </span>
            <span className="text-[10px] font-medium text-[#374852]/85 leading-tight">
              {v.sizeHint}
            </span>
          </div>
        ))}
      </div>

      {/* Compact single-row floating variant selector: ALL | 01 | 02 | ... | 10 */}
      <div
        data-testid="rock-variant-bar"
        className="pointer-events-auto fixed top-4 left-1/2 z-10 -translate-x-1/2 max-w-[calc(100vw-16px)] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden select-none"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          role="group"
          aria-label="Rock model preview selector"
          className="flex flex-nowrap items-center whitespace-nowrap rounded-lg border border-white/15 bg-[#161f25]/[0.88] p-1 shadow-[0_8px_24px_rgba(12,20,26,0.22)]"
        >
          {VIEW_MODES.map((mode, idx) => {
            const active = viewMode === mode;
            const prevActive = idx > 0 && VIEW_MODES[idx - 1] === viewMode;
            const isAfterAll = idx === 1;
            const showDivider = idx > 0 && !active && !prevActive;

            return (
              <div key={mode} className="flex flex-nowrap items-center shrink-0">
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className={`shrink-0 transition-opacity duration-150 ${
                      isAfterAll
                        ? 'mx-1 h-4 w-px bg-white/22 opacity-100'
                        : `h-3 w-px ${showDivider ? 'bg-white/20 opacity-100' : 'opacity-0'}`
                    }`}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={mode === 'ALL' ? 'All ten rocks' : `Rock${mode}`}
                  onClick={() => handleSelectViewMode(mode)}
                  className={`shrink-0 whitespace-nowrap rounded-[5px] px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs leading-none tracking-wide transition-colors duration-150 cursor-pointer tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#e2a93b] ${
                    active
                      ? 'bg-[#f2f6f3] text-[#132118] font-semibold shadow-xs'
                      : 'text-[#d8e1e6] font-medium hover:text-white hover:bg-white/10'
                  }`}
                >
                  {mode === 'ALL' ? 'ALL' : mode}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact single-row Graphics Quality preset bar + independent HDR ON/OFF toggle */}
      <GraphicsQualityBar
        preset={preset}
        hdrEnabled={hdrEnabled}
        onSelectPreset={handleSelectPreset}
        onToggleHdr={handleToggleHdr}
      />
    </div>
  );
}
