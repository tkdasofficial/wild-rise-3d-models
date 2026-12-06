/**
 * WILD RISE — Centralized Graphics Quality, Geometry LOD & HDR Configuration.
 *
 * Strictly separates:
 *   1. GeometryLodSettings (polygon complexity, clustering, branch/foliage detail)
 *   2. RenderingQualitySettings (resolution, shadows, lighting, AO, reflections, AA, post-FX)
 *   3. Independent HDR toggle (never alters geometry LOD, polygon count, or shadow enablement)
 *
 * Zero DOM/WebGL imports so all tier progressions, Auto-mode device evaluation,
 * persistence, and low-end Android clamping rules are fast and unit-testable in Node.
 */

export type GraphicsPresetId = 'SD' | 'HD' | 'FHD' | 'QHD' | 'UHD';

export const GRAPHICS_PRESETS: readonly GraphicsPresetId[] = [
  'SD',
  'HD',
  'FHD',
  'QHD',
  'UHD',
] as const;

export const DEFAULT_GRAPHICS_PRESET: GraphicsPresetId = 'HD';
export const DEFAULT_HDR_ENABLED = false;

export const GRAPHICS_STORAGE_KEY = 'wildrise.graphics.settings.v1';

export type ShadowAlgorithm = 'none' | 'pcf' | 'pcf-soft';
export type TextureFilterMode = 'bilinear' | 'mipmap-nearest' | 'trilinear';
export type AntiAliasingMode = 'none' | 'fxaa' | 'msaa-2x-fxaa' | 'msaa-4x' | 'msaa-max-fxaa';
export type LightingQualityTier = 'basic' | 'standard' | 'high' | 'very-high' | 'ultra';
export type AmbientOcclusionTier = 'off' | 'vertex' | 'vertex-cavity' | 'high' | 'ultra';
export type ReflectionQualityTier = 'minimal' | 'low' | 'medium' | 'high' | 'ultra';
export type FoliageStyleTier = 'sd-angular-cartoon' | 'hd-smooth-stylized' | 'fhd-subdivided-natural' | 'source-reference';
export type FoliageOverdrawTier = 'minimal-opaque' | 'low-stylized' | 'medium-cutout' | 'full' | 'full-a2c';

/**
 * Separated Geometry LOD configuration per preset.
 * Note: QHD and UHD share the exact untouched source-reference geometry.
 * HDR never mutates any field here.
 */
export interface GeometryLodSettings {
  lodTier: GraphicsPresetId;
  foliageStyle: FoliageStyleTier;
  /** True when the original untouched high-quality source asset mesh is rendered verbatim. */
  usesOriginalSourceGeometry: boolean;
  /** Pine trunk topology hints. */
  trunkRadialSegments: number;
  trunkVerticalRings: number;
  /** Branch detail hints. */
  includeSecondaryBranches: boolean;
  minSecondaryBranchLength: number;
  maxBranchTubularSegments: number;
  maxBranchRadialSegments: number;
  /** Target leaf/blade shapes grouped per branch cluster in SD angular cartoon mode. */
  sdBladesPerPrimaryMin: number;
  sdBladesPerPrimaryMax: number;
  /** Distance-LOD scale multiplier for open-world streaming. */
  lodDistanceMultiplier: number;
  /** Environment object density scale [0..1] for open-world scatter (grass, pebbles, props). */
  environmentDetail: number;
  /** Maximum active view distance in meters. */
  viewDistanceMeters: number;
  /** Chunk streaming load radius in grid cells around the camera. */
  chunkLoadRadius: number;
  /** Target asset/texture memory budget in megabytes. */
  maxTextureMemoryMB: number;
  /** Foliage transparency / overdraw budget tier. */
  foliageOverdraw: FoliageOverdrawTier;
}

/**
 * Unified per-preset profile containing both Rendering Quality settings
 * and its decoupled GeometryLodSettings block.
 */
