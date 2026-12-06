import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  buildApicalSpireClusterGeometry as buildApical01,
  buildBroadFrondBouquetGeometry as buildBroad01,
  buildDenseTuftSprayGeometry as buildSpray01,
  buildMergedStrandsGeometry as buildBranches01,
  buildTrunkGeometry as buildTrunk01,
  generatePineSkeleton as genSkel01,
} from '../pine/PineTree01';
import {
  buildApicalSpireClusterGeometry as buildApical02,
  buildBroadFrondBouquetGeometry as buildBroad02,
  buildDenseTuftSprayGeometry as buildSpray02,
  buildMergedStrandsGeometry as buildBranches02,
  buildTrunkGeometry as buildTrunk02,
  generatePineSkeleton as genSkel02,
} from '../pine/PineTree02';
import {
  buildApicalSpireClusterGeometry as buildApical03,
  buildBroadFrondBouquetGeometry as buildBroad03,
  buildDenseTuftSprayGeometry as buildSpray03,
  buildMergedStrandsGeometry as buildBranches03,
  buildTrunkGeometry as buildTrunk03,
  generatePineSkeleton as genSkel03,
} from '../pine/PineTree03';
import {
  buildApicalSpireClusterGeometry as buildApical04,
  buildBroadFrondBouquetGeometry as buildBroad04,
  buildDenseTuftSprayGeometry as buildSpray04,
  buildMergedStrandsGeometry as buildBranches04,
  buildTrunkGeometry as buildTrunk04,
  generatePineSkeleton as genSkel04,
} from '../pine/PineTree04';
import {
  buildApicalSpireClusterGeometry as buildApical05,
  buildBroadFrondBouquetGeometry as buildBroad05,
  buildDenseTuftSprayGeometry as buildSpray05,
  buildMergedStrandsGeometry as buildBranches05,
  buildTrunkGeometry as buildTrunk05,
  generatePineSkeleton as genSkel05,
} from '../pine/PineTree05';
import {
  ASSET_LOD_STRATEGIES,
  buildFhdBroadFrondGeometry,
  buildHdBroadFrondGeometry,
  buildPineBranchesLodGeometry,
  buildPineTrunkLodGeometry,
  buildSdApicalSpireGeometry,
  buildSdCompactBranchClusterGeometry,
  buildSdHeroBranchClusterGeometry,
  buildSdWideBranchClusterGeometry,
  buildTerrainGridLod,
  ChunkWorldManager,
  computeGeometryStats,
  computePineLodMetricsPure,
  DEFAULT_GRAPHICS_PRESET,
  DEFAULT_HDR_ENABLED,
  DistanceLodController,
  GeometryLodCache,
  GRAPHICS_PRESETS,
  loadPersistedGraphicsSettings,
  recommendGraphicsPreset,
  resolveRenderConfig,
  savePersistedGraphicsSettings,
  SD_APICAL_BLADE_COUNT,
  SD_COMPACT_BLADE_COUNT,
  SD_HERO_BLADE_COUNT,
  SD_WIDE_BLADE_COUNT,
  type AssetCategory,
  type DeviceRenderCapabilities,
  type StorageLike,
} from './index';

function assertFiniteGeometry(geo: THREE.BufferGeometry, label: string): void {
  const pos = geo.getAttribute('position');
  assert.ok(pos && pos.count > 0, `${label}: empty position buffer`);
  for (let i = 0; i < pos.count; i++) {
    assert.ok(Number.isFinite(pos.getX(i)), `${label}: NaN X at ${i}`);
    assert.ok(Number.isFinite(pos.getY(i)), `${label}: NaN Y at ${i}`);
    assert.ok(Number.isFinite(pos.getZ(i)), `${label}: NaN Z at ${i}`);
  }
  const norm = geo.getAttribute('normal');
  assert.ok(norm && norm.count === pos.count, `${label}: missing normals`);
  for (let i = 0; i < norm.count; i++) {
    assert.ok(Number.isFinite(norm.getX(i)), `${label}: NaN normal X at ${i}`);
  }
}

