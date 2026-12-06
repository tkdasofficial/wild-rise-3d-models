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
  createCoconutTree01,
  type BuiltCoconutTree,
} from '../coconut/CoconutTree01';
import { createCoconutTree02 } from '../coconut/CoconutTree02';
import { createCoconutTree03 } from '../coconut/CoconutTree03';
import { createCoconutTree04 } from '../coconut/CoconutTree04';
import { createCoconutTree05 } from '../coconut/CoconutTree05';
import {
  loadPersistedGraphicsSettings,
  resolveRenderConfig,
  savePersistedGraphicsSettings,
  type DeviceRenderCapabilities,
  type GraphicsPresetId,
} from '../graphics';
import { GraphicsQualityBar } from './GraphicsQualityBar';

export type CoconutVariantId = '01' | '02' | '03' | '04' | '05';
export type CoconutViewMode = 'ALL' | CoconutVariantId;

const VIEW_MODES: readonly CoconutViewMode[] = ['ALL', '01', '02', '03', '04', '05'];
const VARIANT_DEFS: readonly {
  id: CoconutVariantId;
  label: string;
  create: (maxAnisotropy: number) => BuiltCoconutTree;
}[] = [
  { id: '01', label: 'CoconutTree01', create: createCoconutTree01 },
  { id: '02', label: 'CoconutTree02', create: createCoconutTree02 },
  { id: '03', label: 'CoconutTree03', create: createCoconutTree03 },
  { id: '04', label: 'CoconutTree04', create: createCoconutTree04 },
  { id: '05', label: 'CoconutTree05', create: createCoconutTree05 },
];

const LINEUP_SPACING = 12.2;