export interface GraphicsPresetProfile {
  id: GraphicsPresetId;
  label: string;
  /** Decoupled geometry LOD tier specification. */
  geometry: GeometryLodSettings;
  /** Target internal resolution multiplier applied before DPR & device caps. */
  resolutionScale: number;
  /** Hard cap on effective pixel ratio (prevents OOM on 3x/4x mobile screens). */
  maxPixelRatio: number;
  /** Hard cap on total rendered megapixels (protects low-end mobile GPUs). */
  maxMegapixels: number;
  /** Shadows disabled strictly on SD, enabled on HD/FHD/QHD/UHD. */
  shadowsEnabled: boolean;
  /** Target directional shadow map resolution (px). 0 when shadows are OFF. */
  shadowMapSize: number;
  /** Shadow filtering algorithm. */
  shadowAlgorithm: ShadowAlgorithm;
  /** Soft shadow filter radius (PCF). */
  shadowRadius: number;
  /** Depth & normal bias tuned per shadow map resolution. */
  shadowBias: number;
  shadowNormalBias: number;
  /** High-level centralized rendering quality tiers. */
  lightingQuality: LightingQualityTier;
  ambientOcclusion: AmbientOcclusionTier;
  reflectionQuality: ReflectionQualityTier;
  /** Target texture sampling size (px). SD downsamples non-stylized maps to 256px. */
  textureResolution: 256 | 512;
  /** Texture minification/mipmap filter tier. */
  textureFilter: TextureFilterMode;
  /** Requested anisotropic filtering level (clamped to device maxAnisotropy). */
  anisotropy: number;
  /** Foliage rendering quality parameters. */
  foliageNormalEnabled: boolean;
  foliageRoughnessEnabled: boolean;
  foliageNormalScale: number;
  foliageAlphaTest: number;
  foliageCastShadow: boolean;
  foliageAlphaToCoverage: boolean;
  /** Subsurface translucency & wrap-diffuse strength in custom foliage shader. */
  foliageSssStrength: number;
  /** Bark material & shader quality parameters. */
  barkNormalEnabled: boolean;
  barkRoughnessEnabled: boolean;
  barkNormalScale: number;
  /** Studio IBL environment map intensity (before HDR boost). */
  environmentIntensity: number;
  /** Crisp backlight rim light intensity (0 disables extra directional light in SD). */
  rimLightIntensity: number;
  /** Anti-aliasing configuration. */
  aaMode: AntiAliasingMode;
  msaaSamples: number;
  fxaaEnabled: boolean;
  /** Subtle post-processing finish effects (sharpening + studio vignette). */
  sharpenStrength: number;
  vignetteStrength: number;
  /** Whether this preset benefits from running through the EffectComposer even in SDR. */
  useComposerInSdr: boolean;
  /** Relative bloom resolution divisor when HDR is enabled (higher = faster). */
  hdrBloomDivisor: number;
  /** Numeric rank for monotonic comparisons in tests. */
  qualityRank: number;
}