function measureSourceTreeCounts(mod: {
  genSkel: typeof genSkel01;
  buildTrunk: typeof buildTrunk01;
  buildBranches: typeof buildBranches01;
  buildBroad: typeof buildBroad01;
  buildSpray: typeof buildSpray01;
  buildApical: typeof buildApical01;
}) {
  const skel = mod.genSkel();
  const trunk = mod.buildTrunk(skel.trunk, skel.spec.baseY, skel.spec.crownBaseY);
  const branches = mod.buildBranches(skel.branches);
  const broad = mod.buildBroad();
  const spray = mod.buildSpray();
  const apical = mod.buildApical();

  let b = 0;
  let s = 0;
  let a = 0;
  for (const f of skel.foliage) {
    if (f.kind === 'broad') b++;
    else if (f.kind === 'spray') s++;
    else a++;
  }

  const tStats = computeGeometryStats(trunk);
  const brStats = computeGeometryStats(branches);
  const bdStats = computeGeometryStats(broad);
  const spStats = computeGeometryStats(spray);
  const apStats = computeGeometryStats(apical);

  trunk.dispose();
  branches.dispose();
  broad.dispose();
  spray.dispose();
  apical.dispose();

  return {
    skel,
    counts: {
      trunkTriangles: tStats.triangles,
      branchTriangles: brStats.triangles,
      foliageTriangles: b * bdStats.triangles + s * spStats.triangles + a * apStats.triangles,
      foliageInstances: skel.foliage.length,
      estimatedGeometryBytes:
        tStats.estimatedBytes +
        brStats.estimatedBytes +
        bdStats.estimatedBytes +
        spStats.estimatedBytes +
        apStats.estimatedBytes +
        skel.foliage.length * 76,
    },
  };
}

const DESKTOP_CAPS: DeviceRenderCapabilities = {
  isWebGL2: true,
  isSoftwareGl: false,
  isLowEndMobile: false,
  devicePixelRatio: 1,
  maxTextureSize: 16384,
  maxRenderbufferSize: 16384,
  maxAnisotropy: 16,
  maxSamplesSdr: 8,
  maxSamplesHdr: 4,
  supportsHalfFloatRT: true,
  supportsDisplayHdr: false,
  supportsDisplayP3: true,
  deviceMemoryGB: 16,
  hardwareConcurrency: 12,
  gpuRenderer: 'ANGLE (NVIDIA GeForce RTX 4070)',
};

