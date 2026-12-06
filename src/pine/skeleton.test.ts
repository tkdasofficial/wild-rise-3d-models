import assert from 'node:assert/strict';
import test from 'node:test';
import type * as THREE from 'three';
import {
  buildApicalSpireClusterGeometry,
  buildBroadFrondBouquetGeometry,
  buildDenseTuftSprayGeometry,
  buildMergedStrandsGeometry,
  buildTrunkGeometry,
  computeSkeletonMetrics,
  evaluateCrownEnvelope,
  generatePineSkeleton,
} from './PineTree01.tsx';

function triCount(geo: THREE.BufferGeometry): number {
  return geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3;
}

function assertFiniteGeometry(geo: THREE.BufferGeometry, label: string): void {
  for (const attrName of ['position', 'normal', 'uv', 'color'] as const) {
    const attr = geo.getAttribute(attrName);
    assert.ok(attr, `${label} missing attribute ${attrName}`);
    const arr = attr.array as ArrayLike<number>;
    for (let i = 0; i < arr.length; i++) {
      assert.ok(Number.isFinite(arr[i]), `${label}.${attrName}[${i}] is not finite (${arr[i]})`);
    }
  }
}

test('Upgraded Pine Tree height (+15-20%) and trunk length (+25-35%) meet exact specs', () => {
  const skel = generatePineSkeleton();
  const m = computeSkeletonMetrics(skel);

  // Baseline was 30.0m -> +15-20% is [34.5, 36.0]
  assert.ok(m.totalHeight >= 34.5 && m.totalHeight <= 36.0, `totalHeight=${m.totalHeight} outside [34.5, 36.0]`);
  assert.equal(m.minY, 0, 'Trunk base must rest flush at y = 0');

  // Baseline main trunk was 25.0m -> +25-35% is [31.25, 33.75]
  assert.ok(
    m.mainTrunkHeight >= 31.25 && m.mainTrunkHeight <= 33.75,
    `mainTrunkHeight=${m.mainTrunkHeight} outside [31.25, 33.75]`,
  );

  // Baseline bare lower bole was 8.2m -> +25-35% is ~10.25..11.1m
  assert.ok(
    m.bareTrunkHeight >= 10.0 && m.bareTrunkHeight <= 11.6,
    `bareTrunkHeight=${m.bareTrunkHeight} outside [10.0, 11.6]`,
  );

  // Realistic mature trunk diameters & strict monotonic taper
  assert.ok(m.trunkBaseDiameter >= 0.92 && m.trunkBaseDiameter <= 1.18, `baseDia=${m.trunkBaseDiameter}`);
  assert.ok(m.trunkUpperDiameter >= 0.22 && m.trunkUpperDiameter <= 0.34, `upperDia=${m.trunkUpperDiameter}`);
  assert.ok(
    m.trunkCollarDiameter > m.trunkBaseDiameter &&
      m.trunkBaseDiameter > m.trunkMidDiameter &&
      m.trunkMidDiameter > m.trunkUpperDiameter,
    `Trunk must taper cleanly: collar=${m.trunkCollarDiameter} base=${m.trunkBaseDiameter} mid=${m.trunkMidDiameter} upper=${m.trunkUpperDiameter}`,
  );
  // Subtle natural base flare only (no huge protruding root spread!)
  assert.ok(m.trunkCollarDiameter <= 1.65, `trunkCollarDiameter=${m.trunkCollarDiameter} too wide for rootless base`);
});

test('Exposed roots are completely removed', () => {
  const skel = generatePineSkeleton();
  assert.equal('roots' in skel, false, 'Skeleton must not contain exposed roots');
  assert.equal(
    skel.branches.some((b) => String(b.kind).includes('root')),
    false,
    'No root wood strands may exist',
  );

  const trunkGeo = buildTrunkGeometry(skel.trunk, skel.spec.baseY, skel.spec.crownBaseY);
  trunkGeo.computeBoundingBox();
  const bb = trunkGeo.boundingBox!;
  assert.equal(Number(bb.min.y.toFixed(3)), 0, 'Trunk geometry bottom cap must be seated at y = 0');
  const maxBaseHalfWidth = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), Math.abs(bb.min.z), Math.abs(bb.max.z));
  assert.ok(maxBaseHalfWidth < 1.15, `Trunk base radial bound ${maxBaseHalfWidth} exceeds natural collar`);
  trunkGeo.dispose();
});