export const GRAPHICS_PRESET_PROFILES: Record<GraphicsPresetId, GraphicsPresetProfile> = {
  SD: {
    id: 'SD',
    label: 'Standard Definition',
    geometry: {
      lodTier: 'SD',
      foliageStyle: 'sd-angular-cartoon',
      usesOriginalSourceGeometry: false,
      trunkRadialSegments: 6,
      trunkVerticalRings: 8,
      includeSecondaryBranches: false,
      minSecondaryBranchLength: Infinity,
      maxBranchTubularSegments: 1,
      maxBranchRadialSegments: 3,
      sdBladesPerPrimaryMin: 10,
      sdBladesPerPrimaryMax: 18,
      lodDistanceMultiplier: 0.55,
      environmentDetail: 0.45,
      viewDistanceMeters: 140,
      chunkLoadRadius: 2,
      maxTextureMemoryMB: 64,
      foliageOverdraw: 'minimal-opaque',
    },
    // Kept crisp (0.72x instead of blurry 0.50x) so simplified cartoon geometry stays sharp & clean!
    resolutionScale: 0.72,
    maxPixelRatio: 0.85,
    maxMegapixels: 1.05,
    shadowsEnabled: false,
    shadowMapSize: 0,
    shadowAlgorithm: 'none',
    shadowRadius: 0,
    shadowBias: 0,
    shadowNormalBias: 0,
    lightingQuality: 'basic',
    ambientOcclusion: 'off',
    reflectionQuality: 'minimal',
    textureResolution: 256,
    textureFilter: 'bilinear',
    anisotropy: 1,
    foliageNormalEnabled: false,
    foliageRoughnessEnabled: false,
    foliageNormalScale: 0,
    foliageAlphaTest: 0.0, // Opaque angular low-poly clusters eliminate alpha overdraw completely
    foliageCastShadow: false,
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.0,
    barkNormalEnabled: false,
    barkRoughnessEnabled: false,
    barkNormalScale: 0,
    environmentIntensity: 0.16,
    rimLightIntensity: 0.0,
    aaMode: 'none',
    msaaSamples: 0,
    fxaaEnabled: false,
    sharpenStrength: 0.0,
    vignetteStrength: 0.0,
    useComposerInSdr: false,
    hdrBloomDivisor: 4,
    qualityRank: 0,
  },
  HD: {
    id: 'HD',
    label: 'High Definition',
    geometry: {
      lodTier: 'HD',
      foliageStyle: 'hd-smooth-stylized',
      usesOriginalSourceGeometry: false,
      trunkRadialSegments: 8,
      trunkVerticalRings: 11,
      includeSecondaryBranches: true,
      minSecondaryBranchLength: 1.28,
      maxBranchTubularSegments: 2,
      maxBranchRadialSegments: 3,
      sdBladesPerPrimaryMin: 0,
      sdBladesPerPrimaryMax: 0,
      lodDistanceMultiplier: 0.78,
      environmentDetail: 0.68,
      viewDistanceMeters: 240,
      chunkLoadRadius: 3,
      maxTextureMemoryMB: 128,
      foliageOverdraw: 'low-stylized',
    },
    resolutionScale: 0.86,
    maxPixelRatio: 1.15,
    maxMegapixels: 1.65,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowAlgorithm: 'pcf',
    shadowRadius: 1.4,
    shadowBias: -0.0005,
    shadowNormalBias: 0.065,
    lightingQuality: 'standard',
    ambientOcclusion: 'vertex',
    reflectionQuality: 'low',
    textureResolution: 512,
    textureFilter: 'mipmap-nearest',
    anisotropy: 2,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.30,
    foliageAlphaTest: 0.42,
    foliageCastShadow: true,
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.28,
    barkNormalEnabled: true,
    barkRoughnessEnabled: true,
    barkNormalScale: 0.62,
    environmentIntensity: 0.26,
    rimLightIntensity: 0.38,
    aaMode: 'fxaa',
    msaaSamples: 0,
    fxaaEnabled: true,
    sharpenStrength: 0.0,
    vignetteStrength: 0.0,
    useComposerInSdr: true,
    hdrBloomDivisor: 3,
    qualityRank: 1,
  },
  FHD: {
    id: 'FHD',
    label: 'Full High Definition',
    geometry: {
      lodTier: 'FHD',
      foliageStyle: 'fhd-subdivided-natural',
      usesOriginalSourceGeometry: false,
      trunkRadialSegments: 10,
      trunkVerticalRings: 13,
      includeSecondaryBranches: true,
      minSecondaryBranchLength: 0.0,
      maxBranchTubularSegments: 2,
      maxBranchRadialSegments: 4,
      sdBladesPerPrimaryMin: 0,
      sdBladesPerPrimaryMax: 0,
      lodDistanceMultiplier: 1.0,
      environmentDetail: 0.85,
      viewDistanceMeters: 360,
      chunkLoadRadius: 4,
      maxTextureMemoryMB: 256,
      foliageOverdraw: 'medium-cutout',
    },
    resolutionScale: 1.00,
    maxPixelRatio: 1.50,
    maxMegapixels: 2.60,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 2.2,
    shadowBias: -0.0004,
    shadowNormalBias: 0.055,
    lightingQuality: 'high',
    ambientOcclusion: 'vertex-cavity',
    reflectionQuality: 'medium',
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 4,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.46,
    foliageAlphaTest: 0.38,
    foliageCastShadow: true,
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.48,
    barkNormalEnabled: true,
    barkRoughnessEnabled: true,
    barkNormalScale: 1.15,
    environmentIntensity: 0.34,
    rimLightIntensity: 0.54,
    aaMode: 'msaa-2x-fxaa',
    msaaSamples: 2,
    fxaaEnabled: true,
    sharpenStrength: 0.08,
    vignetteStrength: 0.05,
    useComposerInSdr: true,
    hdrBloomDivisor: 2,
    qualityRank: 2,
  },
  // QHD — PRESERVED EXACTLY AS REFERENCE QUALITY LEVEL
  QHD: {
    id: 'QHD',
    label: 'Quad High Definition',
    geometry: {
      lodTier: 'QHD',
      foliageStyle: 'source-reference',
      usesOriginalSourceGeometry: true,
      trunkRadialSegments: 12,
      trunkVerticalRings: 16,
      includeSecondaryBranches: true,
      minSecondaryBranchLength: 0.0,
      maxBranchTubularSegments: 3,
      maxBranchRadialSegments: 5,
      sdBladesPerPrimaryMin: 0,
      sdBladesPerPrimaryMax: 0,
      lodDistanceMultiplier: 1.35,
      environmentDetail: 1.0,
      viewDistanceMeters: 500,
      chunkLoadRadius: 5,
      maxTextureMemoryMB: 384,
      foliageOverdraw: 'full',
    },
    resolutionScale: 1.30,
    maxPixelRatio: 2.00,
    maxMegapixels: 4.50,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 3.0,
    shadowBias: -0.00032,
    shadowNormalBias: 0.045,
    lightingQuality: 'very-high',
    ambientOcclusion: 'high',
    reflectionQuality: 'high',
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 8,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.54,
    foliageAlphaTest: 0.36,
    foliageCastShadow: true,
    // Disabled: correlated 4x MSAA alpha-to-coverage leaks bright sky backdrop through stacked thin pine needles
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.60,
    barkNormalEnabled: true,
    barkRoughnessEnabled: true,
    barkNormalScale: 1.32,
    environmentIntensity: 0.40,
    rimLightIntensity: 0.64,
    aaMode: 'msaa-4x',
    msaaSamples: 4,
    fxaaEnabled: false,
    sharpenStrength: 0.16,
    vignetteStrength: 0.09,
    useComposerInSdr: true,
    hdrBloomDivisor: 2,
    qualityRank: 3,
  },
  // UHD — PRESERVED EXACTLY AS MAXIMUM QUALITY LEVEL
  UHD: {
    id: 'UHD',
    label: 'Ultra High Definition',
    geometry: {
      lodTier: 'UHD',
      foliageStyle: 'source-reference',
      usesOriginalSourceGeometry: true,
      trunkRadialSegments: 12,
      trunkVerticalRings: 16,
      includeSecondaryBranches: true,
      minSecondaryBranchLength: 0.0,
      maxBranchTubularSegments: 3,
      maxBranchRadialSegments: 5,
      sdBladesPerPrimaryMin: 0,
      sdBladesPerPrimaryMax: 0,
      lodDistanceMultiplier: 1.75,
      environmentDetail: 1.0,
      viewDistanceMeters: 650,
      chunkLoadRadius: 6,
      maxTextureMemoryMB: 512,
      foliageOverdraw: 'full-a2c',
    },
    resolutionScale: 1.65,
    maxPixelRatio: 2.50,
    maxMegapixels: 8.50,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 3.8,
    shadowBias: -0.00024,
    shadowNormalBias: 0.036,
    lightingQuality: 'ultra',
    ambientOcclusion: 'ultra',
    reflectionQuality: 'ultra',
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 16,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.62,
    foliageAlphaTest: 0.34,
    foliageCastShadow: true,
    // Disabled: correlated MSAA alpha-to-coverage leaks bright sky backdrop through stacked thin pine needles
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.72,
    barkNormalEnabled: true,
    barkRoughnessEnabled: true,
    barkNormalScale: 1.46,
    environmentIntensity: 0.46,
    rimLightIntensity: 0.74,
    aaMode: 'msaa-max-fxaa',
    msaaSamples: 8,
    fxaaEnabled: true,
    sharpenStrength: 0.24,
    vignetteStrength: 0.12,
    useComposerInSdr: true,
    hdrBloomDivisor: 1.5,
    qualityRank: 4,
  },
};