describe('WILD RISE 5-Tier Pine Tree Geometry LOD System', () => {
  const variants = [
    {
      id: 'PineTree01',
      genSkel: genSkel01,
      buildTrunk: buildTrunk01,
      buildBranches: buildBranches01,
      buildBroad: buildBroad01,
      buildSpray: buildSpray01,
      buildApical: buildApical01,
    },
    {
      id: 'PineTree02',
      genSkel: genSkel02,
      buildTrunk: buildTrunk02,
      buildBranches: buildBranches02,
      buildBroad: buildBroad02,
      buildSpray: buildSpray02,
      buildApical: buildApical02,
    },
    {
      id: 'PineTree03',
      genSkel: genSkel03,
      buildTrunk: buildTrunk03,
      buildBranches: buildBranches03,
      buildBroad: buildBroad03,
      buildSpray: buildSpray03,
      buildApical: buildApical03,
    },
    {
      id: 'PineTree04',
      genSkel: genSkel04,
      buildTrunk: buildTrunk04,
      buildBranches: buildBranches04,
      buildBroad: buildBroad04,
      buildSpray: buildSpray04,
      buildApical: buildApical04,
    },
    {
      id: 'PineTree05',
      genSkel: genSkel05,
      buildTrunk: buildTrunk05,
      buildBranches: buildBranches05,
      buildBroad: buildBroad05,
      buildSpray: buildSpray05,
      buildApical: buildApical05,
    },
  ];

  it('produces strictly progressive polygon counts SD < HD < FHD < QHD === UHD across all 5 variants', () => {
    for (const v of variants) {
      const { skel, counts } = measureSourceTreeCounts(v);
      const report = computePineLodMetricsPure(v.id, skel, counts);
      const sd = report.tiers.SD;
      const hd = report.tiers.HD;
      const fhd = report.tiers.FHD;
      const qhd = report.tiers.QHD;
      const uhd = report.tiers.UHD;

      assert.ok(
        sd.totalTriangles < hd.totalTriangles,
        `${v.id}: expected SD (${sd.totalTriangles}) < HD (${hd.totalTriangles})`,
      );
      assert.ok(
        hd.totalTriangles < fhd.totalTriangles,
        `${v.id}: expected HD (${hd.totalTriangles}) < FHD (${fhd.totalTriangles})`,
      );
      assert.ok(
        fhd.totalTriangles < qhd.totalTriangles,
        `${v.id}: expected FHD (${fhd.totalTriangles}) < QHD (${qhd.totalTriangles})`,
      );
      assert.equal(qhd.totalTriangles, uhd.totalTriangles, `${v.id}: QHD and UHD must match`);
      assert.equal(qhd.usesOriginalSource, true);
      assert.equal(uhd.usesOriginalSource, true);
      assert.equal(sd.usesOriginalSource, false);
      assert.equal(hd.usesOriginalSource, false);
      assert.equal(fhd.usesOriginalSource, false);

      // SD achieves meaningful polygon reduction (>60%) with 10–20 angular leaf blades per branch
      const reductionPct = (1 - sd.totalTriangles / qhd.totalTriangles) * 100;
      assert.ok(
        reductionPct >= 60,
        `${v.id}: SD reduction ${reductionPct.toFixed(1)}% should be >= 60%`,
      );
      assert.ok(
        sd.sdBladesPerBranchMin >= 10 && sd.sdBladesPerBranchMax <= 20,
        `${v.id}: SD blades/branch [${sd.sdBladesPerBranchMin}..${sd.sdBladesPerBranchMax}] must stay within 10..20`,
      );

      if (v.id === 'PineTree01') {
        // Exact untouched reference polygon count preservation for PineTree01!
        assert.equal(qhd.totalTriangles, 7883, 'PineTree01 QHD must remain 7,883 tris');
        assert.equal(uhd.totalTriangles, 7883, 'PineTree01 UHD must remain 7,883 tris');
      }
    }
  });

  it('builds finite, properly folded angular SD leaf clusters and grounded LOD trunks at y = 0', () => {
    const hero = buildSdHeroBranchClusterGeometry();
    const wide = buildSdWideBranchClusterGeometry();
    const compact = buildSdCompactBranchClusterGeometry();
    const apical = buildSdApicalSpireGeometry();
    const hdBroad = buildHdBroadFrondGeometry();
    const fhdBroad = buildFhdBroadFrondGeometry();

    assert.equal(computeGeometryStats(hero).triangles, SD_HERO_BLADE_COUNT * 2);
    assert.equal(computeGeometryStats(wide).triangles, SD_WIDE_BLADE_COUNT * 2);
    assert.equal(computeGeometryStats(compact).triangles, SD_COMPACT_BLADE_COUNT * 2);
    assert.equal(computeGeometryStats(apical).triangles, SD_APICAL_BLADE_COUNT * 2);

    assertFiniteGeometry(hero, 'sd-hero');
    assertFiniteGeometry(wide, 'sd-wide');
    assertFiniteGeometry(compact, 'sd-compact');
    assertFiniteGeometry(apical, 'sd-apical');
    assertFiniteGeometry(hdBroad, 'hd-broad');
    assertFiniteGeometry(fhdBroad, 'fhd-broad');

    const skel = genSkel01();
    const sdTrunk = buildPineTrunkLodGeometry(skel.trunk, skel.spec.baseY, skel.spec.crownBaseY, 6, 8, 'sd-cartoon');
    const sdBranches = buildPineBranchesLodGeometry(skel.branches, 'SD');
    assertFiniteGeometry(sdTrunk, 'sd-trunk');
    assertFiniteGeometry(sdBranches, 'sd-branches');
    sdTrunk.computeBoundingBox();
    assert.ok(Math.abs(sdTrunk.boundingBox!.min.y - 0) < 0.001, 'SD trunk must seat flush at y = 0');

    hero.dispose();
    wide.dispose();
    compact.dispose();
    apical.dispose();
    hdBroad.dispose();
    fhdBroad.dispose();
    sdTrunk.dispose();
    sdBranches.dispose();
  });
});