test('Crown forms a realistic conical shape without uniform circular layers', () => {
  const skel = generatePineSkeleton();
  const m = computeSkeletonMetrics(skel);

  assert.ok(m.maxCrownRadius >= 5.5 && m.maxCrownRadius <= 6.8, `maxCrownRadius=${m.maxCrownRadius}`);

  // Conical monotonic taper across 4 vertical crown height bands
  const bandMax = [0, 0, 0, 0];
  const crownBase = skel.spec.crownBaseY;
  const crownSpan = skel.spec.totalHeight - crownBase;
  for (const f of skel.foliage) {
    const t = Math.max(0, Math.min(0.999, (f.position.y - crownBase) / crownSpan));
    const idx = Math.floor(t * 4);
    const r = Math.hypot(f.position.x + f.direction.x * f.extentRadius, f.position.z + f.direction.z * f.extentRadius);
    if (r > bandMax[idx]) bandMax[idx] = r;
  }
  assert.ok(
    bandMax[0] > bandMax[1] && bandMax[1] > bandMax[2] && bandMax[2] > bandMax[3],
    `Crown must taper conically: bands=${bandMax.map((v) => v.toFixed(2)).join(' > ')}`,
  );

  // Branch attachment heights must be irregular (no identical flat circular rings)
  const primaries = skel.branches.filter((b) => b.kind === 'branch-primary');
  const sortedY = primaries.map((b) => b.points[0].y).sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < sortedY.length; i++) gaps.push(sortedY[i] - sortedY[i - 1]);
  const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const variance = gaps.reduce((s, g) => s + (g - meanGap) ** 2, 0) / gaps.length;
  const stdGap = Math.sqrt(variance);
  assert.ok(stdGap > 0.08, `Branch vertical spacing too uniform: std=${stdGap.toFixed(3)}`);

  // Length diversity relative to nominal envelope confirms organic irregular reach
  const ratios = primaries
    .filter((b) => b.crownT < 0.72)
    .map((b) => {
      const tip = b.points[b.points.length - 1];
      const r = Math.hypot(tip.x, tip.z);
      return r / Math.max(0.5, evaluateCrownEnvelope(b.crownT, skel.spec.maxCrownRadius));
    });
  const minR = Math.min(...ratios);
  const maxR = Math.max(...ratios);
  assert.ok(maxR - minR > 0.28, `Branch lengths lack natural variation: range=${(maxR - minR).toFixed(3)}`);

  // 360-degree coverage: every 45-degree compass octant has multiple primary boughs
  const octants = new Array(8).fill(0);
  for (const b of primaries) {
    const a = ((b.azimuth % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    octants[Math.floor((a / (Math.PI * 2)) * 8) % 8]++;
  }
  assert.ok(
    octants.every((c) => c >= 3),
    `Bare compass octant detected: ${octants.join(',')}`,
  );
});

test('Structural connectivity and fully enclosed pointed treetop', () => {
  const skel = generatePineSkeleton();
  const m = computeSkeletonMetrics(skel);

  assert.equal(m.maxDisconnectedBranchGap, 0, `Disconnected branch gap=${m.maxDisconnectedBranchGap}`);
  assert.ok(
    m.maxDisconnectedFoliageGap <= 0.65,
    `Disconnected foliage gap=${m.maxDisconnectedFoliageGap} exceeds 0.65m`,
  );
  assert.ok(
    m.topFoliageClearance >= 0.7,
    `Wooden leader spike exposed! topFoliageClearance=${m.topFoliageClearance}`,
  );
});

test('Aggressive low-poly optimization cuts polygon count >89% (under 11,500 triangles)', () => {
  const skel = generatePineSkeleton();
  const m = computeSkeletonMetrics(skel);

  const trunkGeo = buildTrunkGeometry(skel.trunk, skel.spec.baseY, skel.spec.crownBaseY);
  const branchGeo = buildMergedStrandsGeometry(skel.branches);
  const broadGeo = buildBroadFrondBouquetGeometry();
  const sprayGeo = buildDenseTuftSprayGeometry();
  const apicalGeo = buildApicalSpireClusterGeometry();

  assertFiniteGeometry(trunkGeo, 'trunkGeo');
  assertFiniteGeometry(branchGeo, 'branchGeo');
  assertFiniteGeometry(broadGeo, 'broadGeo');
  assertFiniteGeometry(sprayGeo, 'sprayGeo');
  assertFiniteGeometry(apicalGeo, 'apicalGeo');

  const trunkTris = triCount(trunkGeo);
  const branchTris = triCount(branchGeo);
  const broadUnit = triCount(broadGeo);
  const sprayUnit = triCount(sprayGeo);
  const apicalUnit = triCount(apicalGeo);

  assert.equal(broadUnit, 12, `broad cluster expected 12 tris, got ${broadUnit}`);
  assert.equal(sprayUnit, 8, `spray cluster expected 8 tris, got ${sprayUnit}`);
  assert.equal(apicalUnit, 6, `apical cluster expected 6 tris, got ${apicalUnit}`);
  assert.ok(trunkTris <= 400, `trunkTris=${trunkTris} too high`);
  assert.ok(branchTris <= 3000, `branchTris=${branchTris} too high`);

  const foliageTris =
    m.foliageCounts.broad * broadUnit +
    m.foliageCounts.spray * sprayUnit +
    m.foliageCounts.apical * apicalUnit;
  const totalTris = trunkTris + branchTris + foliageTris;

  console.log(
    `[Low-Poly Stats] total=${totalTris} tris (trunk=${trunkTris}, branches=${branchTris}, foliage=${foliageTris} across ${m.totalFoliageInstances} inst: broad=${m.foliageCounts.broad}, spray=${m.foliageCounts.spray}, apical=${m.foliageCounts.apical}) | height=${m.totalHeight}m | mainTrunk=${m.mainTrunkHeight}m | bareTrunk=${m.bareTrunkHeight}m | crownR=${m.maxCrownRadius}m | primaries=${m.primaryBranchCount} | secondaries=${m.secondaryBranchCount}`,
  );

  // Baseline was 105,212 tris -> <= 11,500 guarantees >89% real polygon reduction!
  assert.ok(totalTris <= 11500, `totalTris=${totalTris} exceeds low-poly budget of 11,500`);
  assert.ok(totalTris >= 4500, `totalTris=${totalTris} unexpectedly sparse`);

  trunkGeo.dispose();
  branchGeo.dispose();
  broadGeo.dispose();
  sprayGeo.dispose();
  apicalGeo.dispose();
});

test('Deterministic procedural generation produces identical output', () => {
  const a = computeSkeletonMetrics(generatePineSkeleton());
  const b = computeSkeletonMetrics(generatePineSkeleton());
  assert.deepEqual(a, b);
});
