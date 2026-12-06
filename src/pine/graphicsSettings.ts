/**
 * Pure, deterministic Graphics Quality Preset & HDR pipeline specification.
 * Zero DOM/WebGL imports so all tier progression and low-end device clamping
 * rules are fast and unit-testable in Node.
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

export type ShadowAlgorithm = 'none' | 'pcf' | 'pcf-soft';
export type TextureFilterMode = 'bilinear' | 'mipmap-nearest' | 'trilinear';
export type AntiAliasingMode = 'none' | 'fxaa' | 'msaa-2x-fxaa' | 'msaa-4x' | 'msaa-max-fxaa';

export interface GraphicsPresetProfile {
  id: GraphicsPresetId;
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
  /** Soft shadow filter radius (PCF / PCFSoft). */
  shadowRadius: number;
  /** Depth & normal bias tuned per shadow map resolution. */
  shadowBias: number;
  shadowNormalBias: number;
  /** Target texture sampling size (px). SD downsamples to 256px for memory/bandwidth savings. */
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
    resolutionScale: 0.50,
    maxPixelRatio: 0.65,
    maxMegapixels: 0.65,
    shadowsEnabled: false,
    shadowMapSize: 0,
    shadowAlgorithm: 'none',
    shadowRadius: 0,
    shadowBias: 0,
    shadowNormalBias: 0,
    textureResolution: 256,
    textureFilter: 'bilinear',
    anisotropy: 1,
    foliageNormalEnabled: false,
    foliageRoughnessEnabled: false,
    foliageNormalScale: 0,
    foliageAlphaTest: 0.49,
    foliageCastShadow: false,
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.0,
    barkNormalEnabled: false,
    barkRoughnessEnabled: false,
    barkNormalScale: 0,
    environmentIntensity: 0.14,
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
    resolutionScale: 0.86,
    maxPixelRatio: 1.15,
    maxMegapixels: 1.65,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowAlgorithm: 'pcf',
    shadowRadius: 1.4,
    shadowBias: -0.0005,
    shadowNormalBias: 0.065,
    textureResolution: 512,
    textureFilter: 'mipmap-nearest',
    anisotropy: 2,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.36,
    foliageAlphaTest: 0.44,
    foliageCastShadow: true,
    foliageAlphaToCoverage: false,
    foliageSssStrength: 0.32,
    barkNormalEnabled: true,
    barkRoughnessEnabled: true,
    barkNormalScale: 0.88,
    environmentIntensity: 0.28,
    rimLightIntensity: 0.42,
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
    resolutionScale: 1.00,
    maxPixelRatio: 1.50,
    maxMegapixels: 2.60,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 2.2,
    shadowBias: -0.0004,
    shadowNormalBias: 0.055,
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 4,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.46,
    foliageAlphaTest: 0.42,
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
  QHD: {
    id: 'QHD',
    resolutionScale: 1.30,
    maxPixelRatio: 2.00,
    maxMegapixels: 4.50,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 3.0,
    shadowBias: -0.00032,
    shadowNormalBias: 0.045,
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 8,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.54,
    foliageAlphaTest: 0.40,
    foliageCastShadow: true,
    foliageAlphaToCoverage: true,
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
  UHD: {
    id: 'UHD',
    resolutionScale: 1.65,
    maxPixelRatio: 2.50,
    maxMegapixels: 8.50,
    shadowsEnabled: true,
    shadowMapSize: 4096,
    shadowAlgorithm: 'pcf-soft',
    shadowRadius: 3.8,
    shadowBias: -0.00024,
    shadowNormalBias: 0.036,
    textureResolution: 512,
    textureFilter: 'trilinear',
    anisotropy: 16,
    foliageNormalEnabled: true,
    foliageRoughnessEnabled: true,
    foliageNormalScale: 0.62,
    foliageAlphaTest: 0.38,
    foliageCastShadow: true,
    foliageAlphaToCoverage: true,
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
}

export interface ResolvedRenderConfig {
  preset: GraphicsPresetId;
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
 * Resolves the exact WebGL rendering configuration for a given preset, HDR state,
 * viewport dimensions, and probed GPU capabilities — clamping safely for low-end
 * Android devices without ever throwing or losing context.
 */
export function resolveRenderConfig(
  preset: GraphicsPresetId,
  hdrRequested: boolean,
  viewportWidth: number,
  viewportHeight: number,
  caps: DeviceRenderCapabilities,
): ResolvedRenderConfig {
  const profile = GRAPHICS_PRESET_PROFILES[preset];
  const safeW = Math.max(1, Math.round(viewportWidth));
  const safeH = Math.max(1, Math.round(viewportHeight));
  const dpr = clamp(caps.devicePixelRatio || 1, 1, 4);

  // 1. Render resolution: scales cleanly from SD (0.5x) through UHD (1.65x..2.5x)
  // Using soft DPR blending so presets remain strictly distinct even on 1x displays!
  let desiredRatio: number;
  if (preset === 'SD') {
    desiredRatio = profile.resolutionScale;
  } else if (preset === 'HD') {
    desiredRatio = Math.min(profile.maxPixelRatio, profile.resolutionScale * Math.min(dpr, 1.35));
  } else {
    desiredRatio = Math.min(profile.maxPixelRatio, profile.resolutionScale * Math.pow(dpr, 0.45));
  }

  // Cap total megapixels safely for low-end mobile & software WebGL
  const mpCap = caps.isLowEndMobile
    ? Math.min(profile.maxMegapixels, preset === 'UHD' ? 3.8 : 2.6)
    : caps.isSoftwareGl
      ? Math.min(profile.maxMegapixels, 3.6)
      : profile.maxMegapixels;

  const basePixels = safeW * safeH;
  const maxRatioByMp = Math.sqrt((mpCap * 1_000_000) / Math.max(1, basePixels));

  // Cap by GPU maxRenderbufferSize / maxTextureSize (leave slight headroom)
  const maxDim = Math.max(256, Math.min(caps.maxRenderbufferSize, caps.maxTextureSize));
  const maxRatioByDim = Math.min(maxDim / safeW, maxDim / safeH);

  const effectivePixelRatio = Number(
    clamp(Math.min(desiredRatio, maxRatioByMp, maxRatioByDim), 0.35, 3.0).toFixed(3),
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

  // 4. HDR pipeline & framebuffer precision (100% independent of preset!)
  const hdrActive = hdrRequested;
  const usingHalfFloatBuffer = hdrActive && caps.supportsHalfFloatRT;
  const hdrFallback = hdrActive && !caps.supportsHalfFloatRT;

  // Use EffectComposer whenever the preset calls for post-processing/AA OR HDR is ON
  const useComposer = profile.useComposerInSdr || hdrActive;

  // 5. Anti-aliasing (respecting WebGL2 FBO MSAA limits for chosen buffer precision)
  const maxSamples = caps.isWebGL2
    ? usingHalfFloatBuffer
      ? caps.maxSamplesHdr
      : caps.maxSamplesSdr
    : 0;
  const msaaSamples = useComposer && profile.msaaSamples > 0
    ? Math.min(profile.msaaSamples, Math.max(0, maxSamples))
    : 0;
  // If a preset wanted MSAA (e.g. QHD) but the GPU doesn't support MSAA on that buffer type,
  // automatically engage lightweight FXAA as a graceful fallback!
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

  // alphaToCoverage requires an active WebGL2 multisampled render target (>= 2 samples)
  const foliageAlphaToCoverage =
    profile.foliageAlphaToCoverage && caps.isWebGL2 && msaaSamples >= 2;

  // 6. Lighting & HDR physical dynamic range
  // SDR uses balanced NeutralToneMapping; HDR opens warm sunlit linear headroom (>1.0)
  // through ACESFilmicToneMapping + real floating-point linear bloom without white specular wash.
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

  // 7. Linear HDR bloom (strictly tied to HDR toggle — thresholded above neutral backdrop!)
  const bloomEnabled = hdrActive && useComposer;
  const bloomStrength = usingHalfFloatBuffer ? 0.14 : 0.09;
  const bloomRadius = 0.40;
  const bloomThreshold = usingHalfFloatBuffer ? 0.96 : 0.90;

  return {
    preset,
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