describe('Decoupled Geometry LOD vs Rendering Settings & Independent HDR', () => {
  it('never alters geometry LOD tier or shadow enablement when toggling HDR ON/OFF', () => {
    for (const preset of GRAPHICS_PRESETS) {
      const sdr = resolveRenderConfig(preset, false, 1280, 720, DESKTOP_CAPS);
      const hdr = resolveRenderConfig(preset, true, 1280, 720, DESKTOP_CAPS);

      assert.deepEqual(sdr.geometry, hdr.geometry, `${preset}: HDR must not mutate geometry LOD`);
      assert.equal(sdr.shadowsEnabled, hdr.shadowsEnabled, `${preset}: HDR must not alter shadow enablement`);
      assert.equal(sdr.shadowMapSize, hdr.shadowMapSize);
      assert.equal(sdr.hdrActive, false);
      assert.equal(hdr.hdrActive, true);
      assert.equal(hdr.usingHalfFloatBuffer, true);
      assert.equal(hdr.bloomEnabled, true);
      assert.equal(hdr.toneMapping, 'aces-filmic');
      assert.equal(sdr.toneMapping, 'neutral');
    }
  });

  it('supports independent geometryPresetOverride without altering rendering preset', () => {
    const cfg = resolveRenderConfig('QHD', false, 1280, 720, DESKTOP_CAPS, 'SD');
    assert.equal(cfg.preset, 'QHD');
    assert.equal(cfg.geometry.lodTier, 'SD');
    assert.equal(cfg.shadowsEnabled, true);
    assert.equal(cfg.shadowMapSize, 2048);
  });

  it('gracefully falls back when device lacks RGBA16F framebuffer support', () => {
    const noFp16: DeviceRenderCapabilities = { ...DESKTOP_CAPS, supportsHalfFloatRT: false, maxSamplesHdr: 0 };
    const hdr = resolveRenderConfig('HD', true, 1280, 720, noFp16);
    assert.equal(hdr.hdrActive, true);
    assert.equal(hdr.usingHalfFloatBuffer, false);
    assert.equal(hdr.hdrFallback, true);
  });
});

