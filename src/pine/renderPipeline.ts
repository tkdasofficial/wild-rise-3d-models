import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import type {
  PineLodAsset,
  PineTierMetrics,
  SharedPineLodMaterials,
} from '../graphics/pineLodBuilder';
import {
  recommendGraphicsPreset,
  resolveRenderConfig,
  type AmbientOcclusionTier,
  type AutoPresetRecommendation,
  type DeviceRenderCapabilities,
  type FoliageStyleTier,
  type GraphicsPresetId,
  type LightingQualityTier,
  type ReflectionQualityTier,
  type ResolvedRenderConfig,
} from '../graphics/qualityConfig';

export interface PineLightRig {
  hemiLight: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
}

export interface LiveRenderSnapshot {
  preset: GraphicsPresetId;
  /** Active decoupled geometry LOD tier (never altered by HDR toggle). */
  lodTier: GraphicsPresetId;
  foliageStyle: FoliageStyleTier;
  usesOriginalSourceGeometry: boolean;
  /** Active visible triangle count and draw calls across visible Pine Tree assets. */
  activeTriangles: number;
  activeDrawCalls: number;
  /** Per-tree active LOD tiers (supports future/live distance-based LOD). */
  perTreeLodTiers: Record<string, GraphicsPresetId>;
  /** Full 5-tier polygon metrics for the primary reference tree (PineTree01). */
  referenceLodMetrics: Record<GraphicsPresetId, PineTierMetrics>;
  /** Estimated GPU memory footprints in bytes. */
  estimatedActiveGeometryBytes: number;
  estimatedPooledGeometryBytes: number;
  estimatedSourceTextureBytes: number;
  estimatedSharedLodTextureBytes: number;
  /** Centralized rendering quality tiers. */
  lightingQuality: LightingQualityTier;
  ambientOcclusion: AmbientOcclusionTier;
  reflectionQuality: ReflectionQualityTier;
  viewDistanceMeters: number;
  environmentDetail: number;
  /** Independent HDR state. */
  hdrRequested: boolean;
  hdrActive: boolean;
  usingHalfFloatBuffer: boolean;
  hdrFallback: boolean;
  composerActive: boolean;
  bufferType: 'HalfFloatType' | 'UnsignedByteType' | 'DirectCanvas';
  drawingBufferWidth: number;
  drawingBufferHeight: number;
  effectivePixelRatio: number;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  shadowMapType: string;
  keyLightCastShadow: boolean;
  foliageCastShadow: boolean;
  textureResolution: number;
  textureFilter: string;
  anisotropy: number;
  barkNormalEnabled: boolean;
  barkRoughnessEnabled: boolean;
  barkNormalScale: number;
  foliageNormalEnabled: boolean;
  foliageRoughnessEnabled: boolean;
  foliageNormalScale: number;
  foliageAlphaTest: number;
  foliageAlphaToCoverage: boolean;
  foliageSssStrength: number;
  msaaSamples: number;
  fxaaEnabled: boolean;
  aaLabel: string;
  bloomEnabled: boolean;
  bloomStrength: number;
  sharpenStrength: number;
  vignetteStrength: number;
  toneMapping: string;
  toneMappingExposure: number;
  keyLightIntensity: number;
  rimLightIntensity: number;
  environmentIntensity: number;
  drawingBufferColorSpace: string;
  /** Measured last draw duration on CPU timeline (ms). */
  lastRenderMs: number;
  /** Latest Three.js renderer.info counters from the most recent draw call. */
  rendererInfo: {
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
  };
  /** Optional Auto-mode hardware recommendation (never overrides manual selection). */
  autoRecommendation: AutoPresetRecommendation;
  /** Stable UUIDs proving zero geometry regeneration when switching presets or HDR. */
  geometryUuids: string[];
  capabilities: DeviceRenderCapabilities;
}

/**
 * Lightweight post-tonemap finish shader:
 * - Subtle 4-tap unsharp mask for crisp pine needles & bark at FHD/QHD/UHD
 * - Gentle HDR micro-contrast & natural vibrance lift when HDR is ON
 * - Restrained radial studio vignette for depth at higher quality tiers
 */
const PineFinishShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uSharpen: { value: 0.0 },
    uVignette: { value: 0.0 },
    uContrast: { value: 1.0 },
    uVibrance: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    uniform float uSharpen;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uVibrance;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      if (uSharpen > 0.001) {
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uTexelSize.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, uTexelSize.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(uTexelSize.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(uTexelSize.x, 0.0)).rgb;
        vec3 avg = (n + s + e + w) * 0.25;
        vec3 detail = clamp(col - avg, -0.14, 0.14);
        col = clamp(col + detail * uSharpen, 0.0, 1.0);
      }

      if (abs(uContrast - 1.0) > 0.001) {
        col = clamp((col - 0.46) * uContrast + 0.46, 0.0, 1.0);
      }

      if (uVibrance > 0.001) {
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float maxC = max(col.r, max(col.g, col.b));
        float minC = min(col.r, min(col.g, col.b));
        float sat = maxC - minC;
        float mask = smoothstep(0.04, 0.22, sat) * (1.0 - sat * 0.55);
        col = clamp(mix(vec3(luma), col, 1.0 + uVibrance * mask), 0.0, 1.0);
      }

      if (uVignette > 0.001) {
        vec2 centered = (vUv - 0.5) * vec2(1.15, 1.0);
        float distSq = dot(centered, centered);
        float vig = 1.0 - smoothstep(0.24, 0.92, distSq) * uVignette;
        col *= vig;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

function clearGlErrors(gl: WebGLRenderingContext | WebGL2RenderingContext): void {
  let guard = 0;
  while (gl.getError() !== gl.NO_ERROR && guard < 16) guard++;
}

/**
 * Probes actual WebGL GPU features, framebuffer precision, MSAA limits, RAM,
 * and unmasked renderer string without conflating CPU core count with GPU power.
 */
export function probeRenderCapabilities(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): DeviceRenderCapabilities {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const maxTextureSize = renderer.capabilities.maxTextureSize || 2048;
  const maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || maxTextureSize);
  const maxAnisotropy = Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1);

  let gpuRenderer = '';
  try {
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    gpuRenderer = String(
      gl.getParameter(debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '',
    );
  } catch {
    gpuRenderer = '';
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  const hardwareConcurrency =
    typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const lowMem = typeof deviceMemoryGB === 'number' && deviceMemoryGB <= 4;
  const isBudgetGpu = /mali-g31|mali-g52|mali-t|adreno.*(3\d\d|4\d\d|50\d|51\d|610)|powervr ge8/i.test(
    gpuRenderer,
  );
  const isLowEndMobile = isMobileUa && (lowMem || isBudgetGpu || maxTextureSize <= 4096);

  let supportsHalfFloatRT = false;
  let maxSamplesSdr = 0;
  let maxSamplesHdr = 0;

  if (isWebGL2) {
    const gl2 = gl as WebGL2RenderingContext;
    const rawMaxSamples = Math.min(8, Number(gl2.getParameter(gl2.MAX_SAMPLES) || 0));

    if (rawMaxSamples >= 2) {
      for (const candidate of [rawMaxSamples, 4, 2]) {
        if (candidate > rawMaxSamples || candidate < 2) continue;
        const fb = gl2.createFramebuffer();
        const rb = gl2.createRenderbuffer();
        try {
          gl2.bindFramebuffer(gl2.FRAMEBUFFER, fb);
          gl2.bindRenderbuffer(gl2.RENDERBUFFER, rb);
          gl2.renderbufferStorageMultisample(gl2.RENDERBUFFER, candidate, gl2.RGBA8, 4, 4);
          gl2.framebufferRenderbuffer(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.RENDERBUFFER, rb);
          if (gl2.checkFramebufferStatus(gl2.FRAMEBUFFER) === gl2.FRAMEBUFFER_COMPLETE) {
            maxSamplesSdr = candidate;
            break;
          }
        } catch {
          // Fallback to lower sample count
        } finally {
          gl2.bindFramebuffer(gl2.FRAMEBUFFER, null);
          gl2.bindRenderbuffer(gl2.RENDERBUFFER, null);
          if (fb) gl2.deleteFramebuffer(fb);
          if (rb) gl2.deleteRenderbuffer(rb);
          clearGlErrors(gl);
        }
      }
    }

    const extFloat = gl2.getExtension('EXT_color_buffer_float');
    const extHalfFloat = gl2.getExtension('EXT_color_buffer_half_float');
    if (extFloat || extHalfFloat) {
      const fb = gl2.createFramebuffer();
      const tex = gl2.createTexture();
      try {
        gl2.bindTexture(gl2.TEXTURE_2D, tex);
        gl2.texParameteri(gl2.TEXTURE_2D, gl2.TEXTURE_MIN_FILTER, gl2.NEAREST);
        gl2.texParameteri(gl2.TEXTURE_2D, gl2.TEXTURE_MAG_FILTER, gl2.NEAREST);
        gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA16F, 4, 4, 0, gl2.RGBA, gl2.HALF_FLOAT, null);
        gl2.bindFramebuffer(gl2.FRAMEBUFFER, fb);
        gl2.framebufferTexture2D(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.TEXTURE_2D, tex, 0);
        supportsHalfFloatRT =
          gl2.checkFramebufferStatus(gl2.FRAMEBUFFER) === gl2.FRAMEBUFFER_COMPLETE;
      } catch {
        supportsHalfFloatRT = false;
      } finally {
        gl2.bindFramebuffer(gl2.FRAMEBUFFER, null);
        gl2.bindTexture(gl2.TEXTURE_2D, null);
        if (fb) gl2.deleteFramebuffer(fb);
        if (tex) gl2.deleteTexture(tex);
        clearGlErrors(gl);
      }

      if (supportsHalfFloatRT && rawMaxSamples >= 2) {
        for (const candidate of [Math.min(rawMaxSamples, 4), 2]) {
          if (candidate > rawMaxSamples || candidate < 2) continue;
          const mfb = gl2.createFramebuffer();
          const mrb = gl2.createRenderbuffer();
          try {
            gl2.bindFramebuffer(gl2.FRAMEBUFFER, mfb);
            gl2.bindRenderbuffer(gl2.RENDERBUFFER, mrb);
            gl2.renderbufferStorageMultisample(gl2.RENDERBUFFER, candidate, gl2.RGBA16F, 4, 4);
            gl2.framebufferRenderbuffer(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.RENDERBUFFER, mrb);
            if (gl2.checkFramebufferStatus(gl2.FRAMEBUFFER) === gl2.FRAMEBUFFER_COMPLETE) {
              maxSamplesHdr = candidate;
              break;
            }
          } catch {
            // Graceful fallback to FXAA when HDR MSAA unsupported
          } finally {
            gl2.bindFramebuffer(gl2.FRAMEBUFFER, null);
            gl2.bindRenderbuffer(gl2.RENDERBUFFER, null);
            if (mfb) gl2.deleteFramebuffer(mfb);
            if (mrb) gl2.deleteRenderbuffer(mrb);
            clearGlErrors(gl);
          }
        }
      }
    }
  } else {
    const extHalfTex = gl.getExtension('OES_texture_half_float');
    const extHalfBuf = gl.getExtension('EXT_color_buffer_half_float');
    if (extHalfTex && extHalfBuf) {
      const fb = gl.createFramebuffer();
      const tex = gl.createTexture();
      try {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          4,
          4,
          0,
          gl.RGBA,
          extHalfTex.HALF_FLOAT_OES,
          null,
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        supportsHalfFloatRT =
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      } catch {
        supportsHalfFloatRT = false;
      } finally {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        if (fb) gl.deleteFramebuffer(fb);
        if (tex) gl.deleteTexture(tex);
        clearGlErrors(gl);
      }
    }
  }

  const supportsDisplayHdr =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(dynamic-range: high)').matches;
  const supportsDisplayP3 =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(color-gamut: p3)').matches;

  return {
    isWebGL2,
    isSoftwareGl,
    isLowEndMobile,
    devicePixelRatio: Math.max(1, window.devicePixelRatio || 1),
    maxTextureSize,
    maxRenderbufferSize,
    maxAnisotropy,
    maxSamplesSdr,
    maxSamplesHdr,
    supportsHalfFloatRT,
    supportsDisplayHdr,
    supportsDisplayP3,
    deviceMemoryGB,
    hardwareConcurrency,
    gpuRenderer,
  };
}

