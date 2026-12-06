import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_GRAPHICS_PRESET,
  DEFAULT_HDR_ENABLED,
  GRAPHICS_PRESETS,
  resolveRenderConfig,
  type DeviceRenderCapabilities,
} from './graphicsSettings';

const DESKTOP_GPU_CAPS: DeviceRenderCapabilities = {
  isWebGL2: true,
  isSoftwareGl: false,
  isLowEndMobile: false,
  devicePixelRatio: 1,
  maxTextureSize: 8192,
  maxRenderbufferSize: 8192,
  maxAnisotropy: 16,
  maxSamplesSdr: 8,
  maxSamplesHdr: 4,
  supportsHalfFloatRT: true,
  supportsDisplayHdr: true,
  supportsDisplayP3: true,
};

const LOW_END_ANDROID_CAPS: DeviceRenderCapabilities = {
  isWebGL2: false,
  isSoftwareGl: false,
  isLowEndMobile: true,
  devicePixelRatio: 2.0,
  maxTextureSize: 2048,
  maxRenderbufferSize: 2048,
  maxAnisotropy: 2,
  maxSamplesSdr: 0,
  maxSamplesHdr: 0,
  supportsHalfFloatRT: false,
  supportsDisplayHdr: false,
  supportsDisplayP3: false,
};

test('Presets list matches exact required order and defaults (HD, HDR OFF)', () => {
  assert.deepEqual([...GRAPHICS_PRESETS], ['SD', 'HD', 'FHD', 'QHD', 'UHD']);
  assert.equal(GRAPHICS_PRESETS.length, 5);
  assert.equal(DEFAULT_GRAPHICS_PRESET, 'HD');
  assert.equal(DEFAULT_HDR_ENABLED, false);
});

test('Shadows are OFF strictly in SD and ON in HD, FHD, QHD, UHD with progressive quality', () => {
  const configs = GRAPHICS_PRESETS.map((p) =>
    resolveRenderConfig(p, false, 1440, 900, DESKTOP_GPU_CAPS),
  );

  // SD: shadows OFF
  assert.equal(configs[0].shadowsEnabled, false);
  assert.equal(configs[0].shadowMapSize, 0);
  assert.equal(configs[0].foliageCastShadow, false);
  assert.equal(configs[0].shadowAlgorithm, 'none');

  // HD, FHD, QHD, UHD: shadows ON
  for (let i = 1; i < configs.length; i++) {
    assert.equal(configs[i].shadowsEnabled, true, `${configs[i].preset} must have shadows ON`);
    assert.ok(configs[i].shadowMapSize >= 1024, `${configs[i].preset} shadow map too small`);
    assert.equal(configs[i].foliageCastShadow, true, `${configs[i].preset} foliage must cast shadow`);
    assert.ok(
      configs[i].shadowMapSize >= configs[i - 1].shadowMapSize,
      `${configs[i].preset} shadow size must be >= ${configs[i - 1].preset}`,
    );
    assert.ok(
      configs[i].shadowRadius > configs[i - 1].shadowRadius,
      `${configs[i].preset} shadow softness must increase progressively`,
    );
  }

  assert.equal(configs[1].shadowMapSize, 1024);
  assert.equal(configs[2].shadowMapSize, 2048);
  assert.equal(configs[3].shadowMapSize, 2048);
  assert.equal(configs[4].shadowMapSize, 4096);
});

test('All five presets produce strictly progressive rendering quality metrics', () => {
  const configs = GRAPHICS_PRESETS.map((p) =>
    resolveRenderConfig(p, false, 1440, 900, DESKTOP_GPU_CAPS),
  );

  for (let i = 1; i < configs.length; i++) {
    const prev = configs[i - 1];
    const curr = configs[i];
    assert.ok(
      curr.targetWidth > prev.targetWidth && curr.targetHeight > prev.targetHeight,
      `Resolution must strictly increase: ${prev.preset}(${prev.targetWidth}x${prev.targetHeight}) -> ${curr.preset}(${curr.targetWidth}x${curr.targetHeight})`,
    );
    assert.ok(curr.anisotropy > prev.anisotropy, `Anisotropy must increase at ${curr.preset}`);
    assert.ok(
      curr.foliageSssStrength > prev.foliageSssStrength,
      `Foliage SSS must increase at ${curr.preset}`,
    );
    assert.ok(
      curr.barkNormalScale > prev.barkNormalScale,
      `Bark normal scale must increase at ${curr.preset}`,
    );
    assert.ok(
      curr.environmentIntensity > prev.environmentIntensity,
      `IBL env intensity must increase at ${curr.preset}`,
    );
    assert.ok(
      curr.rimLightIntensity > prev.rimLightIntensity,
      `Rim light sculpting must increase at ${curr.preset}`,
    );
  }

  // SD uses simplified fast path without normal maps, AA, or composer overhead
  assert.equal(configs[0].textureResolution, 256);
  assert.equal(configs[0].barkNormalEnabled, false);
  assert.equal(configs[0].foliageNormalEnabled, false);
  assert.equal(configs[0].useComposer, false);
  assert.equal(configs[0].msaaSamples, 0);
  assert.equal(configs[0].fxaaEnabled, false);

  // QHD & UHD keep alphaToCoverage OFF to prevent correlated MSAA backdrop bleed on stacked thin needles
  assert.equal(configs[3].foliageAlphaToCoverage, false);
  assert.equal(configs[4].foliageAlphaToCoverage, false);
  assert.ok(configs[3].msaaSamples >= 4);
  assert.ok(configs[4].msaaSamples >= 4);
  assert.equal(configs[4].fxaaEnabled, true);
});

