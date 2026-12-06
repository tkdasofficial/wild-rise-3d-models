import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPineTree, type BuiltPineTree } from '../pine/PineTree01';
import {
  DEFAULT_GRAPHICS_PRESET,
  DEFAULT_HDR_ENABLED,
  type GraphicsPresetId,
} from '../pine/graphicsSettings';
import { PineRenderPipeline, type LiveRenderSnapshot } from '../pine/renderPipeline';
import { GraphicsQualityBar } from './GraphicsQualityBar';

declare global {
  interface Window {
    __PINE_VIEWER__?: {
      setView: (pos: [number, number, number], target: [number, number, number]) => void;
      resetView: () => void;
      getCamera: () => { pos: number[]; target: number[] };
      setQuality: (preset: GraphicsPresetId) => void;
      setHdr: (enabled: boolean) => void;
      getRenderState: () => LiveRenderSnapshot;
      getInfo: () => {
        metrics: BuiltPineTree['metrics'];
        actualBounds: BuiltPineTree['actualBounds'];
        triangleCount: number;
        drawCalls: number;
        isSoftwareGl: boolean;
      };
    };
  }
}

/**
 * Detects CPU software WebGL (SwiftShader, llvmpipe, WARP) purely from renderer string.
 * Used strictly for frame pacing and safe megapixel caps; scene content, shadows, and HDR
 * obey the active Graphics Quality & HDR settings on every capable device.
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
 * Computes exact framing camera position so the ENTIRE 35.2m pine tree
 * (from natural flat trunk base at y=0 to topmost pointed needle tip) fits comfortably
 * above the compact bottom graphics bar on any aspect ratio.
 */
function computeInitialCameraPose(
  bounds: BuiltPineTree['actualBounds'],
  fovDeg: number,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const halfH = bounds.height * 0.5;
  const halfW = Math.max(bounds.widthX, bounds.widthZ) * 0.5;
  const vFovHalf = THREE.MathUtils.degToRad(fovDeg * 0.5);
  const tanV = Math.tan(vFovHalf);
  const tanH = tanV * Math.max(0.35, aspect);

  // Comfortable framing margin so top needle spire and bottom trunk base clear the compact bottom bar
  const padV = 1.20;
  const padH = 1.26;
  const distV = (halfH * padV) / tanV;
  const distH = (halfW * padH) / tanH;
  const distance = Math.max(distV, distH);

  // Flattering heroic three-quarter angle showcasing full 35.2m stature, soaring trunk & conical crown
  const azimuth = THREE.MathUtils.degToRad(32);
  const elevation = THREE.MathUtils.degToRad(5.0);

  // Nudge target down slightly so the trunk base sits neatly above the bottom control bar
  const centerY = (bounds.minY + bounds.maxY) * 0.5 - 0.85;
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
}

/**
 * Unobstructed 3D Pine Tree viewport paired with the single-row Graphics Quality & HDR bar.
 * The WebGL canvas and procedural Pine Tree are created once and updated live in place.
 */