function shadowTypeLabel(enabled: boolean, type: THREE.ShadowMapType): string {
  if (!enabled) return 'OFF';
  if (type === THREE.PCFShadowMap) return 'PCFShadowMap';
  if (type === THREE.BasicShadowMap) return 'BasicShadowMap';
  return 'Other';
}

function toneMappingLabel(tm: THREE.ToneMapping): string {
  if (tm === THREE.ACESFilmicToneMapping) return 'ACESFilmic';
  if (tm === THREE.NeutralToneMapping) return 'Neutral';
  if (tm === THREE.LinearToneMapping) return 'Linear';
  return String(tm);
}

/**
 * Manages live WILD RISE Graphics Quality preset updates, decoupled 5-tier Geometry LOD switching,
 * and strictly independent HDR post-processing across all PineTree LOD assets —
 * NEVER regenerates procedural geometry when switching presets or toggling HDR.
 */
export class PineRenderPipeline {
  readonly capabilities: DeviceRenderCapabilities;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly assets: PineLodAsset[];
  private readonly sharedMats: SharedPineLodMaterials;
  private readonly lights: PineLightRig;

  private viewportWidth: number;
  private viewportHeight: number;
  private currentConfig: ResolvedRenderConfig | null = null;
  private lastRenderMs = 0;

  // Managed EffectComposer state
  private composer: EffectComposer | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private finishPass: ShaderPass | null = null;
  private fxaaPass: ShaderPass | null = null;
  private composerBufferType: THREE.TextureDataType | null = null;
  private composerSamples = -1;
  private composerFailed = false;