export interface DeviceRenderCapabilities {
  isWebGL2: boolean;
  isSoftwareGl: boolean;
  isLowEndMobile: boolean;
  devicePixelRatio: number;
  maxTextureSize: number;
  maxRenderbufferSize: number;
  maxAnisotropy: number;
  /** Maximum supported MSAA samples for 8-bit UnsignedByte WebGL2 render targets. */
  maxSamplesSdr: number;
  /** Maximum supported MSAA samples for 16-bit HalfFloat WebGL2 render targets. */
  maxSamplesHdr: number;
  /** True when RGBA16F floating-point framebuffer passes completeness test. */
  supportsHalfFloatRT: boolean;
  /** True when the user's screen reports CSS `(dynamic-range: high)`. */
  supportsDisplayHdr: boolean;
  /** True when Display-P3 wide color gamut is supported by the screen. */
  supportsDisplayP3: boolean;
  /** Optional RAM reported by navigator.deviceMemory (GB). */
  deviceMemoryGB?: number;
  /** Optional logical CPU core count (never trusted alone for GPU features). */
  hardwareConcurrency?: number;
  /** Optional unmasked GPU renderer string for capability heuristics. */
  gpuRenderer?: string;
}

export interface PerformanceThermalHints {
  /** Recent smoothed frame time in milliseconds (e.g., 16.6 = 60 FPS, 33.3 = 30 FPS). */
  averageFrameTimeMs?: number;
  /** Optional thermal throttling signal from platform APIs. */
  thermalState?: 'nominal' | 'fair' | 'serious' | 'critical';
  /** True when device reports reduced battery / power-saver mode. */
  lowPowerMode?: boolean;
}