describe('Asset-Specific Reusable LOD Pipeline (All 7 Categories)', () => {
  it('simplifies representative meshes across all 7 categories while preserving untouched QHD/UHD references', () => {
    const cache = new GeometryLodCache();
    const samples: Record<AssetCategory, THREE.BufferGeometry> = {
      tree: new THREE.CylinderGeometry(0.25, 0.55, 18, 20, 16),
      vegetation: new THREE.SphereGeometry(2.2, 24, 18),
      rock: new THREE.IcosahedronGeometry(3.0, 3),
      building: new THREE.BoxGeometry(10, 12, 8, 12, 12, 12),
      vehicle: new THREE.CapsuleGeometry(1.4, 3.2, 12, 24),
      terrain: buildTerrainGridLod(64, 64, 48, (x, z) => Math.sin(x * 0.08) * Math.cos(z * 0.08) * 4, 'QHD'),
      prop: new THREE.TorusKnotGeometry(1.1, 0.32, 80, 12),
    };

    for (const [cat, src] of Object.entries(samples) as [AssetCategory, THREE.BufferGeometry][]) {
      assert.ok(ASSET_LOD_STRATEGIES[cat], `Missing strategy for ${cat}`);
      const lods = cache.getOrBuild(`sample_${cat}`, cat, src);

      // QHD & UHD MUST be identical untouched reference
      assert.strictEqual(lods.QHD, src, `${cat}: QHD must reuse original BufferGeometry`);
      assert.strictEqual(lods.UHD, src, `${cat}: UHD must reuse original BufferGeometry`);

      const sdT = computeGeometryStats(lods.SD).triangles;
      const hdT = computeGeometryStats(lods.HD).triangles;
      const fhdT = computeGeometryStats(lods.FHD).triangles;
      const qhdT = computeGeometryStats(lods.QHD).triangles;

      assert.ok(sdT > 0, `${cat}: SD must have > 0 triangles`);
      assert.ok(sdT <= hdT, `${cat}: SD (${sdT}) <= HD (${hdT})`);
      assert.ok(hdT <= fhdT, `${cat}: HD (${hdT}) <= FHD (${fhdT})`);
      assert.ok(fhdT <= qhdT, `${cat}: FHD (${fhdT}) <= QHD (${qhdT})`);
      assert.ok(sdT < qhdT, `${cat}: SD (${sdT}) must genuinely reduce vs QHD (${qhdT})`);
    }

    assert.ok(cache.estimateOwnedBytes() > 0, 'Cache must track owned GPU bytes');
    cache.dispose();
    assert.equal(cache.estimateOwnedBytes(), 0, 'Disposed cache should track 0 bytes');
    for (const g of Object.values(samples)) g.dispose();
  });

  it('builds strictly progressive stride-decimated terrain heightfield grids', () => {
    const hFn = (x: number, z: number) => Math.sin(x * 0.05) * 3 + Math.cos(z * 0.05) * 2;
    const geos = GRAPHICS_PRESETS.map((p) => buildTerrainGridLod(64, 64, 64, hFn, p));
    const tris = geos.map((g) => computeGeometryStats(g).triangles);
    assert.ok(tris[0] < tris[1] && tris[1] < tris[2] && tris[2] < tris[3] && tris[3] === tris[4]);
    for (const g of geos) g.dispose();
  });
});

describe('Open-World Optimization Engine (Distance LOD, Hysteresis, Chunks, Culling)', () => {
  it('clamps distance LOD <= active preset, applies ±12% hysteresis, and blends smoothly', () => {
    const ctrl = new DistanceLodController();
    // Locked to HD preset -> even at 5m, cannot exceed HD
    const nearHd = ctrl.updateEntity('tree_a', 5, 'HD', 16, false);
    assert.equal(nearHd.currentTier, 'HD');

    // On UHD preset, start close -> UHD
    const closeUhd = ctrl.updateEntity('tree_b', 20, 'UHD', 16, false);
    assert.equal(closeUhd.currentTier, 'UHD');
    assert.equal(closeUhd.blend, 1);

    // Just past raw uhdMax * mult (42 * 1.75 = 73.5m) inside +12% hysteresis band (82.3m) -> stays UHD!
    const edgeHold = ctrl.updateEntity('tree_b', 78, 'UHD', 16, false);
    assert.equal(edgeHold.currentTier, 'UHD', 'Hysteresis must prevent premature drop/popping');

    // Step clearly past hysteresis -> drops to QHD with smooth blend starting at 0
    const dropped = ctrl.updateEntity('tree_b', 95, 'UHD', 16, false);
    assert.equal(dropped.currentTier, 'QHD');
    assert.equal(dropped.blend, 0);

    // Advance 90ms (half of 180ms transition) -> blend = 0.5
    const midBlend = ctrl.updateEntity('tree_b', 95, 'UHD', 90, false);
    assert.equal(midBlend.blend, 0.5);

    // Advance another 120ms -> fully settled at 1.0
    const settled = ctrl.updateEntity('tree_b', 95, 'UHD', 120, false);
    assert.equal(settled.blend, 1);
  });

  it('streams chunks with activation budget, frustum/occlusion culls, and enforces LRU memory budget', () => {
    const loaded: string[] = [];
    const unloaded: string[] = [];
    const mgr = new ChunkWorldManager(64, {
      onLoadChunk: (cx, cz) => {
        loaded.push(`${cx},${cz}`);
        return 20 * 1024 * 1024; // 20 MB per chunk
      },
      onUnloadChunk: (cx, cz) => {
        unloaded.push(`${cx},${cz}`);
      },
    });

    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 500);
    cam.position.set(10, 12, 10);
    cam.lookAt(10, 12, -100);
    cam.updateMatrixWorld();

    // SD maxTextureMemoryMB = 64MB -> max 3 chunks fit (3*20MB = 60MB <= 64MB)
    const s1 = mgr.step(cam, 'SD', 720, { maxActivationsPerFrame: 2 });
    assert.equal(s1.loadedCount, 2, 'Streaming activation budget caps loads to 2/frame');
    assert.ok(s1.queuedCount > 0, 'Remaining chunks stay queued for background streaming');

    // Step twice more: exceeding 64MB triggers LRU/farthest eviction
    mgr.step(cam, 'SD', 720, { maxActivationsPerFrame: 2 });
    const s3 = mgr.step(cam, 'SD', 720, { maxActivationsPerFrame: 2 });
    assert.ok(s3.totalMemoryBytes <= 64 * 1024 * 1024, 'Memory budget enforced via LRU eviction');
    assert.ok(unloaded.length > 0, 'Evicted chunks invoke unload callback');

    // Frustum culling: chunks behind camera are not visible
    assert.ok(s3.frustumCulledCount + s3.visibleCount + s3.occlusionCulledCount === s3.loadedCount);

    mgr.dispose();
  });
});