declare global {
  interface Window {
    __COCONUT_VIEWER__?: {
      setView: (pos: [number, number, number], target: [number, number, number]) => void;
      resetView: () => void;
      getCamera: () => { pos: number[]; target: number[] };
      setVariant: (mode: CoconutViewMode) => void;
      getVariant: () => CoconutViewMode;
      setQuality: (preset: GraphicsPresetId) => void;
      setHdr: (enabled: boolean) => void;
      getInfo: () => {
        mode: CoconutViewMode;
        variants: {
          id: CoconutVariantId;
          label: string;
          triangleCount: number;
          drawCalls: number;
          height: number;
          frondCount: number;
          coconutCount: number;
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

function computeTreeBoxCenter(tree: BuiltCoconutTree): THREE.Vector3 {
  tree.group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(tree.group);
  const center = new THREE.Vector3();
  box.getCenter(center);
  return center;
}

function computeCameraPose(
  mode: CoconutViewMode,
  trees: BuiltCoconutTree[],
  fovDeg: number,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const vFovHalf = THREE.MathUtils.degToRad(fovDeg * 0.5);
  const tanV = Math.tan(vFovHalf);
  const tanH = tanV * Math.max(0.35, aspect);

  if (mode === 'ALL') {
    const maxH = Math.max(...trees.map((t) => t.actualBounds.maxY));
    const halfSpanX = (trees.length - 1) * LINEUP_SPACING * 0.5 + 5.8;
    const halfH = maxH * 0.5;

    const padV = 1.32;
    const padH = 1.14;
    const distV = (halfH * padV) / tanV;
    const distH = (halfSpanX * padH) / tanH;
    const distance = Math.max(distV, distH);

    const elevation = THREE.MathUtils.degToRad(4.0);
    const centerY = halfH - 0.25;
    const target = new THREE.Vector3(0.5, centerY, 0);
    const position = new THREE.Vector3(
      0.5,
      centerY + distance * Math.sin(elevation),
      distance * Math.cos(elevation),
    );
    return { position, target };
  }

  const idx = Math.max(0, VARIANT_DEFS.findIndex((v) => v.id === mode));
  const active = trees[idx];
  const bounds = active.actualBounds;
  const center = computeTreeBoxCenter(active);
  const halfH = bounds.height * 0.5;
  const halfW = Math.max(bounds.widthX, bounds.widthZ) * 0.5;

  const padV = 1.28;
  const padH = 1.28;
  const distV = (halfH * padV) / tanV;
  const distH = (halfW * padH) / tanH;
  const distance = Math.max(distV, distH);

  const azimuth = THREE.MathUtils.degToRad(28);
  const elevation = THREE.MathUtils.degToRad(6.0);
  const target = new THREE.Vector3(center.x, center.y - 0.35, center.z);

  const horiz = distance * Math.cos(elevation);
  const position = new THREE.Vector3(
    target.x + Math.sin(azimuth) * horiz,
    target.y + distance * Math.sin(elevation),
    target.z + Math.cos(azimuth) * horiz,
  );

  return { position, target };
}

interface ViewportEngineHandle {
  applySettings: (preset: GraphicsPresetId, hdrEnabled: boolean) => void;
  applyViewMode: (mode: CoconutViewMode) => void;
}

/**
 * Interactive 3D Coconut Tree preview supporting both the full side-by-side lineup
 * of all five variants (CoconutTree01–CoconutTree05) and isolated single-tree inspection.
 */
export function CoconutTreeViewport() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const engineRef = useRef<ViewportEngineHandle | null>(null);

  const initialSaved = useRef(loadPersistedGraphicsSettings());
  const [viewMode, setViewMode] = useState<CoconutViewMode>('ALL');
  const [preset, setPreset] = useState<GraphicsPresetId>(initialSaved.current.preset);
  const [hdrEnabled, setHdrEnabled] = useState<boolean>(initialSaved.current.hdrEnabled);

  const settingsRef = useRef<{
    viewMode: CoconutViewMode;
    preset: GraphicsPresetId;
    hdrEnabled: boolean;
  }>({
    viewMode: 'ALL',
    preset: initialSaved.current.preset,
    hdrEnabled: initialSaved.current.hdrEnabled,
  });

  const handleSelectViewMode = useCallback((nextMode: CoconutViewMode) => {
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
    renderer.domElement.setAttribute('data-testid', 'coconut-canvas');

    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.28;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const trees: BuiltCoconutTree[] = VARIANT_DEFS.map((def) => def.create(maxAniso));
    scene.background = trees[0].backdropTexture;
    for (const tree of trees) {
      scene.add(tree.group);
    }

    // Outdoor tropical daylight 3-point lighting rig
    const hemiLight = new THREE.HemisphereLight('#c8e2f5', '#617456', 1.24);
    hemiLight.position.set(0, 60, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff2d6', 2.55);
    keyLight.position.set(28, 46, 24);
    keyLight.target.position.set(0, 11.0, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.055;
    keyLight.shadow.radius = 1.5;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight('#a7cadf', 0.64);
    fillLight.position.set(-28, 18, -16);
    fillLight.target.position.set(0, 10.5, 0);
    scene.add(fillLight);
    scene.add(fillLight.target);

    const rimLight = new THREE.DirectionalLight('#e3edd9', 0.42);
    rimLight.position.set(-14, 34, -32);
    rimLight.target.position.set(0, 12.5, 0);
    scene.add(rimLight);
    scene.add(rimLight.target);

    const fov = 35;
    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.2, 500);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.78;
    controls.zoomSpeed = 1.05;
    controls.panSpeed = 0.75;
    controls.minDistance = 2.5;
    controls.maxDistance = 260;
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI - 0.04;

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
        cam.left = -36;
        cam.right = 36;
        cam.top = 24;
        cam.bottom = -16;
        cam.near = 2;
        cam.far = 140;
      } else {
        cam.left = -14;
        cam.right = 14;
        cam.top = 18;
        cam.bottom = -14;
        cam.near = 2;
        cam.far = 110;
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
        bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.14, 0.4, 0.94);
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
        keyLight.shadow.bias = cfg.shadowBias;
        keyLight.shadow.normalBias = cfg.shadowNormalBias;
        keyLight.shadow.radius = cfg.shadowRadius;
        updateShadowFrustum();
      }

      keyLight.intensity = cfg.keyLightIntensity;
      hemiLight.intensity = cfg.hemiLightIntensity;
      fillLight.intensity = cfg.fillLightIntensity;
      rimLight.intensity = cfg.rimLightIntensity;
      scene.environmentIntensity = cfg.environmentIntensity;

      for (const t of trees) {
        t.materials.setFoliageShaderParams(cfg.foliageSssStrength, cfg.hdrShaderBoost);
        t.materials.bark.normalScale.set(
          cfg.barkNormalEnabled ? cfg.barkNormalScale : 0,
          cfg.barkNormalEnabled ? cfg.barkNormalScale : 0,
        );
        t.materials.frond.normalScale.set(
          cfg.foliageNormalEnabled ? cfg.foliageNormalScale : 0,
          cfg.foliageNormalEnabled ? cfg.foliageNormalScale : 0,
        );
        for (const f of t.meshes.foliage) {
          f.castShadow = cfg.foliageCastShadow;
        }
        t.meshes.trunk.castShadow = cfg.shadowsEnabled;
        t.meshes.stems.castShadow = cfg.shadowsEnabled;
        t.meshes.coconuts.castShadow = cfg.shadowsEnabled;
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
          bloomPass.strength = cfg.bloomStrength;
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
        const x = (i - 2) * LINEUP_SPACING;
        _proj.set(x, -1.05, 0).project(camera);
        if (_proj.z < -1 || _proj.z > 1) {
          el.style.opacity = '0';
          continue;
        }
        const sx = (_proj.x * 0.5 + 0.5) * vw;
        const sy = (-_proj.y * 0.5 + 0.5) * vh;
        if (sx < 16 || sx > vw - 16 || sy < 48 || sy > vh - 62) {
          el.style.opacity = '0';
          continue;
        }
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, 0)`;
        el.style.opacity = '1';
      }
    };

    let userHasOrbited = false;

    const layoutAndFrame = (mode: CoconutViewMode, recenterCamera: boolean) => {
      for (let i = 0; i < trees.length; i++) {
        const def = VARIANT_DEFS[i];
        const tree = trees[i];
        if (mode === 'ALL') {
          tree.group.visible = true;
          tree.group.position.x = (i - 2) * LINEUP_SPACING;
          tree.group.position.z = 0;
        } else {
          tree.group.visible = def.id === mode;
          tree.group.position.x = 0;
          tree.group.position.z = 0;
        }
      }
      shadowMode = mode === 'ALL' ? 'all' : 'single';
      updateShadowFrustum();
      root.setAttribute('data-variant', mode);

      if (recenterCamera) {
        userHasOrbited = false;
        const w = Math.max(1, mount.clientWidth || window.innerWidth);
        const h = Math.max(1, mount.clientHeight || window.innerHeight);
        const pose = computeCameraPose(mode, trees, fov, w / h);
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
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
    let pendingViewMode: CoconutViewMode | null = null;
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
              trees,
              fov,
              r.width / r.height,
            );
            camera.position.copy(pose.position);
            controls.target.copy(pose.target);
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

    window.__COCONUT_VIEWER__ = {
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
        variants: trees.map((t, i) => ({
          id: VARIANT_DEFS[i].id,
          label: VARIANT_DEFS[i].label,
          triangleCount: t.triangleCount,
          drawCalls: t.drawCalls,
          height: t.actualBounds.height,
          frondCount: t.metrics.frondCount,
          coconutCount: t.metrics.coconutCount,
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
      delete window.__COCONUT_VIEWER__;
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      composer?.dispose();
      for (const t of trees) t.dispose();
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
      data-testid="coconut-viewport"
      className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#c8d2d9]"
    >
      <div ref={canvasMountRef} className="w-full h-full" />

      {/* Quiet world-projected labels under each trunk in ALL lineup mode */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[5] overflow-hidden select-none"
      >
        {VARIANT_DEFS.map((v, i) => (
          <span
            key={v.id}
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            className="fixed top-0 left-0 text-[11px] font-semibold tracking-[0.06em] text-[#1e2d34]/80 opacity-0 transition-opacity duration-150 tabular-nums"
          >
            {v.id}
          </span>
        ))}
      </div>

      {/* Compact single-row floating variant selector: ALL | 01 | 02 | 03 | 04 | 05 */}
      <div
        data-testid="coconut-variant-bar"
        className="pointer-events-auto fixed top-4 left-1/2 z-10 -translate-x-1/2 max-w-[calc(100vw-16px)] select-none"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          role="group"
          aria-label="Coconut tree preview selector"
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
                        ? 'mx-1.5 h-4 w-px bg-white/22 opacity-100'
                        : `h-3 w-px ${showDivider ? 'bg-white/20 opacity-100' : 'opacity-0'}`
                    }`}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={mode === 'ALL' ? 'All five coconut trees' : `CoconutTree${mode}`}
                  onClick={() => handleSelectViewMode(mode)}
                  className={`shrink-0 whitespace-nowrap rounded-[5px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs leading-none tracking-wide transition-colors duration-150 cursor-pointer tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#e2a93b] ${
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
