import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  createPineTree as createPineTree01,
  generatePineSkeleton as generateSkeleton01,
  type BuiltPineTree,
  type TreeSkeleton,
} from '../pine/PineTree01';
import {
  createPineTree02,
  generatePineSkeleton as generateSkeleton02,
} from '../pine/PineTree02';
import {
  createPineTree03,
  generatePineSkeleton as generateSkeleton03,
} from '../pine/PineTree03';
import {
  createPineTree04,
  generatePineSkeleton as generateSkeleton04,
} from '../pine/PineTree04';
import {
  createPineTree05,
  generatePineSkeleton as generateSkeleton05,
} from '../pine/PineTree05';
import {
  buildPineLodAsset,
  createSharedPineLodMaterials,
  DistanceLodController,
  loadPersistedGraphicsSettings,
  savePersistedGraphicsSettings,
  type AutoPresetRecommendation,
  type GraphicsPresetId,
  type PineLodAsset,
  type PineTierMetrics,
} from '../graphics';
import { PineRenderPipeline, type LiveRenderSnapshot } from '../pine/renderPipeline';
import { GraphicsQualityBar } from './GraphicsQualityBar';

export type TreeVariantId = '01' | '02' | '03' | '04' | '05';
export type TreeViewMode = 'ALL' | TreeVariantId;

const VIEW_MODES: readonly TreeViewMode[] = ['ALL', '01', '02', '03', '04', '05'];
const VARIANT_DEFS: readonly {
  id: TreeVariantId;
  label: string;
  create: (maxAnisotropy: number) => BuiltPineTree;
  skeleton: () => TreeSkeleton;
}[] = [
  { id: '01', label: 'PineTree01', create: createPineTree01, skeleton: generateSkeleton01 },
  { id: '02', label: 'PineTree02', create: createPineTree02, skeleton: generateSkeleton02 },
  { id: '03', label: 'PineTree03', create: createPineTree03, skeleton: generateSkeleton03 },
  { id: '04', label: 'PineTree04', create: createPineTree04, skeleton: generateSkeleton04 },
  { id: '05', label: 'PineTree05', create: createPineTree05, skeleton: generateSkeleton05 },
];

const LINEUP_SPACING = 14.8;

declare global {
  interface Window {
    __PINE_VIEWER__?: {
      setView: (pos: [number, number, number], target: [number, number, number]) => void;
      resetView: () => void;
      getCamera: () => { pos: number[]; target: number[] };
      setQuality: (preset: GraphicsPresetId) => void;
      setHdr: (enabled: boolean) => void;
      applyAutoPreset: () => AutoPresetRecommendation;
      setDistanceLodMode: (enabled: boolean) => void;
      setVariant: (mode: TreeViewMode) => void;
      getVariant: () => TreeViewMode;
      getRenderState: () => LiveRenderSnapshot;
      getLodReport: () => {
        activePreset: GraphicsPresetId;
        hdrEnabled: boolean;
        distanceLodEnabled: boolean;
        trees: {
          id: TreeVariantId;
          label: string;
          activeTier: GraphicsPresetId;
          tiers: Record<GraphicsPresetId, PineTierMetrics>;
        }[];
      };
      getInfo: () => {
        mode: TreeViewMode;
        metrics: BuiltPineTree['metrics'];
        actualBounds: BuiltPineTree['actualBounds'];
        triangleCount: number;
        sourceTriangleCount: number;
        drawCalls: number;
        variants: {
          id: TreeVariantId;
          label: string;
          activeTier: GraphicsPresetId;
          triangleCount: number;
          sourceTriangleCount: number;
          drawCalls: number;
          height: number;
        }[];
        isSoftwareGl: boolean;
      };
    };
  }
}

/**
 * Detects CPU software WebGL (SwiftShader, llvmpipe, WARP) purely from renderer string.
 * Used strictly for frame pacing and safe megapixel caps; scene content, geometry LOD,
 * shadows, and HDR obey the active Graphics Quality & HDR settings on every device.
 */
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

/**
 * Computes framing camera pose for either a single centered pine tree
 * or the full five-tree side-by-side lineup, leaving clean clearance for
 * the compact top variant switcher and bottom graphics bar.
 */