export function PineTreeViewport() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViewportEngineHandle | null>(null);

  const [preset, setPreset] = useState<GraphicsPresetId>(DEFAULT_GRAPHICS_PRESET);
  const [hdrEnabled, setHdrEnabled] = useState<boolean>(DEFAULT_HDR_ENABLED);

  // Keep latest settings accessible inside one-time mount effect (without rebuilding WebGL)
  const settingsRef = useRef<{ preset: GraphicsPresetId; hdrEnabled: boolean }>({
    preset: DEFAULT_GRAPHICS_PRESET,
    hdrEnabled: DEFAULT_HDR_ENABLED,
  });

  const handleSelectPreset = useCallback((nextPreset: GraphicsPresetId) => {
    settingsRef.current.preset = nextPreset;
    setPreset(nextPreset);
    engineRef.current?.applySettings(nextPreset, settingsRef.current.hdrEnabled);
  }, []);

  const handleToggleHdr = useCallback(() => {
    const nextHdr = !settingsRef.current.hdrEnabled;
    settingsRef.current.hdrEnabled = nextHdr;
    setHdrEnabled(nextHdr);
    engineRef.current?.applySettings(settingsRef.current.preset, nextHdr);
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    const root = rootRef.current;
    if (!mount || !root) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(1, mount.clientWidth || window.innerWidth);
    const height = Math.max(1, mount.clientHeight || window.innerHeight);

    // Default framebuffer AA disabled so SD genuinely renders un-antialiased direct-to-screen,
    // while HD/FHD/QHD/UHD apply real progressive FXAA & WebGL2 MSAA inside PineRenderPipeline.
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.96;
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

    // Build the 100% procedural low-poly 35.2m Pine Tree ONCE (never regenerated on preset change!)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const pine = createPineTree(maxAniso);
    scene.background = pine.backdropTexture;
    scene.add(pine.group);

    // 3-point outdoor daylight lighting rig (1 shadow caster, tuned live by PineRenderPipeline)
    const hemiLight = new THREE.HemisphereLight('#c4dcf2', '#686050', 1.08);
    hemiLight.position.set(0, 68, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff2d6', 2.32);
    keyLight.position.set(30, 52, 26);
    keyLight.target.position.set(0, 17.6, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 10;
    keyLight.shadow.camera.far = 112;
    keyLight.shadow.camera.left = -14;
    keyLight.shadow.camera.right = 14;
    keyLight.shadow.camera.top = 23;
    keyLight.shadow.camera.bottom = -23;
    keyLight.shadow.bias = -0.00055;
    keyLight.shadow.normalBias = 0.045;
    keyLight.shadow.radius = 1.4;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight('#a4c6dc', 0.58);
    fillLight.position.set(-30, 22, -16);
    fillLight.target.position.set(0, 16.5, 0);
    scene.add(fillLight);
    scene.add(fillLight.target);

    const rimLight = new THREE.DirectionalLight('#dde9dc', 0.42);
    rimLight.position.set(-14, 38, -34);
    rimLight.target.position.set(0, 19.0, 0);
    scene.add(rimLight);
    scene.add(rimLight.target);

    // Perspective camera with telephoto-neutral FOV
    const fov = 36;
    const camera = new THREE.PerspectiveCamera(fov, width / height, 0.15, 320);
    const initialPose = computeInitialCameraPose(pine.actualBounds, fov, width / height);
    camera.position.copy(initialPose.position);

    // Full 360-degree orbit, zoom, and pan inspection
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(initialPose.target);
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.rotateSpeed = 0.78;
    controls.zoomSpeed = 1.05;
    controls.panSpeed = 0.75;
    controls.minDistance = 2.8;
    controls.maxDistance = 140;
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI - 0.04;
    controls.update();

    // Managed Graphics Quality & HDR rendering pipeline
    const pipeline = new PineRenderPipeline(
      renderer,
      scene,
      camera,
      pine,
      { hemiLight, keyLight, fillLight, rimLight },
      width,
      height,
      isSoftwareGl,
    );

    const syncDataAttributes = () => {
      const snap = pipeline.getSnapshot();
      root.setAttribute('data-quality', snap.preset);
      root.setAttribute('data-hdr', snap.hdrActive ? 'on' : 'off');
      root.setAttribute('data-shadows', snap.shadowsEnabled ? 'on' : 'off');
      root.setAttribute('data-buffer', `${snap.drawingBufferWidth}x${snap.drawingBufferHeight}`);
    };

    // Apply initial default settings: HD + HDR OFF
    pipeline.apply(settingsRef.current.preset, settingsRef.current.hdrEnabled);
    syncDataAttributes();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Coalesced on-demand rendering loop with atomic apply+draw (zero blank-canvas flash on resize/preset change)
    let frameId = 0;
    let timeoutId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let dampingFramesRemaining = 0;
    let pendingSettings: { preset: GraphicsPresetId; hdr: boolean } | null = null;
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
          camera.aspect = r.width / r.height;
          camera.updateProjectionMatrix();
          pipeline.resize(r.width, r.height);
          syncDataAttributes();
        }
        if (pendingSettings) {
          const s = pendingSettings;
          pendingSettings = null;
          pipeline.apply(s.preset, s.hdr);
          syncDataAttributes();
        }
        const moved = controls.update();
        pipeline.render();
        root?.setAttribute('data-ready', 'true');

        const done = () => {
          renderBusy = false;
          if (disposed) return;
          if (!isSoftwareGl && (moved || dampingFramesRemaining > 0)) {
            if (dampingFramesRemaining > 0) dampingFramesRemaining--;
            requestRender();
          } else if (renderDirty || pendingSettings || pendingResize) {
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

    const applySettingsLive = (nextPreset: GraphicsPresetId, nextHdr: boolean) => {
      if (disposed) return;
      pendingSettings = { preset: nextPreset, hdr: nextHdr };
      requestRender();
    };
    engineRef.current = { applySettings: applySettingsLive };

    const onControlStart = () => {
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
      const w = Math.max(1, mount.clientWidth || window.innerWidth);
      const h = Math.max(1, mount.clientHeight || window.innerHeight);
      const pose = computeInitialCameraPose(pine.actualBounds, fov, w / h);
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      controls.update();
      requestRender();
    };
    renderer.domElement.addEventListener('dblclick', onDblClick);

    // Invisible QA inspection handle for automated multi-angle & rendering-pipeline verification
    window.__PINE_VIEWER__ = {
      setView: (pos, target) => {
        camera.position.set(pos[0], pos[1], pos[2]);
        controls.target.set(target[0], target[1], target[2]);
        controls.update();
        pipeline.render();
      },
      resetView: () => {
        onDblClick();
        pipeline.render();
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
        pipeline.apply(nextPreset, settingsRef.current.hdrEnabled);
        syncDataAttributes();
        pipeline.render();
      },
      setHdr: (nextHdr) => {
        pendingSettings = null;
        settingsRef.current.hdrEnabled = nextHdr;
        setHdrEnabled(nextHdr);
        pipeline.apply(settingsRef.current.preset, nextHdr);
        syncDataAttributes();
        pipeline.render();
      },
      getRenderState: () => pipeline.getSnapshot(),
      getInfo: () => ({
        metrics: pine.metrics,
        actualBounds: pine.actualBounds,
        triangleCount: pine.triangleCount,
        drawCalls: pine.drawCalls,
        isSoftwareGl,
      }),
    };

    root.setAttribute('data-height', String(pine.actualBounds.height));
    root.setAttribute('data-triangles', String(pine.triangleCount));
    root.setAttribute('data-draw-calls', String(pine.drawCalls));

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
      pine.dispose();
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