describe('Auto Graphics Preset Evaluator & Persistence', () => {
  it('never mistakes high CPU core count for high GPU capability and backs off under thermal throttling', () => {
    const budgetOctaCoreAndroid: DeviceRenderCapabilities = {
      isWebGL2: false,
      isSoftwareGl: false,
      isLowEndMobile: true,
      devicePixelRatio: 2,
      maxTextureSize: 2048,
      maxRenderbufferSize: 2048,
      maxAnisotropy: 1,
      maxSamplesSdr: 0,
      maxSamplesHdr: 0,
      supportsHalfFloatRT: false,
      supportsDisplayHdr: false,
      supportsDisplayP3: false,
      deviceMemoryGB: 2,
      hardwareConcurrency: 8, // 8 CPU cores — must NOT fool GPU scoring!
      gpuRenderer: 'Mali-G31',
    };
    const recLow = recommendGraphicsPreset(budgetOctaCoreAndroid);
    assert.equal(recLow.preset, 'SD');

    const recFlagship = recommendGraphicsPreset(DESKTOP_CAPS);
    assert.equal(recFlagship.preset, 'UHD');

    const recThrottled = recommendGraphicsPreset(DESKTOP_CAPS, {
      thermalState: 'critical',
      averageFrameTimeMs: 48,
    });
    assert.ok(
      GRAPHICS_PRESETS.indexOf(recThrottled.preset) < GRAPHICS_PRESETS.indexOf('UHD'),
      'Thermal critical + high frame time must step down recommendation',
    );
  });

  it('persists and restores preset + HDR toggle cleanly and recovers from corrupt storage', () => {
    const store = new Map<string, string>();
    const mockStorage: StorageLike = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => {
        store.set(k, v);
      },
    };

    // Empty storage -> default HD + HDR OFF
    const empty = loadPersistedGraphicsSettings(mockStorage);
    assert.equal(empty.preset, DEFAULT_GRAPHICS_PRESET);
    assert.equal(empty.hdrEnabled, DEFAULT_HDR_ENABLED);

    // Save FHD + HDR ON
    const saved = savePersistedGraphicsSettings(
      { preset: 'FHD', hdrEnabled: true, autoMode: false },
      mockStorage,
    );
    assert.equal(saved, true);
    const restored = loadPersistedGraphicsSettings(mockStorage);
    assert.equal(restored.preset, 'FHD');
    assert.equal(restored.hdrEnabled, true);
    assert.equal(restored.autoMode, false);

    // Corrupt JSON -> safe fallback to HD + HDR OFF
    store.set('wildrise.graphics.settings.v1', '{broken-json');
    const recovered = loadPersistedGraphicsSettings(mockStorage);
    assert.equal(recovered.preset, 'HD');
    assert.equal(recovered.hdrEnabled, false);
  });
});