function computeCameraPose(
  mode: TreeViewMode,
  pines: BuiltPineTree[],
  fovDeg: number,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const vFovHalf = THREE.MathUtils.degToRad(fovDeg * 0.5);
  const tanV = Math.tan(vFovHalf);
  const tanH = tanV * Math.max(0.35, aspect);

  if (mode === 'ALL') {
    const maxH = Math.max(...pines.map((p) => p.actualBounds.maxY));
    const halfSpanX = (pines.length - 1) * LINEUP_SPACING * 0.5 + 7.2;
    const halfH = maxH * 0.5;

    const padV = 1.32;
    const padH = 1.14;
    const distV = (halfH * padV) / tanV;
    const distH = (halfSpanX * padH) / tanH;
    const distance = Math.max(distV, distH);

    const elevation = THREE.MathUtils.degToRad(3.2);
    const centerY = halfH - 0.35;
    const target = new THREE.Vector3(0, centerY, 0);
    const position = new THREE.Vector3(
      0,
      centerY + distance * Math.sin(elevation),
      distance * Math.cos(elevation),
    );
    return { position, target };
  }

  const idx = VARIANT_DEFS.findIndex((v) => v.id === mode);
  const bounds = pines[Math.max(0, idx)].actualBounds;
  const halfH = bounds.height * 0.5;
  const halfW = Math.max(bounds.widthX, bounds.widthZ) * 0.5;

  const padV = 1.26;
  const padH = 1.26;
  const distV = (halfH * padV) / tanV;
  const distH = (halfW * padH) / tanH;
  const distance = Math.max(distV, distH);

  const azimuth = THREE.MathUtils.degToRad(32);
  const elevation = THREE.MathUtils.degToRad(5.0);
  const centerY = (bounds.minY + bounds.maxY) * 0.5 - 0.5;
  const target = new THREE.Vector3(0, centerY, 0);

  const horiz = distance * Math.cos(elevation);
  const position = new THREE.Vector3(
    Math.sin(azimuth) * horiz,
    centerY + distance * Math.sin(elevation),
    Math.cos(azimuth) * horiz,
  );

  return { position, target };
}

interface ViewportEngineHandle {
  applySettings: (preset: GraphicsPresetId, hdrEnabled: boolean) => void;
  applyViewMode: (mode: TreeViewMode) => void;
}

/**
 * Unobstructed 3D Pine Tree preview supporting both the full side-by-side lineup
 * of all five variants (PineTree01–PineTree05) and isolated single-tree inspection,
 * powered by WILD RISE's 5-tier Geometry LOD & Graphics Quality System with persistence.
 */