test('HDR toggles independently across every preset without altering shadows or resolution', () => {
  for (const preset of GRAPHICS_PRESETS) {
    const sdr = resolveRenderConfig(preset, false, 1440, 900, DESKTOP_GPU_CAPS);
    const hdr = resolveRenderConfig(preset, true, 1440, 900, DESKTOP_GPU_CAPS);

    // Preset identity, shadow rule & render resolution remain untouched
    assert.equal(hdr.preset, preset);
    assert.equal(hdr.shadowsEnabled, sdr.shadowsEnabled, `HDR must not flip shadows on ${preset}`);
    assert.equal(hdr.shadowMapSize, sdr.shadowMapSize);
    assert.equal(hdr.targetWidth, sdr.targetWidth, `HDR must not alter width on ${preset}`);
    assert.equal(hdr.targetHeight, sdr.targetHeight, `HDR must not alter height on ${preset}`);

    // HDR pipeline genuinely activates
    assert.equal(sdr.hdrActive, false);
    assert.equal(sdr.usingHalfFloatBuffer, false);
    assert.equal(sdr.bloomEnabled, false);
    assert.equal(sdr.toneMapping, 'neutral');

    assert.equal(hdr.hdrActive, true);
    assert.equal(hdr.usingHalfFloatBuffer, true);
    assert.equal(hdr.hdrFallback, false);
    assert.equal(hdr.useComposer, true);
    assert.equal(hdr.bloomEnabled, true);
    assert.equal(hdr.toneMapping, 'aces-filmic');
    assert.ok(hdr.keyLightIntensity > sdr.keyLightIntensity);
    assert.ok(hdr.toneMappingExposure > sdr.toneMappingExposure);
    assert.ok(hdr.hdrShaderBoost > sdr.hdrShaderBoost);
  }
});

test('Gracefully clamps features on constrained low-end Android WebGL1 devices without crashes', () => {
  const uhdHdr = resolveRenderConfig('UHD', true, 390, 844, LOW_END_ANDROID_CAPS);

  // Respects hardware limits
  assert.ok(uhdHdr.shadowMapSize <= LOW_END_ANDROID_CAPS.maxTextureSize);
  assert.ok(uhdHdr.anisotropy <= LOW_END_ANDROID_CAPS.maxAnisotropy);
  assert.ok(uhdHdr.targetWidth <= LOW_END_ANDROID_CAPS.maxRenderbufferSize);
  assert.ok(uhdHdr.targetHeight <= LOW_END_ANDROID_CAPS.maxRenderbufferSize);
  assert.equal(uhdHdr.msaaSamples, 0);
  // Gracefully falls back from MSAA to FXAA & disables alphaToCoverage without MSAA
  assert.equal(uhdHdr.fxaaEnabled, true);
  assert.equal(uhdHdr.foliageAlphaToCoverage, false);
  // Gracefully handles missing RGBA16F FBO
  assert.equal(uhdHdr.hdrActive, true);
  assert.equal(uhdHdr.usingHalfFloatBuffer, false);
  assert.equal(uhdHdr.hdrFallback, true);
  assert.equal(uhdHdr.useWideGamutP3, false);

  // SD on low-end Android stays ultra-light
  const sdSdr = resolveRenderConfig('SD', false, 390, 844, LOW_END_ANDROID_CAPS);
  assert.equal(sdSdr.shadowsEnabled, false);
  assert.equal(sdSdr.useComposer, false);
});