export interface AutoPresetRecommendation {
  preset: GraphicsPresetId;
  reason: string;
  gpuScore: number;
}

/**
 * Evaluates actual GPU features, VRAM/RAM limits, rendering support, and optional
 * thermal/performance hints to recommend an appropriate WILD RISE preset.
 * Never assumes a high CPU core count implies high GPU capability.
 */
export function recommendGraphicsPreset(
  caps: DeviceRenderCapabilities,
  hints?: PerformanceThermalHints,
): AutoPresetRecommendation {
  // Software rasterizer or WebGL1 legacy drivers -> SD/HD safe floor
  if (caps.isSoftwareGl) {
    return { preset: 'HD', reason: 'software-webgl-balanced', gpuScore: 25 };
  }
  if (!caps.isWebGL2 || caps.maxTextureSize <= 2048 || caps.maxRenderbufferSize <= 2048) {
    return { preset: 'SD', reason: 'limited-gpu-limits-or-webgl1', gpuScore: 15 };
  }

  const mem = caps.deviceMemoryGB ?? (caps.isLowEndMobile ? 3 : 8);
  const gpu = (caps.gpuRenderer ?? '').toLowerCase();

  // Base GPU capability score strictly driven by verified GPU features (not CPU cores!)
  let score = 0;
  if (caps.maxTextureSize >= 16384) score += 28;
  else if (caps.maxTextureSize >= 8192) score += 20;
  else if (caps.maxTextureSize >= 4096) score += 12;

  if (caps.maxSamplesSdr >= 8) score += 20;
  else if (caps.maxSamplesSdr >= 4) score += 14;
  else if (caps.maxSamplesSdr >= 2) score += 8;

  if (caps.maxAnisotropy >= 16) score += 16;
  else if (caps.maxAnisotropy >= 8) score += 11;
  else if (caps.maxAnisotropy >= 4) score += 6;

  if (caps.supportsHalfFloatRT) score += 14;
  if (caps.maxSamplesHdr >= 4) score += 8;

  // Device RAM gating (critical for open-world chunk & texture streaming on Android)
  if (mem <= 2) score = Math.min(score, 18);
  else if (mem <= 3) score = Math.min(score, 32);
  else if (mem <= 4) score = Math.min(score, 48);
  else if (mem >= 8) score += 10;

  if (caps.isLowEndMobile) {
    score = Math.min(score, 42);
  }

  // Known ultra-budget mobile GPU penalty
  if (/mali-g31|mali-g52|mali-t|adreno.*(3\d\d|4\d\d|50\d|51\d|610)|powervr ge8/i.test(gpu)) {
    score = Math.min(score, 34);
  }

  // Thermal & power constraints
  if (hints?.lowPowerMode) score -= 18;
  if (hints?.thermalState === 'fair') score -= 10;
  if (hints?.thermalState === 'serious') score -= 24;
  if (hints?.thermalState === 'critical') score -= 45;

  // Live frame-time backoff
  if (typeof hints?.averageFrameTimeMs === 'number') {
    if (hints.averageFrameTimeMs > 42) score -= 26;
    else if (hints.averageFrameTimeMs > 28) score -= 14;
  }

  const clamped = Math.max(0, Math.min(100, score));

  if (clamped < 28) {
    return { preset: 'SD', reason: 'low-memory-or-budget-gpu', gpuScore: clamped };
  }
  if (clamped < 52) {
    return { preset: 'HD', reason: 'entry-mid-device', gpuScore: clamped };
  }
  if (clamped < 74) {
    return { preset: 'FHD', reason: 'mid-high-gpu', gpuScore: clamped };
  }
  if (clamped < 90) {
    return { preset: 'QHD', reason: 'high-end-gpu', gpuScore: clamped };
  }
  return { preset: 'UHD', reason: 'flagship-gpu-headroom', gpuScore: clamped };
}