  private readonly _bufSize = new THREE.Vector2();

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    assets: PineLodAsset[],
    sharedMats: SharedPineLodMaterials,
    lights: PineLightRig,
    viewportWidth: number,
    viewportHeight: number,
    isSoftwareGl: boolean,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.assets = assets;
    this.sharedMats = sharedMats;
    this.lights = lights;
    this.viewportWidth = Math.max(1, viewportWidth);
    this.viewportHeight = Math.max(1, viewportHeight);
    this.capabilities = probeRenderCapabilities(renderer, isSoftwareGl);
  }

  recommendPreset(): AutoPresetRecommendation {
    return recommendGraphicsPreset(this.capabilities, {
      averageFrameTimeMs: this.lastRenderMs > 0 ? this.lastRenderMs : undefined,
    });
  }

  setShadowFrustumMode(mode: 'all' | 'single'): void {
    const cam = this.lights.keyLight.shadow.camera;
    if (mode === 'all') {
      cam.near = 6;
      cam.far = 175;
      cam.left = -46;
      cam.right = 46;
      cam.top = 34;
      cam.bottom = -34;
    } else {
      cam.near = 10;
      cam.far = 112;
      cam.left = -14;
      cam.right = 14;
      cam.top = 23;
      cam.bottom = -23;
    }
    cam.updateProjectionMatrix();
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private ensureComposer(cfg: ResolvedRenderConfig): void {
    const desiredType: THREE.TextureDataType = cfg.usingHalfFloatBuffer
      ? THREE.HalfFloatType
      : THREE.UnsignedByteType;
    const desiredSamples = cfg.msaaSamples;

    const needsRebuild =
      !this.composer ||
      this.composerBufferType !== desiredType ||
      this.composerSamples !== desiredSamples;

    const drawW = Math.max(1, cfg.targetWidth);
    const drawH = Math.max(1, cfg.targetHeight);

    if (needsRebuild) {
      this.disposeComposer();
      try {
        const rt = new THREE.WebGLRenderTarget(drawW, drawH, {
          type: desiredType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: true,
          stencilBuffer: false,
          samples: desiredSamples,
        });
        rt.texture.name = cfg.usingHalfFloatBuffer ? 'WildRiseHDR_FP16' : 'WildRiseSDR_U8';

        const composer = new EffectComposer(this.renderer, rt);
        composer.setPixelRatio(cfg.effectivePixelRatio);
        composer.setSize(this.viewportWidth, this.viewportHeight);

        const renderPass = new RenderPass(this.scene, this.camera);
        composer.addPass(renderPass);

        const bloomW = Math.max(64, Math.round(drawW / cfg.bloomDivisor));
        const bloomH = Math.max(64, Math.round(drawH / cfg.bloomDivisor));
        const bloomPass = new UnrealBloomPass(
          new THREE.Vector2(bloomW, bloomH),
          cfg.bloomStrength,
          cfg.bloomRadius,
          cfg.bloomThreshold,
        );
        bloomPass.enabled = cfg.bloomEnabled;
        composer.addPass(bloomPass);

        const outputPass = new OutputPass();
        composer.addPass(outputPass);

        const finishPass = new ShaderPass(PineFinishShader);
        composer.addPass(finishPass);

        const fxaaPass = new ShaderPass(FXAAShader);
        composer.addPass(fxaaPass);

        this.composerTarget = rt;
        this.composer = composer;
        this.renderPass = renderPass;
        this.bloomPass = bloomPass;
        this.outputPass = outputPass;
        this.finishPass = finishPass;
        this.fxaaPass = fxaaPass;
        this.composerBufferType = desiredType;
        this.composerSamples = desiredSamples;
        this.composerFailed = false;
      } catch {
        this.disposeComposer();
        this.composerFailed = true;
        return;
      }
    } else if (this.composer) {
      this.composer.setPixelRatio(cfg.effectivePixelRatio);
      this.composer.setSize(this.viewportWidth, this.viewportHeight);
    }

    this.renderer.getDrawingBufferSize(this._bufSize);
    const bw = Math.max(1, this._bufSize.x);
    const bh = Math.max(1, this._bufSize.y);

    if (this.bloomPass) {
      this.bloomPass.enabled = cfg.bloomEnabled;
      this.bloomPass.strength = cfg.bloomStrength;
      this.bloomPass.radius = cfg.bloomRadius;
      this.bloomPass.threshold = cfg.bloomThreshold;
      this.bloomPass.resolution.set(
        Math.max(64, Math.round(bw / cfg.bloomDivisor)),
        Math.max(64, Math.round(bh / cfg.bloomDivisor)),
      );
    }

    if (this.finishPass) {
      const activeFinish =
        cfg.sharpenStrength > 0.001 ||
        cfg.vignetteStrength > 0.001 ||
        Math.abs(cfg.hdrContrast - 1.0) > 0.001 ||
        cfg.hdrVibrance > 0.001;
      this.finishPass.enabled = activeFinish;
      this.finishPass.uniforms['uTexelSize'].value.set(1 / bw, 1 / bh);
      this.finishPass.uniforms['uSharpen'].value = cfg.sharpenStrength;
      this.finishPass.uniforms['uVignette'].value = cfg.vignetteStrength;
      this.finishPass.uniforms['uContrast'].value = cfg.hdrContrast;
      this.finishPass.uniforms['uVibrance'].value = cfg.hdrVibrance;
    }

    if (this.fxaaPass) {
      this.fxaaPass.enabled = cfg.fxaaEnabled;
      this.fxaaPass.uniforms['resolution'].value.set(1 / bw, 1 / bh);
    }
  }

  private applyGeometryLodTier(cfg: ResolvedRenderConfig): void {
    const tier = cfg.geometry.lodTier;
    for (const asset of this.assets) {
      asset.setActiveTier(tier);
    }
  }

  private applyTextureTier(cfg: ResolvedRenderConfig): void {
    const minFilter =
      cfg.textureFilter === 'bilinear'
        ? THREE.LinearFilter
        : cfg.textureFilter === 'mipmap-nearest'
          ? THREE.LinearMipmapNearestFilter
          : THREE.LinearMipmapLinearFilter;

    // Shared HD stylized 512x512 painted maps (kept crisp with clean filtering — never blurry!)
    const hdMaps = [
      this.sharedMats.hdTextures.barkMap,
      this.sharedMats.hdTextures.barkNormal,
      this.sharedMats.hdTextures.barkRoughness,
      this.sharedMats.hdTextures.frondMap,
      this.sharedMats.hdTextures.frondNormal,
      this.sharedMats.hdTextures.frondRoughness,
    ];
    for (const tex of hdMaps) {
      const changed = tex.minFilter !== minFilter || tex.anisotropy !== cfg.anisotropy;
      tex.generateMipmaps = true;
      tex.minFilter = minFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = cfg.anisotropy;
      if (changed) tex.needsUpdate = true;
    }

    // Source high-detail PBR maps used by FHD, QHD, and UHD (QHD/UHD preserved verbatim!)
    for (const asset of this.assets) {
      const { textures, materials } = asset.source;
      materials.bark.map = textures.barkMap;
      materials.frond.map = textures.frondMap;

      const allFullTex = [
        textures.barkMap,
        textures.barkNormal,
        textures.barkRoughness,
        textures.frondMap,
        textures.frondNormal,
        textures.frondRoughness,
      ];
      for (const tex of allFullTex) {
        const changed = tex.minFilter !== minFilter || tex.anisotropy !== cfg.anisotropy;
        tex.generateMipmaps = true;
        tex.minFilter = minFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = cfg.anisotropy;
        if (changed) tex.needsUpdate = true;
      }
    }
  }

  private applyShadowTier(cfg: ResolvedRenderConfig): boolean {
    const { keyLight } = this.lights;

    const prevEnabled = this.renderer.shadowMap.enabled;
    const prevType = this.renderer.shadowMap.type;
    // Three.js r187 PCFShadowMap natively supports variable-radius soft shadow filtering
    const nextType = THREE.PCFShadowMap;

    const uniqueTierKeys: readonly GraphicsPresetId[] = ['SD', 'HD', 'FHD', 'QHD'];

    if (!cfg.shadowsEnabled) {
      this.renderer.shadowMap.enabled = false;
      keyLight.castShadow = false;
      for (const asset of this.assets) {
        for (const k of uniqueTierKeys) {
          const t = asset.tiers[k];
          t.trunk.castShadow = false;
          t.trunk.receiveShadow = false;
          t.branches.castShadow = false;
          t.branches.receiveShadow = false;
          for (const fm of t.foliage) {
            fm.castShadow = false;
            fm.receiveShadow = false;
          }
        }
      }
      if (keyLight.shadow.map) {
        keyLight.shadow.map.dispose();
        keyLight.shadow.map = null;
      }
      return prevEnabled !== false;
    }

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = nextType;
    keyLight.castShadow = true;
    for (const asset of this.assets) {
      for (const k of uniqueTierKeys) {
        const t = asset.tiers[k];
        t.trunk.castShadow = true;
        t.trunk.receiveShadow = true;
        t.branches.castShadow = true;
        t.branches.receiveShadow = true;
        for (const fm of t.foliage) {
          fm.castShadow = cfg.foliageCastShadow;
          fm.receiveShadow = true;
        }
      }
    }

    const sizeChanged =
      keyLight.shadow.mapSize.x !== cfg.shadowMapSize ||
      keyLight.shadow.mapSize.y !== cfg.shadowMapSize;
    keyLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
    keyLight.shadow.radius = cfg.shadowRadius;
    keyLight.shadow.bias = cfg.shadowBias;
    keyLight.shadow.normalBias = cfg.shadowNormalBias;

    if (sizeChanged && keyLight.shadow.map) {
      keyLight.shadow.map.dispose();
      keyLight.shadow.map = null;
    }
    this.renderer.shadowMap.needsUpdate = true;

    return prevEnabled !== true || prevType !== nextType;
  }

  private applyMaterialAndShaderTier(cfg: ResolvedRenderConfig, shadowShaderChanged: boolean): void {
    // Bind scene.environment directly on each material so Three.js r187 respects
    // per-material envMapIntensity instead of overwriting the uniform with scene.environmentIntensity.
    const envTex = this.scene.environment;

    // 1. SD clean opaque cartoon materials (flat-shaded angular shapes, zero blur)
    const sdBarkChanged = shadowShaderChanged || this.sharedMats.sdBark.envMap !== envTex;
    const sdFoliageChanged = shadowShaderChanged || this.sharedMats.sdFoliage.envMap !== envTex;
    this.sharedMats.sdBark.envMap = envTex;
    this.sharedMats.sdBark.envMapIntensity = cfg.hdrActive ? 0.24 : 0.18;
    this.sharedMats.sdFoliage.envMap = envTex;
    this.sharedMats.sdFoliage.envMapIntensity = cfg.hdrActive ? 0.16 : 0.14;
    if (sdBarkChanged) this.sharedMats.sdBark.needsUpdate = true;
    if (sdFoliageChanged) this.sharedMats.sdFoliage.needsUpdate = true;

    // 2. HD smooth stylized-natural painted materials (with drawn leaf rib lines)
    const { hdBark, hdFrond, hdTextures } = this.sharedMats;
    const hdBarkChanged =
      shadowShaderChanged ||
      hdBark.envMap !== envTex ||
      (hdBark.normalMap !== null) !== cfg.barkNormalEnabled ||
      (hdBark.roughnessMap !== null) !== cfg.barkRoughnessEnabled;
    hdBark.envMap = envTex;
    hdBark.normalMap = cfg.barkNormalEnabled ? hdTextures.barkNormal : null;
    hdBark.normalScale.set(cfg.barkNormalScale, cfg.barkNormalScale);
    hdBark.roughnessMap = cfg.barkRoughnessEnabled ? hdTextures.barkRoughness : null;
    hdBark.roughness = cfg.barkRoughnessEnabled ? 1.0 : 0.90;
    hdBark.envMapIntensity = cfg.hdrActive ? 0.32 : 0.26;
    if (hdBarkChanged) hdBark.needsUpdate = true;

    const hdFrondChanged =
      shadowShaderChanged ||
      hdFrond.envMap !== envTex ||
      (hdFrond.normalMap !== null) !== cfg.foliageNormalEnabled ||
      (hdFrond.roughnessMap !== null) !== cfg.foliageRoughnessEnabled ||
      hdFrond.alphaToCoverage !== cfg.foliageAlphaToCoverage;
    hdFrond.envMap = envTex;
    hdFrond.normalMap = cfg.foliageNormalEnabled ? hdTextures.frondNormal : null;
    hdFrond.normalScale.set(cfg.foliageNormalScale, cfg.foliageNormalScale);
    hdFrond.roughnessMap = cfg.foliageRoughnessEnabled ? hdTextures.frondRoughness : null;
    hdFrond.roughness = cfg.foliageRoughnessEnabled ? 1.0 : 0.82;
    hdFrond.alphaTest = Math.max(0.36, cfg.foliageAlphaTest);
    hdFrond.alphaToCoverage = cfg.foliageAlphaToCoverage;
    hdFrond.envMapIntensity = cfg.hdrActive ? 0.14 : 0.16;
    if (hdFrondChanged) hdFrond.needsUpdate = true;
    this.sharedMats.setHdFoliageShaderParams(cfg.foliageSssStrength, cfg.hdrShaderBoost);

    // 3. Source PBR materials (used by FHD, QHD, and UHD — exact original reference values!)
    for (const asset of this.assets) {
      const { materials, textures } = asset.source;
      const { bark, frond } = materials;

      const nextBarkNormal = cfg.barkNormalEnabled ? textures.barkNormal : null;
      const nextBarkRough = cfg.barkRoughnessEnabled ? textures.barkRoughness : null;
      const barkStructureChanged =
        shadowShaderChanged ||
        bark.envMap !== envTex ||
        (bark.normalMap !== null) !== (nextBarkNormal !== null) ||
        (bark.roughnessMap !== null) !== (nextBarkRough !== null);

      bark.envMap = envTex;
      bark.normalMap = nextBarkNormal;
      bark.normalScale.set(cfg.barkNormalScale, cfg.barkNormalScale);
      bark.roughnessMap = nextBarkRough;
      bark.roughness = cfg.barkRoughnessEnabled ? 1.0 : 0.90;
      bark.envMapIntensity = cfg.hdrActive ? 0.36 : cfg.barkNormalEnabled ? 0.30 : 0.18;
      if (barkStructureChanged) bark.needsUpdate = true;

      const nextFrondNormal = cfg.foliageNormalEnabled ? textures.frondNormal : null;
      const nextFrondRough = cfg.foliageRoughnessEnabled ? textures.frondRoughness : null;
      const frondStructureChanged =
        shadowShaderChanged ||
        frond.envMap !== envTex ||
        (frond.normalMap !== null) !== (nextFrondNormal !== null) ||
        (frond.roughnessMap !== null) !== (nextFrondRough !== null) ||
        frond.alphaToCoverage !== cfg.foliageAlphaToCoverage;

      frond.envMap = envTex;
      frond.normalMap = nextFrondNormal;
      frond.normalScale.set(cfg.foliageNormalScale, cfg.foliageNormalScale);
      frond.roughnessMap = nextFrondRough;
      frond.roughness = cfg.foliageRoughnessEnabled ? 1.0 : 0.84;
      frond.alphaTest = cfg.foliageAlphaTest > 0 ? cfg.foliageAlphaTest : 0.42;
      frond.alphaToCoverage = cfg.foliageAlphaToCoverage;
      frond.envMapIntensity = cfg.hdrActive ? 0.14 : cfg.foliageNormalEnabled ? 0.16 : 0.12;
      if (frondStructureChanged) frond.needsUpdate = true;

      materials.setFoliageShaderParams(cfg.foliageSssStrength, cfg.hdrShaderBoost);
    }
  }

  private applyLightingAndColorSpace(cfg: ResolvedRenderConfig): void {
    const { hemiLight, keyLight, fillLight, rimLight } = this.lights;

    hemiLight.intensity = cfg.hemiLightIntensity;
    keyLight.intensity = cfg.keyLightIntensity;
    fillLight.intensity = cfg.fillLightIntensity;
    rimLight.intensity = cfg.rimLightIntensity;
    rimLight.visible = cfg.rimLightIntensity > 0.001;
    this.scene.environmentIntensity = cfg.environmentIntensity;

    // Keep camera far clip synchronized cleanly with preset view distance (never clips close-up trees)
    const desiredFar = Math.max(420, cfg.geometry.viewDistanceMeters + 120);
    if (Math.abs(this.camera.far - desiredFar) > 1) {
      this.camera.far = desiredFar;
      this.camera.updateProjectionMatrix();
    }

    this.renderer.toneMapping =
      cfg.toneMapping === 'aces-filmic'
        ? THREE.ACESFilmicToneMapping
        : THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = cfg.toneMappingExposure;

    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext & {
        drawingBufferColorSpace?: string;
      };
      if ('drawingBufferColorSpace' in gl) {
        gl.drawingBufferColorSpace = cfg.useWideGamutP3 ? 'display-p3' : 'srgb';
      }
    } catch {
      // Leave default sRGB drawing buffer
    }
  }

  /**
   * Applies preset + independent HDR state immediately with ZERO geometry regeneration.
   * Optional `geometryPresetOverride` allows testing/running decoupled geometry LOD vs rendering tier.
   */
  apply(
    preset: GraphicsPresetId,
    hdrRequested: boolean,
    geometryPresetOverride?: GraphicsPresetId,
  ): ResolvedRenderConfig {
    this.capabilities.devicePixelRatio = Math.max(1, window.devicePixelRatio || 1);

    const cfg = resolveRenderConfig(
      preset,
      hdrRequested,
      this.viewportWidth,
      this.viewportHeight,
      this.capabilities,
      geometryPresetOverride,
    );

    // 1. Switch pre-built Geometry LOD group visibility instantaneously (HDR never affects this!)
    this.applyGeometryLodTier(cfg);

    // 2. Update internal WebGL drawing buffer resolution
    this.renderer.setPixelRatio(cfg.effectivePixelRatio);
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);

    // 3. Shadows (OFF strictly in SD; ON with progressive quality in HD/FHD/QHD/UHD)
    const shadowShaderChanged = this.applyShadowTier(cfg);

    // 4. Textures & filtering tier
    this.applyTextureTier(cfg);

    // 5. Lighting, camera view distance, tone mapping, and HDR wide gamut
    this.applyLightingAndColorSpace(cfg);

    // 6. Materials & live custom foliage shader uniforms
    this.applyMaterialAndShaderTier(cfg, shadowShaderChanged);

    // 7. Managed EffectComposer (AA, FP16 HDR pipeline, linear bloom, finish shader)
    if (cfg.useComposer) {
      this.composerFailed = false;
      this.ensureComposer(cfg);
    } else {
      this.disposeComposer();
    }

    this.currentConfig = cfg;
    return cfg;
  }

  /**
   * Updates per-tree LOD tier (e.g., from DistanceLodController in open-world camera motion)
   * without touching rendering settings or HDR.
   */
  setTreeLodTier(assetIndex: number, tier: GraphicsPresetId): boolean {
    const asset = this.assets[assetIndex];
    if (!asset || asset.activeTier === tier) return false;
    asset.setActiveTier(tier);
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    return true;
  }

  resize(width: number, height: number): void {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    if (this.currentConfig) {
      this.apply(
        this.currentConfig.preset,
        this.currentConfig.hdrRequested,
        this.currentConfig.geometry.lodTier !== this.currentConfig.preset
          ? this.currentConfig.geometry.lodTier
          : undefined,
      );
    }
  }

  render(): void {
    const t0 = performance.now();
    const cfg = this.currentConfig;
    if (cfg && cfg.useComposer && this.composer && !this.composerFailed) {
      try {
        this.composer.render();
        this.lastRenderMs = Number((performance.now() - t0).toFixed(2));
        return;
      } catch {
        this.composerFailed = true;
        this.disposeComposer();
      }
    }
    this.renderer.render(this.scene, this.camera);
    this.lastRenderMs = Number((performance.now() - t0).toFixed(2));
  }

  getSnapshot(): LiveRenderSnapshot {
    const cfg =
      this.currentConfig ??
      resolveRenderConfig('HD', false, this.viewportWidth, this.viewportHeight, this.capabilities);
    this.renderer.getDrawingBufferSize(this._bufSize);

    const composerActive = Boolean(cfg.useComposer && this.composer && !this.composerFailed);
    const bufferType: LiveRenderSnapshot['bufferType'] = !composerActive
      ? 'DirectCanvas'
      : this.composerBufferType === THREE.HalfFloatType
        ? 'HalfFloatType'
        : 'UnsignedByteType';

    const refAsset = this.assets[0];
    const activeTier = cfg.geometry.lodTier;
    const isSd = activeTier === 'SD';
    const isHd = activeTier === 'HD';
    const activeBark = isSd
      ? this.sharedMats.sdBark
      : isHd
        ? this.sharedMats.hdBark
        : refAsset.source.materials.bark;
    const activeFrond = isSd
      ? this.sharedMats.sdFoliage
      : isHd
        ? this.sharedMats.hdFrond
        : refAsset.source.materials.frond;

    let activeTriangles = 0;
    let activeDrawCalls = 0;
    let estimatedActiveGeometryBytes = 0;
    let estimatedPooledGeometryBytes = 0;
    const perTreeLodTiers: Record<string, GraphicsPresetId> = {};

    for (const asset of this.assets) {
      perTreeLodTiers[asset.id] = asset.activeTier;
      estimatedPooledGeometryBytes += asset.sourceGeometryBytes + asset.extraLodGeometryBytes;
      if (asset.rootGroup.visible) {
        const tm = asset.tiers[asset.activeTier].metrics;
        activeTriangles += tm.totalTriangles;
        activeDrawCalls += tm.drawCalls;
        estimatedActiveGeometryBytes += tm.estimatedGeometryBytes;
      }
    }

    // 6 procedural 512x512 RGBA mipmapped textures per source tree variant
    const estimatedSourceTextureBytes = Math.round(this.assets.length * 6 * 512 * 512 * 4 * 1.333);
    const { keyLight, rimLight } = this.lights;

    return {
      preset: cfg.preset,
      lodTier: cfg.geometry.lodTier,
      foliageStyle: cfg.geometry.foliageStyle,
      usesOriginalSourceGeometry: cfg.geometry.usesOriginalSourceGeometry,
      activeTriangles,
      activeDrawCalls,
      perTreeLodTiers,
      referenceLodMetrics: {
        SD: { ...refAsset.tiers.SD.metrics },
        HD: { ...refAsset.tiers.HD.metrics },
        FHD: { ...refAsset.tiers.FHD.metrics },
        QHD: { ...refAsset.tiers.QHD.metrics },
        UHD: { ...refAsset.tiers.UHD.metrics },
      },
      estimatedActiveGeometryBytes,
      estimatedPooledGeometryBytes,
      estimatedSourceTextureBytes,
      estimatedSharedLodTextureBytes: this.sharedMats.estimatedTextureBytes,
      lightingQuality: cfg.lightingQuality,
      ambientOcclusion: cfg.ambientOcclusion,
      reflectionQuality: cfg.reflectionQuality,
      viewDistanceMeters: cfg.geometry.viewDistanceMeters,
      environmentDetail: cfg.geometry.environmentDetail,
      hdrRequested: cfg.hdrRequested,
      hdrActive: cfg.hdrActive,
      usingHalfFloatBuffer: bufferType === 'HalfFloatType',
      hdrFallback: cfg.hdrActive && bufferType !== 'HalfFloatType',
      composerActive,
      bufferType,
      drawingBufferWidth: Math.round(this._bufSize.x),
      drawingBufferHeight: Math.round(this._bufSize.y),
      effectivePixelRatio: Number(this.renderer.getPixelRatio().toFixed(3)),
      shadowsEnabled: this.renderer.shadowMap.enabled,
      shadowMapSize: this.renderer.shadowMap.enabled ? keyLight.shadow.mapSize.x : 0,
      shadowMapType: shadowTypeLabel(this.renderer.shadowMap.enabled, this.renderer.shadowMap.type),
      keyLightCastShadow: keyLight.castShadow,
      foliageCastShadow: this.assets.every((a) =>
        a.tiers[a.activeTier].foliage.every((m) => m.castShadow),
      ),
      textureResolution: cfg.textureResolution,
      textureFilter: cfg.textureFilter,
      anisotropy: cfg.anisotropy,
      barkNormalEnabled: activeBark.normalMap !== null,
      barkRoughnessEnabled: activeBark.roughnessMap !== null,
      barkNormalScale: activeBark.normalMap ? Number(activeBark.normalScale.x.toFixed(2)) : 0,
      foliageNormalEnabled: activeFrond.normalMap !== null,
      foliageRoughnessEnabled: activeFrond.roughnessMap !== null,
      foliageNormalScale: activeFrond.normalMap ? Number(activeFrond.normalScale.x.toFixed(2)) : 0,
      foliageAlphaTest: isSd ? 0 : Number(activeFrond.alphaTest.toFixed(2)),
      foliageAlphaToCoverage: activeFrond.alphaToCoverage,
      foliageSssStrength: cfg.foliageSssStrength,
      msaaSamples: composerActive ? Math.max(0, this.composerSamples) : 0,
      fxaaEnabled: Boolean(composerActive && this.fxaaPass?.enabled),
      aaLabel: composerActive ? cfg.effectiveAaLabel : 'None',
      bloomEnabled: Boolean(composerActive && this.bloomPass?.enabled),
      bloomStrength: composerActive && this.bloomPass?.enabled ? this.bloomPass.strength : 0,
      sharpenStrength: composerActive && this.finishPass?.enabled ? cfg.sharpenStrength : 0,
      vignetteStrength: composerActive && this.finishPass?.enabled ? cfg.vignetteStrength : 0,
      toneMapping: toneMappingLabel(this.renderer.toneMapping),
      toneMappingExposure: Number(this.renderer.toneMappingExposure.toFixed(2)),
      keyLightIntensity: Number(keyLight.intensity.toFixed(2)),
      rimLightIntensity: rimLight.visible ? Number(rimLight.intensity.toFixed(2)) : 0,
      environmentIntensity: Number(this.scene.environmentIntensity.toFixed(3)),
      drawingBufferColorSpace: String(
        (
          this.renderer.getContext() as WebGL2RenderingContext & {
            drawingBufferColorSpace?: string;
          }
        ).drawingBufferColorSpace ?? 'srgb',
      ),
      lastRenderMs: this.lastRenderMs,
      rendererInfo: {
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
      },
      autoRecommendation: this.recommendPreset(),
      geometryUuids: this.assets.flatMap((a) => a.allGeometryUuids),
      capabilities: { ...this.capabilities },
    };
  }

  private disposeComposer(): void {
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.finishPass?.dispose();
    this.fxaaPass?.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    this.bloomPass = null;
    this.outputPass = null;
    this.finishPass = null;
    this.fxaaPass = null;
    this.renderPass = null;
    this.composer = null;
    this.composerTarget = null;
    this.composerBufferType = null;
    this.composerSamples = -1;
  }

  dispose(): void {
    this.disposeComposer();
  }
}