export function PineTreeViewport() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const engineRef = useRef<ViewportEngineHandle | null>(null);

  // Restore saved preset & independent HDR toggle (defaults strictly to HD + HDR OFF when unset)
  const initialSaved = useRef(loadPersistedGraphicsSettings());
  const [viewMode, setViewMode] = useState<TreeViewMode>('ALL');
  const [preset, setPreset] = useState<GraphicsPresetId>(initialSaved.current.preset);
  const [hdrEnabled, setHdrEnabled] = useState<boolean>(initialSaved.current.hdrEnabled);

  const settingsRef = useRef<{
    viewMode: TreeViewMode;
    preset: GraphicsPresetId;
    hdrEnabled: boolean;
    distanceLodEnabled: boolean;
  }>({
    viewMode: 'ALL',
    preset: initialSaved.current.preset,
    hdrEnabled: initialSaved.current.hdrEnabled,
    distanceLodEnabled: false,
  });

  const handleSelectViewMode = useCallback((nextMode: TreeViewMode) => {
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
    renderer.domElement.setAttribute('data-testid', 'pine-canvas');

    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Procedural Studio IBL Environment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.28;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Build shared stylized SD/HD LOD materials ONCE + all five independent 5-tier Pine LOD assets
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const sharedLodMats = createSharedPineLodMaterials(maxAniso);
    const pines: BuiltPineTree[] = [];
    const lodAssets: PineLodAsset[] = VARIANT_DEFS.map((def) => {
      const source = def.create(maxAniso);
      const skeleton = def.skeleton();
      pines.push(source);
      return buildPineLodAsset(def.id, def.label, source, skeleton, sharedLodMats);
    });

    scene.background = pines[0].backdropTexture;
    for (const asset of lodAssets) {
      scene.add(asset.rootGroup);
    }

    // Distance-based open-world LOD controller (locked to active preset in showcase inspection by default)
    const lodController = new DistanceLodController();
    const _treeCenter = new THREE.Vector3();

    // 3-point outdoor daylight lighting rig (1 shadow caster, tuned live by PineRenderPipeline)
    const hemiLight = new THREE.HemisphereLight('#c4dcf2', '#586e52', 1.24);
    hemiLight.position.set(0, 80, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff2d6', 2.55);
    keyLight.position.set(38, 60, 34);
    keyLight.target.position.set(0, 17.6, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.00055;
    keyLight.shadow.normalBias = 0.065;
    keyLight.shadow.radius = 1.4;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight('#a4c6dc', 0.62);
    fillLight.position.set(-38, 24, -20);
    fillLight.target.position.set(0, 16.5, 0);
    scene.add(fillLight);
    scene.add(fillLight.target);

    const rimLight = new THREE.DirectionalLight('#dde9dc', 0.42);
    rimLight.position.set(-18, 42, -42);
    rimLight.target.position.set(0, 19.0, 0);
    scene.add(rimLight);
    scene.add(rimLight.target);

    const fov = 35;
    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.2, 650);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.78;
    controls.zoomSpeed = 1.05;
    controls.panSpeed = 0.75;
    controls.minDistance = 2.8;
    controls.maxDistance = 360;
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI - 0.04;

    const pipeline = new PineRenderPipeline(
      renderer,
      scene,
      camera,
      lodAssets,
      sharedLodMats,
      { hemiLight, keyLight, fillLight, rimLight },
      width,
      height,
      isSoftwareGl,
    );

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
        _proj.set(x, -1.55, 0).project(camera);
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

    const syncDistanceLods = (dtSeconds: number) => {
      if (!settingsRef.current.distanceLodEnabled) return;
      const activePreset = settingsRef.current.preset;
      for (let i = 0; i < lodAssets.length; i++) {
        const asset = lodAssets[i];
        if (!asset.rootGroup.visible) continue;
        _treeCenter.set(asset.rootGroup.position.x, 17.5, asset.rootGroup.position.z);
        const dist = camera.position.distanceTo(_treeCenter);
        const state = lodController.updateEntity(
          asset.id,
          dist,
          activePreset,
          dtSeconds * 1000,
          false,
        );
        pipeline.setTreeLodTier(i, state.currentTier);
      }
    };

    const syncDataAttributes = () => {
      const snap = pipeline.getSnapshot();
      const mode = settingsRef.current.viewMode;
      root.setAttribute('data-variant', mode);
      root.setAttribute('data-quality', snap.preset);
      root.setAttribute('data-lod', snap.lodTier);
      root.setAttribute('data-foliage-style', snap.foliageStyle);
      root.setAttribute('data-hdr', snap.hdrActive ? 'on' : 'off');
      root.setAttribute('data-shadows', snap.shadowsEnabled ? 'on' : 'off');
      root.setAttribute('data-buffer', `${snap.drawingBufferWidth}x${snap.drawingBufferHeight}`);
      root.setAttribute('data-triangles', String(snap.activeTriangles));
      root.setAttribute('data-draw-calls', String(snap.activeDrawCalls));

      const activeIdx =
        mode === 'ALL' ? 0 : Math.max(0, VARIANT_DEFS.findIndex((v) => v.id === mode));
      root.setAttribute('data-height', String(pines[activeIdx].actualBounds.height));
    };

    let userHasOrbited = false;

    const layoutAndFrame = (mode: TreeViewMode, recenterCamera: boolean) => {
      for (let i = 0; i < lodAssets.length; i++) {
        const def = VARIANT_DEFS[i];
        const asset = lodAssets[i];
        if (mode === 'ALL') {
          asset.rootGroup.visible = true;
          asset.rootGroup.position.x = (i - 2) * LINEUP_SPACING;
          asset.rootGroup.position.z = 0;
        } else {
          const isSelected = def.id === mode;
          asset.rootGroup.visible = isSelected;
          asset.rootGroup.position.x = 0;
          asset.rootGroup.position.z = 0;
        }
      }
      pipeline.setShadowFrustumMode(mode === 'ALL' ? 'all' : 'single');

      if (recenterCamera) {
        userHasOrbited = false;
        const w = Math.max(1, mount.clientWidth || window.innerWidth);
        const h = Math.max(1, mount.clientHeight || window.innerHeight);
        const pose = computeCameraPose(mode, pines, fov, w / h);
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
        controls.update();
      }
    };

    // Apply initial startup state (restored from storage or default HD + HDR OFF)
    layoutAndFrame(settingsRef.current.viewMode, true);
    pipeline.apply(settingsRef.current.preset, settingsRef.current.hdrEnabled);
    syncDataAttributes();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Coalesced on-demand rendering loop with atomic apply+draw (zero blank-canvas flash)
    let frameId = 0;
    let timeoutId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let dampingFramesRemaining = 0;
    let lastFrameTime = performance.now();
    let pendingSettings: { preset: GraphicsPresetId; hdr: boolean } | null = null;
    let pendingViewMode: TreeViewMode | null = null;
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
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        const dt = Math.min(0.1, Math.max(0.001, (now - lastFrameTime) / 1000));
        lastFrameTime = now;
        renderDirty = false;

        if (pendingResize) {
          const r = pendingResize;
          pendingResize = null;
          camera.aspect = r.width / r.height;
          camera.updateProjectionMatrix();
          pipeline.resize(r.width, r.height);
          if (!userHasOrbited && !pendingViewMode) {
            const pose = computeCameraPose(
              settingsRef.current.viewMode,
              pines,
              fov,
              r.width / r.height,
            );
            camera.position.copy(pose.position);
            controls.target.copy(pose.target);
            controls.update();
          }
          syncDataAttributes();
        }
        if (pendingViewMode) {
          const m = pendingViewMode;
          pendingViewMode = null;
          layoutAndFrame(m, true);
          syncDataAttributes();
        }
        if (pendingSettings) {
          const s = pendingSettings;
          pendingSettings = null;
          lodController.clear();
          pipeline.apply(s.preset, s.hdr);
          syncDataAttributes();
        }

        const moved = controls.update();
        if (settingsRef.current.distanceLodEnabled) {
          syncDistanceLods(dt);
          syncDataAttributes();
        }
        pipeline.render();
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

    window.__PINE_VIEWER__ = {
      setView: (pos, target) => {
        camera.position.set(pos[0], pos[1], pos[2]);
        controls.target.set(target[0], target[1], target[2]);
        controls.update();
        if (settingsRef.current.distanceLodEnabled) {
          syncDistanceLods(0.5);
          syncDataAttributes();
        }
        pipeline.render();
        updateProjectedLabels();
      },
      resetView: () => {
        layoutAndFrame(settingsRef.current.viewMode, true);
        if (settingsRef.current.distanceLodEnabled) {
          syncDistanceLods(0.5);
          syncDataAttributes();
        }
        pipeline.render();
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
      setQuality: (nextPreset) => {
        pendingSettings = null;
        settingsRef.current.preset = nextPreset;
        setPreset(nextPreset);
        savePersistedGraphicsSettings({
          preset: nextPreset,
          hdrEnabled: settingsRef.current.hdrEnabled,
          autoMode: false,
        });
        lodController.clear();
        pipeline.apply(nextPreset, settingsRef.current.hdrEnabled);
        syncDataAttributes();
        pipeline.render();
        updateProjectedLabels();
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
        pipeline.apply(settingsRef.current.preset, nextHdr);
        syncDataAttributes();
        pipeline.render();
        updateProjectedLabels();
      },
      applyAutoPreset: () => {
        const rec = pipeline.recommendPreset();
        pendingSettings = null;
        settingsRef.current.preset = rec.preset;
        setPreset(rec.preset);
        savePersistedGraphicsSettings({
          preset: rec.preset,
          hdrEnabled: settingsRef.current.hdrEnabled,
          autoMode: true,
        });
        lodController.clear();
        pipeline.apply(rec.preset, settingsRef.current.hdrEnabled);
        syncDataAttributes();
        pipeline.render();
        updateProjectedLabels();
        return rec;
      },
      setDistanceLodMode: (enabled) => {
        settingsRef.current.distanceLodEnabled = Boolean(enabled);
        lodController.clear();
        if (!enabled) {
          for (let i = 0; i < lodAssets.length; i++) {
            pipeline.setTreeLodTier(i, settingsRef.current.preset);
          }
        } else {
          syncDistanceLods(1.0);
        }
        syncDataAttributes();
        pipeline.render();
      },
      setVariant: (nextMode) => {
        pendingViewMode = null;
        settingsRef.current.viewMode = nextMode;
        setViewMode(nextMode);
        layoutAndFrame(nextMode, true);
        syncDataAttributes();
        pipeline.render();
        updateProjectedLabels();
      },
      getVariant: () => settingsRef.current.viewMode,
      getRenderState: () => pipeline.getSnapshot(),
      getLodReport: () => ({
        activePreset: settingsRef.current.preset,
        hdrEnabled: settingsRef.current.hdrEnabled,
        distanceLodEnabled: settingsRef.current.distanceLodEnabled,
        trees: lodAssets.map((a, i) => ({
          id: VARIANT_DEFS[i].id,
          label: a.label,
          activeTier: a.activeTier,
          tiers: {
            SD: { ...a.tiers.SD.metrics },
            HD: { ...a.tiers.HD.metrics },
            FHD: { ...a.tiers.FHD.metrics },
            QHD: { ...a.tiers.QHD.metrics },
            UHD: { ...a.tiers.UHD.metrics },
          },
        })),
      }),
      getInfo: () => {
        const mode = settingsRef.current.viewMode;
        const activeIdx =
          mode === 'ALL' ? 0 : Math.max(0, VARIANT_DEFS.findIndex((v) => v.id === mode));
        const active = pines[activeIdx];
        const visibleAssets = mode === 'ALL' ? lodAssets : [lodAssets[activeIdx]];
        return {
          mode,
          metrics: active.metrics,
          actualBounds: active.actualBounds,
          triangleCount: visibleAssets.reduce(
            (s, a) => s + a.tiers[a.activeTier].metrics.totalTriangles,
            0,
          ),
          sourceTriangleCount: visibleAssets.reduce((s, a) => s + a.source.triangleCount, 0),
          drawCalls: visibleAssets.reduce(
            (s, a) => s + a.tiers[a.activeTier].metrics.drawCalls,
            0,
          ),
          variants: lodAssets.map((a, i) => ({
            id: VARIANT_DEFS[i].id,
            label: a.label,
            activeTier: a.activeTier,
            triangleCount: a.tiers[a.activeTier].metrics.totalTriangles,
            sourceTriangleCount: a.source.triangleCount,
            drawCalls: a.tiers[a.activeTier].metrics.drawCalls,
            height: a.source.actualBounds.height,
          })),
          isSoftwareGl,
        };
      },
    };

    requestRender();

    return () => {
      disposed = true;
      engineRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(timeoutId);
      delete window.__PINE_VIEWER__;
      window.removeEventListener('resize', onResize);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      pipeline.dispose();
      for (const a of lodAssets) a.dispose();
      sharedLodMats.dispose();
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
      data-testid="pine-viewport"
      className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#c8d2d9]"
    >
      {/* Dedicated isolated WebGL canvas mount — never torn down by React HUD state updates */}
      <div ref={canvasMountRef} className="w-full h-full" />

      {/* Quiet world-projected labels under each trunk in ALL lineup mode (pointer-events-none) */}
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
        data-testid="tree-variant-bar"
        className="pointer-events-auto fixed top-4 left-1/2 z-10 -translate-x-1/2 max-w-[calc(100vw-16px)] select-none"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          role="group"
          aria-label="Pine tree preview selector"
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
                  aria-label={mode === 'ALL' ? 'All five pine trees' : `PineTree${mode}`}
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