export interface PersistedGraphicsSettings {
  preset: GraphicsPresetId;
  hdrEnabled: boolean;
  /** True only when user explicitly enables Auto detection; manual clicks set this false. */
  autoMode: boolean;
  /** Timestamp (ms) of last user choice. */
  updatedAt: number;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function isValidPreset(value: unknown): value is GraphicsPresetId {
  return typeof value === 'string' && (GRAPHICS_PRESETS as readonly string[]).includes(value);
}

/**
 * Safely reads saved graphics settings (preset + independent HDR toggle).
 * Falls back cleanly to HD + HDR OFF if unavailable or corrupted.
 */
export function loadPersistedGraphicsSettings(
  storage?: StorageLike | null,
): PersistedGraphicsSettings {
  const fallback: PersistedGraphicsSettings = {
    preset: DEFAULT_GRAPHICS_PRESET,
    hdrEnabled: DEFAULT_HDR_ENABLED,
    autoMode: false,
    updatedAt: 0,
  };
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
          ? globalThis.localStorage
          : null;
    if (!target) return fallback;
    const raw = target.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedGraphicsSettings>;
    return {
      preset: isValidPreset(parsed.preset) ? parsed.preset : DEFAULT_GRAPHICS_PRESET,
      hdrEnabled: typeof parsed.hdrEnabled === 'boolean' ? parsed.hdrEnabled : DEFAULT_HDR_ENABLED,
      autoMode: typeof parsed.autoMode === 'boolean' ? parsed.autoMode : false,
      updatedAt: typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0,
    };
  } catch {
    return fallback;
  }
}

/**
 * Safely persists graphics preset & independent HDR toggle.
 */
export function savePersistedGraphicsSettings(
  settings: Omit<PersistedGraphicsSettings, 'updatedAt'>,
  storage?: StorageLike | null,
): boolean {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
          ? globalThis.localStorage
          : null;
    if (!target) return false;
    const payload: PersistedGraphicsSettings = {
      preset: isValidPreset(settings.preset) ? settings.preset : DEFAULT_GRAPHICS_PRESET,
      hdrEnabled: Boolean(settings.hdrEnabled),
      autoMode: Boolean(settings.autoMode),
      updatedAt: Date.now(),
    };
    target.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export interface ResolvedRenderConfig {
  preset: GraphicsPresetId;
  /** Decoupled Geometry LOD settings (strictly unchanged by HDR!). */
  geometry: GeometryLodSettings;
  hdrRequested: boolean;
  /** True when HDR rendering mode (wide-range lighting + ACES filmic + bloom/grade) is active. */
  hdrActive: boolean;
  /** True when genuine 16-bit HalfFloatType linear HDR framebuffer is in use. */
  usingHalfFloatBuffer: boolean;
  /** True if user turned HDR ON on hardware lacking RGBA16F FBO support (graceful fallback). */
  hdrFallback: boolean;
  /** Use EffectComposer offscreen pipeline vs direct canvas render. */
  useComposer: boolean;
  /** Target internal pixel ratio passed to renderer/composer. */
  effectivePixelRatio: number;
  /** Predicted internal drawing buffer dimensions (px). */
  targetWidth: number;
  targetHeight: number;
  /** Shadows (strictly false ONLY for SD!). */
  shadowsEnabled: boolean;
  shadowMapSize: number;
  shadowAlgorithm: ShadowAlgorithm;
  shadowRadius: number;
  shadowBias: number;
  shadowNormalBias: number;
  /** Centralized rendering tiers. */
  lightingQuality: LightingQualityTier;
  ambientOcclusion: AmbientOcclusionTier;
  reflectionQuality: ReflectionQualityTier;
  /** Textures. */
  textureResolution: 256 | 512;
  textureFilter: TextureFilterMode;
  anisotropy: number;
  /** Materials & foliage shaders. */
  foliageNormalEnabled: boolean;
  foliageRoughnessEnabled: boolean;
  foliageNormalScale: number;
  foliageAlphaTest: number;
  foliageCastShadow: boolean;
  foliageAlphaToCoverage: boolean;
  foliageSssStrength: number;
  barkNormalEnabled: boolean;
  barkRoughnessEnabled: boolean;
  barkNormalScale: number;
  /** Anti-aliasing. */
  msaaSamples: number;
  fxaaEnabled: boolean;
  effectiveAaLabel: string;
  /** Lighting & HDR physical range parameters. */
  toneMapping: 'neutral' | 'aces-filmic';
  toneMappingExposure: number;
  keyLightIntensity: number;
  hemiLightIntensity: number;
  fillLightIntensity: number;
  rimLightIntensity: number;
  environmentIntensity: number;
  /** Post-processing effects. */
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  bloomDivisor: number;
  sharpenStrength: number;
  vignetteStrength: number;
  hdrContrast: number;
  hdrVibrance: number;
  hdrShaderBoost: number;
  useWideGamutP3: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function nearestPowerOfTwoDown(v: number): number {
  if (v <= 0) return 0;
  let p = 1;
  while (p * 2 <= v) p *= 2;
  return p;
}

/**
 * Resolves the exact WebGL rendering configuration and decoupled geometry LOD tier
 * for a given preset, HDR state, viewport size, and probed GPU capabilities.
 * Safely clamps every hardware parameter for low-end Android devices.
 */
export function resolveRenderConfig(
  preset: GraphicsPresetId,
  hdrRequested: boolean,
  viewportWidth: number,
  viewportHeight: number,
  caps: DeviceRenderCapabilities,
  geometryPresetOverride?: GraphicsPresetId,
): ResolvedRenderConfig {
  const profile = GRAPHICS_PRESET_PROFILES[preset];
  const geometry = GRAPHICS_PRESET_PROFILES[geometryPresetOverride ?? preset].geometry;
  const safeW = Math.max(1, Math.round(viewportWidth));
  const safeH = Math.max(1, Math.round(viewportHeight));
  const dpr = clamp(caps.devicePixelRatio || 1, 1, 4);

  // 1. Render resolution: scales cleanly from crisp SD (0.72x) through UHD (1.65x..2.5x)
  let desiredRatio: number;
  if (preset === 'SD') {
    desiredRatio = profile.resolutionScale;
  } else if (preset === 'HD') {
    desiredRatio = Math.min(profile.maxPixelRatio, profile.resolutionScale * Math.min(dpr, 1.35));
  } else {
    desiredRatio = Math.min(profile.maxPixelRatio, profile.resolutionScale * Math.pow(dpr, 0.45));
  }

  const mpCap = caps.isLowEndMobile
    ? Math.min(profile.maxMegapixels, preset === 'UHD' ? 3.8 : 2.6)
    : caps.isSoftwareGl
      ? Math.min(profile.maxMegapixels, 3.6)
      : profile.maxMegapixels;

  const basePixels = safeW * safeH;
  const maxRatioByMp = Math.sqrt((mpCap * 1_000_000) / Math.max(1, basePixels));

  const maxDim = Math.max(256, Math.min(caps.maxRenderbufferSize, caps.maxTextureSize));
  const maxRatioByDim = Math.min(maxDim / safeW, maxDim / safeH);

  const effectivePixelRatio = Number(
    clamp(Math.min(desiredRatio, maxRatioByMp, maxRatioByDim), 0.45, 3.0).toFixed(3),
  );
  const targetWidth = Math.max(1, Math.round(safeW * effectivePixelRatio));
  const targetHeight = Math.max(1, Math.round(safeH * effectivePixelRatio));

  // 2. Shadows: strictly OFF only in SD; ON in HD, FHD, QHD, UHD with safe size clamping
  const shadowsEnabled = profile.shadowsEnabled;
  let shadowMapSize = 0;
  if (shadowsEnabled) {
    const hwShadowCap = caps.isLowEndMobile
      ? Math.min(caps.maxTextureSize, 2048)
      : caps.maxTextureSize;
    shadowMapSize = nearestPowerOfTwoDown(Math.min(profile.shadowMapSize, hwShadowCap));
    shadowMapSize = Math.max(256, shadowMapSize);
  }

  // 3. Textures & anisotropy
  const anisotropy = clamp(Math.min(profile.anisotropy, Math.max(1, caps.maxAnisotropy)), 1, 16);

  // 4. HDR pipeline & framebuffer precision (100% independent of preset & geometry LOD!)
  const hdrActive = hdrRequested;
  const usingHalfFloatBuffer = hdrActive && caps.supportsHalfFloatRT;
  const hdrFallback = hdrActive && !caps.supportsHalfFloatRT;

  const useComposer = profile.useComposerInSdr || hdrActive;

  // 5. Anti-aliasing (respecting WebGL2 FBO MSAA limits for chosen buffer precision)
  const maxSamples = caps.isWebGL2
    ? usingHalfFloatBuffer
      ? caps.maxSamplesHdr
      : caps.maxSamplesSdr
    : 0;
  const msaaSamples =
    useComposer && profile.msaaSamples > 0
      ? Math.min(profile.msaaSamples, Math.max(0, maxSamples))
      : 0;
  const fxaaFallbackNeeded = profile.msaaSamples > 0 && msaaSamples === 0;
  const fxaaEnabled = useComposer && (profile.fxaaEnabled || fxaaFallbackNeeded);

  const effectiveAaLabel =
    msaaSamples > 0 && fxaaEnabled
      ? `MSAA ${msaaSamples}x + FXAA`
      : msaaSamples > 0
        ? `MSAA ${msaaSamples}x`
        : fxaaEnabled
          ? 'FXAA'
          : 'None';

  const foliageAlphaToCoverage =
    profile.foliageAlphaToCoverage && caps.isWebGL2 && msaaSamples >= 2;

  // 6. Lighting & HDR physical dynamic range (QHD & UHD match original reference exactly!)
  const toneMapping: 'neutral' | 'aces-filmic' = hdrActive ? 'aces-filmic' : 'neutral';
  const toneMappingExposure = hdrActive ? 1.14 : 1.08;
  const keyLightIntensity = hdrActive ? 2.95 : 2.55;
  const hemiLightIntensity = hdrActive ? 1.32 : 1.24;
  const fillLightIntensity = hdrActive ? 0.56 : 0.64;
  const rimLightIntensity = hdrActive
    ? Number((Math.max(profile.rimLightIntensity, 0.24) * 1.25).toFixed(3))
    : profile.rimLightIntensity;
  const environmentIntensity = Number(
    (profile.environmentIntensity * (hdrActive ? 1.06 : 0.92)).toFixed(3),
  );
  const foliageSssStrength = Number(
    (hdrActive ? Math.max(profile.foliageSssStrength, 0.22) * 1.32 : profile.foliageSssStrength).toFixed(3),
  );

  // 7. Linear HDR bloom (strictly tied to HDR toggle — thresholded above neutral backdrop)
  const bloomEnabled = hdrActive && useComposer;
  const bloomStrength = usingHalfFloatBuffer ? 0.14 : 0.09;
  const bloomRadius = 0.40;
  const bloomThreshold = usingHalfFloatBuffer ? 0.96 : 0.90;

  return {
    preset,
    geometry: { ...geometry },
    hdrRequested,
    hdrActive,
    usingHalfFloatBuffer,
    hdrFallback,
    useComposer,
    effectivePixelRatio,
    targetWidth,
    targetHeight,
    shadowsEnabled,
    shadowMapSize,
    shadowAlgorithm: shadowsEnabled ? profile.shadowAlgorithm : 'none',
    shadowRadius: shadowsEnabled ? profile.shadowRadius : 0,
    shadowBias: shadowsEnabled ? profile.shadowBias : 0,
    shadowNormalBias: shadowsEnabled ? profile.shadowNormalBias : 0,
    lightingQuality: profile.lightingQuality,
    ambientOcclusion: profile.ambientOcclusion,
    reflectionQuality: profile.reflectionQuality,
    textureResolution: profile.textureResolution,
    textureFilter: profile.textureFilter,
    anisotropy,
    foliageNormalEnabled: profile.foliageNormalEnabled,
    foliageRoughnessEnabled: profile.foliageRoughnessEnabled,
    foliageNormalScale: profile.foliageNormalScale,
    foliageAlphaTest: profile.foliageAlphaTest,
    foliageCastShadow: shadowsEnabled && profile.foliageCastShadow,
    foliageAlphaToCoverage,
    foliageSssStrength,
    barkNormalEnabled: profile.barkNormalEnabled,
    barkRoughnessEnabled: profile.barkRoughnessEnabled,
    barkNormalScale: profile.barkNormalScale,
    msaaSamples,
    fxaaEnabled,
    effectiveAaLabel,
    toneMapping,
    toneMappingExposure,
    keyLightIntensity,
    hemiLightIntensity,
    fillLightIntensity,
    rimLightIntensity,
    environmentIntensity,
    bloomEnabled,
    bloomStrength,
    bloomRadius,
    bloomThreshold,
    bloomDivisor: profile.hdrBloomDivisor,
    sharpenStrength: profile.sharpenStrength,
    vignetteStrength: profile.vignetteStrength,
    hdrContrast: hdrActive ? 1.07 : 1.0,
    hdrVibrance: hdrActive ? 0.26 : 0.0,
    hdrShaderBoost: hdrActive ? 0.22 : 0.0,
    useWideGamutP3: hdrActive && caps.supportsDisplayP3,
  };
}
