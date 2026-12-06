/**
 * Self-contained procedural low-poly 3D Pine Tree implementation (PineTree05).
 * Subtle same-species variant of PineTree01: Subtle natural wind-sway trunk curve and gently asymmetric branch rhythm.
 * Contains all types, PRNG/noise helpers, trunk/branch/foliage skeleton,
 * procedural geometries, PBR textures, materials/shader, and tree assembly.
 */
import * as THREE from 'three';

// ============================================================================
// TYPES & SPECIFICATION
// ============================================================================

/**
 * Dimensional specification for the upgraded, game-ready low-poly Pine Tree.
 * All units are in meters (1 Three.js world unit = 1m).
 *
 * Compared against baseline 30m tree:
 * - Total height: 30.0m -> 35.2m (+17.3%, within +15-20%)
 * - Main trunk length: 25.0m -> 32.5m (+30.0%, within +25-35%)
 * - Bare lower trunk height: 8.2m -> 10.8m (+31.7%, natural soaring bole)
 * - Exposed roots: completely removed (natural flared trunk base seated at y = 0)
 */
export interface PineTreeSpec {
  seed: number;
  /** Target total height from trunk base (y = 0) to topmost needle tip (m). */
  totalHeight: number;
  /** Y height of natural trunk base seated flush at origin (m). */
  baseY: number;
  /** Main trunk height from base up to upper crown leader junction (m). */
  mainTrunkHeight: number;
  /** Final wooden leader apex Y (kept safely inside top apical foliage) (m). */
  leaderTipY: number;
  /** Trunk base radius just above the natural ground flare (~0.52m => ~1.04m diameter). */
  trunkBaseRadius: number;
  /** Upper trunk radius around upper main trunk (~0.138m => ~27.6cm diameter). */
  trunkUpperRadius: number;
  /** Lowest live primary branch zone Y height (m). */
  crownBaseY: number;
  /** Target maximum crown radius (~6.25m => ~12.5m max width). */
  maxCrownRadius: number;
}

export const DEFAULT_PINE_SPEC: PineTreeSpec = {
  seed: 20265917,
  totalHeight: 35.48,
  baseY: 0.0,
  mainTrunkHeight: 32.78,
  leaderTipY: 34.32,
  trunkBaseRadius: 0.512,
  trunkUpperRadius: 0.135,
  crownBaseY: 10.98,
  maxCrownRadius: 6.16,
};

/** Subtle organic lower-trunk ground-collar swell (no exposed roots). */
export interface TrunkBaseSwell {
  angle: number;
  strength: number;
  width: number;
  reachY: number;
}

export interface WoodStrand {
  id: string;
  kind: 'branch-stub' | 'branch-primary' | 'branch-secondary';
  parentId: string;
  /** World-space centerline control points from start (embedded in parent) to tip. */
  points: THREE.Vector3[];
  /** Radius at the base (t=0) in meters. */
  radiusStart: number;
  /** Radius at the tip (t=1) in meters. */
  radiusEnd: number;
  /** Taper curve exponent. */
  taperExp: number;
  /** Vertical-to-horizontal cross-section aspect near base. */
  baseVerticalAspect: number;
  /** Low-poly tubular segment count. */
  tubularSegments: number;
  /** Low-poly radial segment count around tube circumference. */
  radialSegments: number;
  /** Azimuth angle around trunk or relative growth orientation. */
  azimuth: number;
  /** Normalized anchor height [0..1] along the crown for AO/shading. */
  crownT: number;
  /** Distance from start point to exact attachment point on parent centerline. */
  parentAnchorDistance: number;
  /** Parent radius at the attachment point. */
  parentRadiusAtAnchor: number;
}

export type FoliageLayerKind = 'broad' | 'spray' | 'apical';

export interface FoliagePlacement {
  kind: FoliageLayerKind;
  parentBranchId: string;
  position: THREE.Vector3;
  /** Forward growth direction (unit vector pointing outward along shoot). */
  direction: THREE.Vector3;
  /** Upward orientation hint (unit vector). */
  up: THREE.Vector3;
  /** Non-uniform scale (width, thickness/height, length). */
  scale: THREE.Vector3;
  /** Roll twist around forward direction in radians. */
  roll: number;
  /** Effective outer radial extent of the cluster mesh along direction (m). */
  extentRadius: number;
  /** Effective top vertical reach of this cluster above its position (m). */
  extentTop: number;
  /** Vertical normalized crown height [0..1]. */
  heightT: number;
  /** Radial normalized exposure [0=deep inner shadow near trunk, 1=outer sunlit tip]. */
  radialT: number;
  /** Directional sunlight bias [0..1] based on upward & upper-side placement. */
  sunBias: number;
  /** Subtle deterministic hue variation [-1..1]. */
  hueShift: number;
  /** Distance from cluster anchor to nearest point on its parent branch centerline. */
  branchAnchorDistance: number;
}

export interface TrunkData {
  /** Centerline control points from baseY (0.0m) to leaderTipY. */
  points: THREE.Vector3[];
  /** Evaluate trunk center X/Z at arbitrary world height Y. */
  sampleCenterAtY: (y: number) => THREE.Vector3;
  /** Evaluate nominal radius at arbitrary world height Y (without base swells). */
  sampleRadiusAtY: (y: number) => number;
  /** Evaluate sculpted radius at arbitrary world height Y and angle theta. */
  sampleSculptedRadius: (y: number, theta: number) => number;
  /** Subtle natural base collar swells (no protruding exposed roots). */
  baseSwells: TrunkBaseSwell[];
  minY: number;
  maxY: number;
}

export interface TreeSkeleton {
  spec: PineTreeSpec;
  trunk: TrunkData;
  branches: WoodStrand[];
  foliage: FoliagePlacement[];
}

export interface TreeMetrics {
  minY: number;
  maxY: number;
  totalHeight: number;
  mainTrunkHeight: number;
  bareTrunkHeight: number;
  trunkBaseDiameter: number;
  trunkCollarDiameter: number;
  trunkMidDiameter: number;
  trunkUpperDiameter: number;
  maxCrownRadius: number;
  crownWidth: number;
  branchCount: number;
  primaryBranchCount: number;
  secondaryBranchCount: number;
  foliageCounts: Record<FoliageLayerKind, number>;
  totalFoliageInstances: number;
  leaderTipY: number;
  topFoliageClearance: number;
  maxDisconnectedBranchGap: number;
  maxDisconnectedFoliageGap: number;
}

// ============================================================================
// DETERMINISTIC PRNG & PROCEDURAL NOISE
// ============================================================================

/**
 * Deterministic PRNG and smooth procedural noise utilities.
 * Zero DOM dependencies so geometry/skeleton code is fully unit-testable.
 */

export interface Rng {
  next: () => number;
  range: (min: number, max: number) => number;
  int: (min: number, max: number) => number;
  signed: () => number;
  chance: (p: number) => boolean;
}

/**
 * Mulberry32 deterministic pseudo-random number generator.
 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min: number, max: number) => min + (max - min) * next(),
    int: (min: number, max: number) => Math.floor(min + (max - min + 1) * next()),
    signed: () => next() * 2 - 1,
    chance: (p: number) => next() < p,
  };
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Tileable 2D value noise on [0, periodX) x [0, periodY).
 */
export function tileableNoise2D(
  x: number,
  y: number,
  periodX: number,
  periodY: number,
  seed = 1337,
): number {
  const px = Math.max(1, Math.round(periodX));
  const py = Math.max(1, Math.round(periodY));
  const fx = ((x % px) + px) % px;
  const fy = ((y % py) + py) % py;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const u = fade(fx - x0);
  const v = fade(fy - y0);

  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v);
}

/**
 * Tileable 2D fractal Brownian motion (returns [0, 1]).
 */
export function tileableFbm2D(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves = 4,
  seed = 1337,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableNoise2D(u * fx, v * fy, fx, fy, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/**
 * Smooth 3D value noise in [0, 1].
 */
export function noise3D(x: number, y: number, z: number, seed = 42): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const w = fade(z - z0);

  const c000 = hash3(x0, y0, z0, seed);
  const c100 = hash3(x0 + 1, y0, z0, seed);
  const c010 = hash3(x0, y0 + 1, z0, seed);
  const c110 = hash3(x0 + 1, y0 + 1, z0, seed);
  const c001 = hash3(x0, y0, z0 + 1, seed);
  const c101 = hash3(x0 + 1, y0, z0 + 1, seed);
  const c011 = hash3(x0, y0 + 1, z0 + 1, seed);
  const c111 = hash3(x0 + 1, y0 + 1, z0 + 1, seed);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);

  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

/**
 * 3D fractal Brownian motion in [-1, 1].
 */
export function signedFbm3D(x: number, y: number, z: number, octaves = 3, seed = 42): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (noise3D(x * freq, y * freq, z * freq, seed + i * 53) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

// ============================================================================
// TRUNK, BRANCHES & FOLIAGE SKELETON
// ============================================================================

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~2.39996 rad (137.5 deg)

function wrapAngleDiff(a: number, b: number): number {
  let d = ((a - b + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Evaluates the target radial taper of a WoodStrand at normalized parameter t in [0..1].
 */
export function sampleStrandRadius(strand: WoodStrand, t: number): number {
  const u = clamp(t, 0, 1);
  return strand.radiusEnd + (strand.radiusStart - strand.radiusEnd) * Math.pow(1 - u, strand.taperExp);
}

/**
 * Natural conical mature-pine crown envelope with gentle parabolic fullness
 * (avoids both rigid triangle stiffness and pinched upper necks).
 * t = 0 at crownBaseY (~10.8m), t = 1 at totalHeight (~35.2m).
 */
export function evaluateCrownEnvelope(t: number, maxCrownRadius: number): number {
  const u = clamp(t, 0, 1);
  // Broad mature lower skirt transitioning smoothly to peak around t ~ 0.14
  const skirtRamp = 0.79 + 0.21 * smoothstep(0.0, 0.16, u);
  // Crisp conical taper with slight organic convexity through mid-upper crown
  const coneT = clamp((u - 0.08) / 0.92, 0, 1);
  const coneTaper = Math.pow(1 - coneT, 0.875);
  // Gentle mid-upper fullness so the upper crown flows seamlessly into the leader spire
  const upperBridge = 0.073 * Math.sin(clamp((u - 0.15) / 0.77, 0, 1) * Math.PI) * (1 - u * 0.54);
  return maxCrownRadius * 0.89 * (skirtRamp * coneTaper + upperBridge);
}

/**
 * Computes minimum distance from point p to sampled piecewise polyline along a curve.
 */
function minDistToCurve(p: THREE.Vector3, samples: THREE.Vector3[]): number {
  let bestSq = Infinity;
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    ab.subVectors(b, a);
    ap.subVectors(p, a);
    const lenSq = ab.lengthSq();
    const t = lenSq > 1e-8 ? clamp(ap.dot(ab) / lenSq, 0, 1) : 0;
    const dx = a.x + ab.x * t - p.x;
    const dy = a.y + ab.y * t - p.y;
    const dz = a.z + ab.z * t - p.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

/**
 * Generates the complete deterministic 100% procedural 35.2m low-poly Pine Tree skeleton.
 * - Zero exposed roots (clean natural flared ground-collar trunk base seated at y = 0).
 * - Taller +30% soaring trunk (32.5m main trunk, ~10.8m bare lower bole).
 * - Irregular non-uniform spiral/clustered branches (no circular cake-layer rings).
 * - Realistic conical crown silhouette with ~20% airier foliage density.
 * - Aggressively optimized topology for low-end mobile GPUs.
 */
export function generatePineSkeleton(customSpec?: Partial<PineTreeSpec>): TreeSkeleton {
  const spec: PineTreeSpec = { ...DEFAULT_PINE_SPEC, ...customSpec };
  const rng = createRng(spec.seed);

  // =========================================================================
  // 1. MAIN TRUNK (32.5m main trunk, 34.05m leader tip, natural base flare)
  // =========================================================================
  const swayPhaseX = rng.range(0, Math.PI * 2);
  const swayPhaseZ = rng.range(0, Math.PI * 2);
  const leanX = rng.range(-0.08, 0.20) - 0.14;
  const leanZ = rng.range(-0.09, 0.18) + 0.06;

  const sampleCenterAtY = (y: number): THREE.Vector3 => {
    const h = clamp((y - spec.baseY) / (spec.leaderTipY - spec.baseY), 0, 1);
    const anchor = smoothstep(0.0, 0.14, h);
    const tipEase = 1 - 0.35 * smoothstep(0.75, 1.0, h);
    const x =
      anchor *
      tipEase *
      (Math.sin(h * Math.PI * 1.48 + swayPhaseX) * 0.215 +
        Math.sin(h * Math.PI * 3.18 + 2.85) * 0.054 +
        leanX * h);
    const z =
      anchor *
      tipEase *
      (Math.cos(h * Math.PI * 1.32 + swayPhaseZ) * 0.15 +
        Math.cos(h * Math.PI * 2.72 + 1.95) * 0.045 +
        leanZ * h);
    return new THREE.Vector3(x, y, z);
  };

  // Subtle organic vertical collar swells (strictly part of the trunk base, NO exposed roots!)
  const baseSwells: TrunkBaseSwell[] = [];
  const swellCount = 5;
  const swellStart = rng.range(0, Math.PI * 2);
  for (let i = 0; i < swellCount; i++) {
    baseSwells.push({
      angle: swellStart + (i / swellCount) * Math.PI * 2 + rng.range(-0.24, 0.24),
      strength: rng.range(0.052, 0.102),
      width: rng.range(0.50, 0.72),
      reachY: rng.range(2.2, 3.3),
    });
  }

  const flareRefY = spec.baseY + 2.4;
  const upperRefY = spec.mainTrunkHeight - 2.5; // ~30.0m reference for ~27.6cm upper diameter

  const sampleRadiusAtY = (y: number): number => {
    const yc = clamp(y, spec.baseY, spec.leaderTipY);

    // Smooth ground-collar bell flare resting flush at y = 0 (natural tree base, no protruding roots)
    const flareT = 1 - smoothstep(spec.baseY, spec.baseY + 3.0, yc);
    const bellFlare = 0.162 * Math.pow(flareT, 2.04);

    if (yc <= upperRefY) {
      const t = clamp((yc - flareRefY) / (upperRefY - flareRefY), 0, 1);
      // Slight mature lower-bole taper into clean straight upper column
      const coreR = THREE.MathUtils.lerp(spec.trunkBaseRadius, spec.trunkUpperRadius, Math.pow(t, 0.88));
      return coreR + bellFlare;
    }

    if (yc <= spec.mainTrunkHeight) {
      const t = (yc - upperRefY) / Math.max(0.01, spec.mainTrunkHeight - upperRefY);
      return THREE.MathUtils.lerp(spec.trunkUpperRadius, 0.088, t);
    }

    const t = (yc - spec.mainTrunkHeight) / Math.max(0.01, spec.leaderTipY - spec.mainTrunkHeight);
    return THREE.MathUtils.lerp(0.088, 0.018, Math.pow(t, 0.92));
  };

  const sampleSculptedRadius = (y: number, theta: number): number => {
    let r = sampleRadiusAtY(y);
    // Soft rounded lower ground-collar swells
    if (y < spec.baseY + 3.5) {
      for (const sw of baseSwells) {
        const vFade = 1 - smoothstep(spec.baseY, spec.baseY + sw.reachY, y);
        if (vFade <= 0) continue;
        const dAng = wrapAngleDiff(theta, sw.angle);
        const lobe = Math.exp(-(dAng * dAng) / (2 * sw.width * sw.width));
        r += sw.strength * lobe * Math.pow(vFade, 1.85);
      }
    }
    // Very subtle natural trunk ovality & mature bark irregularity (keeps silhouette organic at 10 sides)
    const oval = Math.sin(theta * 2 + y * 0.19 + 2.65) * 0.016 * smoothstep(spec.leaderTipY, spec.baseY, y);
    const wave = Math.cos(theta * 3 - y * 0.26 - 1.95) * 0.009 * smoothstep(spec.leaderTipY, spec.baseY + 2, y);
    return Math.max(0.016, r + oval + wave);
  };

  const trunkPoints: THREE.Vector3[] = [];
  const trunkPtCount = 16;
  for (let i = 0; i < trunkPtCount; i++) {
    const t = i / (trunkPtCount - 1);
    const y = THREE.MathUtils.lerp(spec.baseY, spec.leaderTipY, t);
    trunkPoints.push(sampleCenterAtY(y));
  }

  const trunk: TrunkData = {
    points: trunkPoints,
    sampleCenterAtY,
    sampleRadiusAtY,
    sampleSculptedRadius,
    baseSwells,
    minY: spec.baseY,
    maxY: spec.leaderTipY,
  };

  // =========================================================================
  // 2. IRREGULAR PRIMARY & VISIBLE SECONDARY BRANCHES (NO UNIFORM WHORLS!)
  // =========================================================================
  const branches: WoodStrand[] = [];
  const branchCurves = new Map<string, { curve: THREE.CatmullRomCurve3; samples: THREE.Vector3[] }>();
  let branchSeq = 0;

  const registerBranch = (strand: WoodStrand): THREE.CatmullRomCurve3 => {
    branches.push(strand);
    const curve = new THREE.CatmullRomCurve3(strand.points, false, 'centripetal', 0.5);
    branchCurves.set(strand.id, { curve, samples: curve.getPoints(10) });
    return curve;
  };

  // 2A. 3 stout blunt self-pruned lower bark stubs on the tall lower bole for authentic character
  const stubHeights = [7.62, 8.88, 9.96];
  let stubAz = rng.range(0, Math.PI * 2);
  for (let i = 0; i < stubHeights.length; i++) {
    const sy = stubHeights[i] + rng.range(-0.28, 0.28);
    stubAz += GOLDEN_ANGLE + rng.range(-0.35, 0.35);
    const c = sampleCenterAtY(sy);
    const dx = Math.cos(stubAz);
    const dz = Math.sin(stubAz);
    const len = rng.range(0.46, 0.78);
    const dip = rng.range(-0.18, -0.04);
    const trunkR = sampleRadiusAtY(sy);
    registerBranch({
      id: `branch-stub-${branchSeq++}`,
      kind: 'branch-stub',
      parentId: 'trunk',
      points: [
        c.clone(),
        new THREE.Vector3(c.x + dx * (trunkR + len * 0.45), sy + dip * 0.4, c.z + dz * (trunkR + len * 0.45)),
        new THREE.Vector3(c.x + dx * (trunkR + len), sy + dip, c.z + dz * (trunkR + len)),
      ],
      radiusStart: rng.range(0.068, 0.095),
      radiusEnd: rng.range(0.024, 0.036),
      taperExp: 0.85,
      baseVerticalAspect: 1.12,
      tubularSegments: 2,
      radialSegments: 4,
      azimuth: stubAz,
      crownT: 0,
      parentAnchorDistance: 0,
      parentRadiusAtAnchor: trunkR,
    });
  }

  // 2B. Staggered irregular spiral primary branches (breaks flat circular whorls!)
  interface PrimaryMeta {
    strand: WoodStrand;
    curve: THREE.CatmullRomCurve3;
    tCrown: number;
    length: number;
    isHero: boolean;
    isShortInner: boolean;
  }
  const primaries: PrimaryMeta[] = [];

  const recentBranches: { y: number; az: number }[] = [];
  let cursorAz = rng.range(0, Math.PI * 2);
  let cursorY = spec.crownBaseY - 0.15;
  const crownSpan = spec.totalHeight - spec.crownBaseY;

  const pickIrregularAzimuth = (y: number, forceOppositeFrom?: number): number => {
    const base = forceOppositeFrom !== undefined ? forceOppositeFrom + Math.PI + rng.range(-0.72, 0.72) : cursorAz;
    let bestAz = base + rng.range(-0.46, 0.46);
    let bestScore = -Infinity;

    // Pick among a few jittered candidates to avoid vertical stacking while keeping organic irregularity
    for (let attempt = 0; attempt < 6; attempt++) {
      const cand =
        attempt === 0
          ? base + rng.range(-0.44, 0.44)
          : base + rng.range(-0.95, 0.95);
      let minAngularSep = Math.PI;
      for (const prev of recentBranches) {
        const dy = Math.abs(y - prev.y);
        if (dy > 2.3) continue;
        const sep = Math.abs(wrapAngleDiff(cand, prev.az)) + dy * 0.24;
        if (sep < minAngularSep) minAngularSep = sep;
      }
      const score = minAngularSep + rng.range(-0.18, 0.18);
      if (score > bestScore) {
        bestScore = score;
        bestAz = cand;
      }
    }
    return bestAz;
  };

  // Track subtle compass coverage in 4 vertical bands so no 360-degree view has a bald vertical stripe
  const spawnPrimary = (attachY: number, az: number, roleHint: 'normal' | 'hero' | 'inner'): void => {
    const clampedY = clamp(attachY, spec.crownBaseY - 0.35, spec.leaderTipY - 0.32);
    const tCrown = clamp((clampedY - spec.crownBaseY) / crownSpan, 0, 1);
    const envR = evaluateCrownEnvelope(tCrown, spec.maxCrownRadius);

    const isHero = roleHint === 'hero';
    const isShortInner = roleHint === 'inner';

    // Subtract expected outer frond tip reach so outer foliage forms the clean conical envelope
    const frondScaleEst = THREE.MathUtils.lerp(2.22, 0.86, Math.pow(tCrown, 0.86));
    const outerOverhang = frondScaleEst * 0.74;

    let lengthMult = rng.range(0.76, 1.04);
    if (isHero) lengthMult = rng.range(1.07, 1.17);
    if (isShortInner) lengthMult = rng.range(0.56, 0.72);

    const rawTargetReach = envR * lengthMult;
    const minWoodLen = THREE.MathUtils.lerp(1.55, 0.38, tCrown);
    const maxWoodLen = Math.max(minWoodLen, spec.maxCrownRadius - outerOverhang - 0.12);
    const woodLen = clamp(rawTargetReach - outerOverhang * 0.68, minWoodLen, maxWoodLen);

    const origin = sampleCenterAtY(clampedY);
    const trunkR = sampleRadiusAtY(clampedY);
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    const px = -dz;
    const pz = dx;

    // Natural mature pine pitch profile: sweeping drooped lower arms -> level mid -> ascending upper shoots
    let basePitch: number;
    let midSag: number;
    let tipLift: number;
    if (tCrown < 0.24) {
      basePitch = rng.range(-0.36, -0.12);
      midSag = -rng.range(0.26, 0.55) * (woodLen / 4.2);
      tipLift = rng.range(0.19, 0.45);
    } else if (tCrown < 0.62) {
      const m = (tCrown - 0.24) / 0.38;
      basePitch = THREE.MathUtils.lerp(rng.range(-0.17, 0.05), rng.range(0.07, 0.26), m);
      midSag = -rng.range(0.08, 0.26) * (1 - m * 0.6) * (woodLen / 3.4);
      tipLift = rng.range(0.14, 0.34);
    } else {
      const u = (tCrown - 0.62) / 0.38;
      basePitch = THREE.MathUtils.lerp(rng.range(0.21, 0.38), rng.range(0.54, 0.80), u);
      midSag = -rng.range(0.0, 0.06);
      tipLift = rng.range(0.08, 0.24);
    }

    // Subtle organic lateral curve (wind & phototropism)
    const bend1 = (rng.range(-0.15, 0.15) + 0.03) * woodLen;
    const bend2 = bend1 * rng.range(0.35, 1.35) + rng.range(-0.11, 0.11) * woodLen;

    const p0 = origin.clone(); // Anchored on trunk centerline -> guaranteed 0 disconnection gap!
    const p1 = new THREE.Vector3(
      origin.x + dx * (woodLen * 0.34) + px * (bend1 * 0.42),
      origin.y + Math.sin(basePitch) * (woodLen * 0.34) + midSag * 0.55,
      origin.z + dz * (woodLen * 0.34) + pz * (bend1 * 0.42),
    );
    const p2 = new THREE.Vector3(
      origin.x + dx * (woodLen * 0.72) + px * bend1,
      origin.y + Math.sin(basePitch) * (woodLen * 0.72) + midSag + tipLift * 0.28,
      origin.z + dz * (woodLen * 0.72) + pz * bend1,
    );
    const p3 = new THREE.Vector3(
      origin.x + dx * woodLen + px * bend2,
      origin.y + Math.sin(basePitch) * woodLen + midSag * 0.55 + tipLift,
      origin.z + dz * woodLen + pz * bend2,
    );

    const rStart = clamp(
      trunkR * THREE.MathUtils.lerp(0.36, 0.48, tCrown) * (isHero ? 1.12 : isShortInner ? 0.80 : rng.range(0.88, 1.05)),
      0.018,
      0.165,
    );
    const rEnd = clamp(rStart * 0.18, 0.008, 0.026);

    // Aggressive low-poly topology scaled by visual prominence
    const tubularSegments = tCrown < 0.30 ? 3 : 2;
    const radialSegments = tCrown < 0.24 ? 5 : 4;

    const strand: WoodStrand = {
      id: `branch-primary-${branchSeq++}`,
      kind: 'branch-primary',
      parentId: 'trunk',
      points: [p0, p1, p2, p3],
      radiusStart: rStart,
      radiusEnd: rEnd,
      taperExp: 1.12,
      baseVerticalAspect: tCrown < 0.35 ? 1.16 : 1.06,
      tubularSegments,
      radialSegments,
      azimuth: az,
      crownT: tCrown,
      parentAnchorDistance: 0,
      parentRadiusAtAnchor: trunkR,
    };

    const curve = registerBranch(strand);
    primaries.push({ strand, curve, tCrown, length: woodLen, isHero, isShortInner });
    recentBranches.push({ y: clampedY, az });
    if (recentBranches.length > 12) recentBranches.shift();
  };

  // Seed 4 asymmetric lower-skirt foundation arms around all 4 quadrants at staggered heights (10.5..12.1m)
  const skirtStartAz = rng.range(0, Math.PI * 2);
  const skirtOffsets = [0.0, 0.56, 1.00, 1.46];
  for (let i = 0; i < 4; i++) {
    const az = skirtStartAz + i * (Math.PI * 0.5) + rng.range(-0.34, 0.34);
    const role = i === 0 || i === 2 ? 'hero' : 'normal';
    spawnPrimary(spec.crownBaseY + skirtOffsets[i] + rng.range(-0.18, 0.18), az, role);
  }

  cursorY = spec.crownBaseY + 1.55;
  cursorAz = skirtStartAz + GOLDEN_ANGLE * 2.1;
  let stepIdx = 0;

  while (cursorY < spec.leaderTipY - 0.38) {
    const tCrown = clamp((cursorY - spec.crownBaseY) / crownSpan, 0, 1);

    // Variable organic step distance: larger expressive breathing pauses in lower-mid, tighter near apex
    const baseStep = THREE.MathUtils.lerp(0.608, 0.342, Math.pow(tCrown, 0.78));
    const irregularStep = baseStep * rng.range(0.62, 1.42);

    const az = pickIrregularAzimuth(cursorY);
    const jitterY = rng.range(-0.24, 0.24) * (1 - tCrown * 0.45);
    const roll = rng.next();
    const role: 'normal' | 'hero' | 'inner' =
      tCrown < 0.72 && roll < 0.17 ? 'hero' : tCrown < 0.74 && roll > 0.84 ? 'inner' : 'normal';

    spawnPrimary(cursorY + jitterY, az, role);

    // Occasional irregular staggered offset companion on the opposite side (breaks rigid single spiral)
    if (tCrown < 0.82 && rng.chance(tCrown < 0.35 ? 0.33 : 0.25)) {
      const twinY = cursorY + rng.range(0.14, 0.36);
      if (twinY < spec.leaderTipY - 0.38) {
        const twinAz = pickIrregularAzimuth(twinY, az);
        const twinRole: 'normal' | 'hero' | 'inner' = rng.chance(0.28) ? 'inner' : 'normal';
        spawnPrimary(twinY, twinAz, twinRole);
      }
    }

    cursorAz += GOLDEN_ANGLE * rng.range(0.89, 1.12);
    cursorY += irregularStep;
    stepIdx++;
    if (stepIdx > 80) break;
  }

  // 2C. Visible secondary lateral boughs ONLY on lower/mid wide primaries (omit buried micro-twigs!)
  interface SecondaryMeta {
    strand: WoodStrand;
    curve: THREE.CatmullRomCurve3;
    parent: PrimaryMeta;
    tAttach: number;
    length: number;
  }
  const secondaries: SecondaryMeta[] = [];

  for (let i = 0; i < primaries.length; i++) {
    const pm = primaries[i];
    if (pm.tCrown > 0.68 || pm.length < 1.75) continue;

    let secCount = 1;
    if (pm.length > 3.55 || (pm.isHero && pm.length > 2.6)) {
      secCount = 3;
    } else if (pm.length > 2.45) {
      secCount = 2;
    }

    const firstSide: 1 | -1 = i % 2 === 0 ? 1 : -1;
    for (let s = 0; s < secCount; s++) {
      const side: 1 | -1 = s % 2 === 0 ? firstSide : firstSide === 1 ? -1 : 1;
      const tAttach = clamp(
        THREE.MathUtils.lerp(0.32, 0.72, secCount === 1 ? 0.52 : s / (secCount - 1)) + rng.range(-0.07, 0.07),
        0.26,
        0.78,
      );
      const origin = pm.curve.getPoint(tAttach);
      const pTan = pm.curve.getTangent(tAttach).normalize();
      const parentR = sampleStrandRadius(pm.strand, tAttach);

      const baseAz = Math.atan2(pTan.z, pTan.x);
      const forkAngle = side * rng.range(0.54, 0.94);
      const secAz = baseAz + forkAngle;
      const dx = Math.cos(secAz);
      const dz = Math.sin(secAz);

      const remain = pm.length * (1 - tAttach * 0.52);
      const secLen = clamp(remain * rng.range(0.42, 0.62), 0.72, 2.05);
      const pitch = pTan.y * 0.45 + rng.range(-0.06, 0.18);
      const lift = rng.range(0.06, 0.22);

      const sp0 = origin.clone();
      const sp1 = new THREE.Vector3(
        origin.x + dx * (secLen * 0.52),
        origin.y + pitch * (secLen * 0.52) + lift * 0.2,
        origin.z + dz * (secLen * 0.52),
      );
      const sp2 = new THREE.Vector3(
        origin.x + dx * secLen,
        origin.y + pitch * secLen + lift,
        origin.z + dz * secLen,
      );

      // Keep secondary branch tips comfortably inside max crown radius envelope
      const envAtTip = evaluateCrownEnvelope(
        clamp((sp2.y - spec.crownBaseY) / crownSpan, 0, 1),
        spec.maxCrownRadius,
      );
      const tipR = Math.hypot(sp2.x, sp2.z);
      if (tipR > envAtTip * 1.06) {
        const pull = (envAtTip * 1.02) / Math.max(0.01, tipR);
        sp2.x *= pull;
        sp2.z *= pull;
        sp1.lerpVectors(sp0, sp2, 0.52);
        sp1.y += lift * 0.15;
      }

      const secStrand: WoodStrand = {
        id: `branch-secondary-${branchSeq++}`,
        kind: 'branch-secondary',
        parentId: pm.strand.id,
        points: [sp0, sp1, sp2],
        radiusStart: Math.max(0.014, parentR * rng.range(0.56, 0.70)),
        radiusEnd: 0.008,
        taperExp: 1.05,
        baseVerticalAspect: 1.04,
        tubularSegments: 2,
        radialSegments: 3, // Sleek triangular cross-section saves 33% tris on outer twigs
        azimuth: secAz,
        crownT: pm.tCrown,
        parentAnchorDistance: 0,
        parentRadiusAtAnchor: parentR,
      };
      const secCurve = registerBranch(secStrand);
      secondaries.push({ strand: secStrand, curve: secCurve, parent: pm, tAttach, length: secLen });
    }
  }

  // =========================================================================
  // 3. LOW-POLY VOLUMETRIC PINE FOLIAGE (~15-25% AIRIER, ZERO CUSHION BLOBS)
  // =========================================================================
  const foliage: FoliagePlacement[] = [];
  const worldUp = new THREE.Vector3(0, 1, 0);
  const sunDir = new THREE.Vector3(30, 52, 26).normalize();

  const pushFoliage = (
    kind: FoliageLayerKind,
    parentBranchId: string,
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    scale: THREE.Vector3,
    roll: number,
    heightT: number,
    radialT: number,
    sunAdjust = 0,
  ) => {
    const unitDir = dir.clone().normalize();
    const entry = branchCurves.get(parentBranchId);
    const branchAnchorDistance = entry
      ? minDistToCurve(pos, entry.samples)
      : Math.hypot(pos.x - sampleCenterAtY(pos.y).x, pos.z - sampleCenterAtY(pos.y).z);

    const sunDot = clamp(unitDir.dot(sunDir) * 0.5 + 0.5, 0, 1);
    const sunBias = clamp(
      radialT * 0.44 + sunDot * 0.24 + heightT * 0.16 + rng.range(-0.08, 0.08) + sunAdjust,
      0,
      1,
    );

    const extentRadius =
      kind === 'broad'
        ? scale.z * 0.96
        : kind === 'spray'
          ? scale.z * 0.86
          : scale.z * 0.40;
    const extentTop =
      kind === 'apical'
        ? Math.max(0.12, unitDir.y * scale.z * 0.96 + 0.06)
        : Math.max(0.16, unitDir.y * scale.z * 0.90 + scale.y * 0.28);

    foliage.push({
      kind,
      parentBranchId,
      position: pos,
      direction: unitDir,
      up: worldUp.clone(),
      scale,
      roll,
      extentRadius,
      extentTop,
      heightT: clamp(heightT, 0, 1),
      radialT: clamp(radialT, 0, 1),
      sunBias,
      hueShift: rng.signed(),
      branchAnchorDistance,
    });
  };

  // 3A. Primary branch foliage pads (feathery layered low-poly bouquets with natural breathing windows)
  for (let i = 0; i < primaries.length; i++) {
    const pm = primaries[i];
    const tC = pm.tCrown;
    const baseS = THREE.MathUtils.lerp(2.71, 1.11, Math.pow(tC, 0.85));
    const envR = Math.max(0.55, evaluateCrownEnvelope(tC, spec.maxCrownRadius));

    // Terminal wide outward-sweeping pine frond bouquet at every primary tip
    const tipT = rng.range(0.84, 0.94);
    const tipPos = pm.curve.getPoint(tipT);
    const tipTan = pm.curve.getTangent(tipT).normalize();
    const tipDir = tipTan.clone();
    tipDir.y = clamp(
      tipDir.y + THREE.MathUtils.lerp(-0.14, 0.16, tC) + rng.range(-0.08, 0.10),
      -0.36,
      0.72,
    );
    const tipScaleMul = pm.isHero ? rng.range(1.04, 1.15) : pm.isShortInner ? rng.range(0.86, 0.98) : rng.range(0.94, 1.08);
    const tipScale = new THREE.Vector3(
      baseS * tipScaleMul * rng.range(0.98, 1.10),
      baseS * tipScaleMul * rng.range(0.66, 0.78),
      baseS * tipScaleMul * rng.range(0.94, 1.06),
    );
    const tipRadT = clamp(Math.hypot(tipPos.x, tipPos.z) / envR, 0.25, 1.0);
    pushFoliage(
      'broad',
      pm.strand.id,
      tipPos.clone().add(new THREE.Vector3(0, rng.range(0.02, 0.12), 0)),
      tipDir,
      tipScale,
      rng.range(-0.22, 0.22),
      tC,
      tipRadT,
      0.08,
    );

    // Mid-span staggered broad fans fanning asymmetrically along the bough (~20% airier than baseline)
    const pairStations =
      pm.length > 3.1
        ? [0.34, 0.58, 0.78]
        : pm.length > 1.85
          ? [0.38, 0.66]
          : pm.length > 1.05
            ? [0.44, 0.70]
            : [0.50];

    for (let k = 0; k < pairStations.length; k++) {
      const st = clamp(pairStations[k] + rng.range(-0.06, 0.06), 0.24, 0.86);
      const pt = pm.curve.getPoint(st);
      const tan = pm.curve.getTangent(st).normalize();
      const bAz = Math.atan2(tan.z, tan.x);
      const radT = clamp(Math.hypot(pt.x, pt.z) / envR, 0.15, 0.96);

      // Alternate single vs paired pads organically to avoid mechanical herringbone symmetry
      const bothSides = pm.length > 1.67 && (k > 0 || rng.chance(0.78));
      const sides: (1 | -1)[] = bothSides ? [-1, 1] : [((i + k) % 2 === 0 ? 1 : -1)];

      for (const side of sides) {
        const yaw = side * rng.range(0.44, 0.88);
        const fAz = bAz + yaw;
        const pitch = THREE.MathUtils.lerp(-0.22, 0.22, tC) + rng.range(-0.14, 0.14);
        const fDir = new THREE.Vector3(
          Math.cos(fAz) * Math.cos(pitch),
          Math.sin(pitch),
          Math.sin(fAz) * Math.cos(pitch),
        );
        const stationFactor = THREE.MathUtils.lerp(0.88, 1.04, st);
        const sMul = baseS * stationFactor * rng.range(0.86, 1.06);
        const offset = new THREE.Vector3(
          Math.cos(fAz) * rng.range(0.06, 0.18),
          rng.range(0.0, 0.14),
          Math.sin(fAz) * rng.range(0.06, 0.18),
        );
        pushFoliage(
          'broad',
          pm.strand.id,
          pt.clone().add(offset),
          fDir,
          new THREE.Vector3(sMul * rng.range(0.98, 1.14), sMul * rng.range(0.64, 0.78), sMul * rng.range(0.92, 1.06)),
          side * rng.range(0.06, 0.26) + rng.range(-0.12, 0.12),
          tC,
          radT,
          st > 0.65 ? 0.04 : -0.06,
        );
      }
    }

    // Subtle upper-arch sun tuft on mid/lower boughs for rounded plush 3D volume (eliminates flat pads)
    if (pm.length > 1.38 && rng.chance(0.75)) {
      const topT = rng.range(0.56, 0.78);
      const topPt = pm.curve.getPoint(topT);
      const topTan = pm.curve.getTangent(topT).normalize();
      const topDir = new THREE.Vector3(
        topTan.x + rng.range(-0.24, 0.24),
        clamp(topTan.y + rng.range(0.18, 0.42), 0.14, 0.68),
        topTan.z + rng.range(-0.24, 0.24),
      );
      const s = baseS * rng.range(0.70, 0.88);
      pushFoliage(
        'spray',
        pm.strand.id,
        topPt.clone().add(new THREE.Vector3(0, rng.range(0.08, 0.20), 0)),
        topDir,
        new THREE.Vector3(s * 1.04, s * 0.78, s * 0.92),
        rng.range(-0.28, 0.28),
        tC,
        clamp(Math.hypot(topPt.x, topPt.z) / envR, 0.25, 0.95),
        0.12,
      );
    }

    // Recessed deep-forest inner trunk-veiling spray on ~75% of primaries (rich natural shadow heart)
    if (tC > 0.04 && tC < 0.90 && (i % 4 !== 1 || pm.isShortInner)) {
      const inT = clamp(rng.range(0.14, 0.30), 0.12, 0.34);
      const inPt = pm.curve.getPoint(inT);
      const inAz = pm.strand.azimuth + rng.range(-0.65, 0.65);
      const inPitch = rng.range(-0.22, 0.18);
      const inDir = new THREE.Vector3(
        Math.cos(inAz) * Math.cos(inPitch),
        Math.sin(inPitch),
        Math.sin(inAz) * Math.cos(inPitch),
      );
      const inS = baseS * rng.range(0.84, 1.06);
      pushFoliage(
        'spray',
        pm.strand.id,
        inPt.clone().add(new THREE.Vector3(0, rng.range(-0.14, 0.12), 0)),
        inDir,
        new THREE.Vector3(inS * 1.14, inS * 0.94, inS * 0.96),
        rng.range(-0.48, 0.48),
        tC,
        0.10,
        -0.28, // Deep rich forest-pine shadow heart
      );
    }
  }

  // 3B. Secondary lateral branch foliage clusters (creates rich layered side-silhouette sprays)
  for (let i = 0; i < secondaries.length; i++) {
    const sm = secondaries[i];
    const tC = sm.parent.tCrown;
    const baseS = THREE.MathUtils.lerp(1.76, 0.99, Math.pow(tC, 0.82));
    const envR = Math.max(0.7, evaluateCrownEnvelope(tC, spec.maxCrownRadius));

    // Tip bouquet on every secondary fork
    const tipPt = sm.curve.getPoint(rng.range(0.82, 0.95));
    const tipTan = sm.curve.getTangent(0.88).normalize();
    const tipDir = tipTan.clone();
    tipDir.y = clamp(tipDir.y + rng.range(-0.22, 0.14), -0.36, 0.48);
    const tipRadT = clamp(Math.hypot(tipPt.x, tipPt.z) / envR, 0.25, 1.0);

    // Use lush 'broad' on larger outer skirt secondaries, sleeker 'spray' on smaller ones
    const useBroad = sm.length > 1.38 && i % 2 === 0;
    const sTip = baseS * rng.range(0.84, 1.04);
    pushFoliage(
      useBroad ? 'broad' : 'spray',
      sm.strand.id,
      tipPt.clone().add(new THREE.Vector3(0, rng.range(-0.02, 0.10), 0)),
      tipDir,
      new THREE.Vector3(sTip * 1.04, sTip * 0.72, sTip * 0.98),
      rng.range(-0.30, 0.30),
      tC,
      tipRadT,
      0.04,
    );

    // Mid-span lateral spray on longer secondary boughs
    if (sm.length > 1.14) {
      const mPt = sm.curve.getPoint(rng.range(0.42, 0.58));
      const mAz = sm.strand.azimuth + (i % 2 === 0 ? 1 : -1) * rng.range(0.42, 0.82);
      const mPitch = rng.range(-0.20, 0.16);
      const mDir = new THREE.Vector3(
        Math.cos(mAz) * Math.cos(mPitch),
        Math.sin(mPitch),
        Math.sin(mAz) * Math.cos(mPitch),
      );
      const sMid = baseS * rng.range(0.70, 0.88);
      pushFoliage(
        'spray',
        sm.strand.id,
        mPt.clone().add(new THREE.Vector3(0, rng.range(0.0, 0.10), 0)),
        mDir,
        new THREE.Vector3(sMid * 1.02, sMid * 0.76, sMid * 0.90),
        rng.range(-0.35, 0.35),
        tC,
        clamp(Math.hypot(mPt.x, mPt.z) / envR, 0.2, 0.92),
        -0.05,
      );
    }
  }

  // 3C. Natural pointed upper leader & apical spire (completely encloses leaderTipY = 34.05m -> 35.2m!)
  const spireBaseY = spec.mainTrunkHeight - 0.5; // 32.0m
  const spireRings = [
    { y: spireBaseY + 0.15, count: 4, spread: 0.22, tilt: 0.68, scale: 1.06 },
    { y: spireBaseY + 0.72, count: 4, spread: 0.18, tilt: 0.54, scale: 0.96 },
    { y: spireBaseY + 1.24, count: 4, spread: 0.13, tilt: 0.40, scale: 0.86 },
    { y: spireBaseY + 1.72, count: 4, spread: 0.08, tilt: 0.26, scale: 0.78 },
    { y: spireBaseY + 2.10, count: 3, spread: 0.04, tilt: 0.14, scale: 0.72 },
  ];

  let spireAz = rng.range(0, Math.PI * 2);
  for (let r = 0; r < spireRings.length; r++) {
    const ring = spireRings[r];
    for (let k = 0; k < ring.count; k++) {
      const y = ring.y + rng.range(-0.09, 0.09);
      const c = sampleCenterAtY(Math.min(y, spec.leaderTipY));
      const az = spireAz + (k / ring.count) * Math.PI * 2 + rng.range(-0.26, 0.26);
      const pos = new THREE.Vector3(c.x + Math.cos(az) * ring.spread, y, c.z + Math.sin(az) * ring.spread);
      const sinT = Math.sin(ring.tilt + rng.range(-0.07, 0.07));
      const cosT = Math.cos(ring.tilt + rng.range(-0.07, 0.07));
      const dir = new THREE.Vector3(Math.cos(az) * sinT, cosT, Math.sin(az) * sinT);
      const hT = clamp((y - spec.crownBaseY) / crownSpan, 0.85, 1.0);
      const s = ring.scale * rng.range(0.92, 1.06);
      pushFoliage(
        'apical',
        'trunk',
        pos,
        dir,
        new THREE.Vector3(s * 0.92, s * 0.92, s * 1.12),
        rng.range(0, Math.PI),
        hT,
        0.72,
        -0.06, // Seamless color match with upper crown (no harsh bright hat!)
      );
    }
    spireAz += GOLDEN_ANGLE;
  }

  // Final central vertical terminal needle candle + 2 hugging sub-candles reaching exact 35.2m tip!
  const apexCenter = sampleCenterAtY(spec.leaderTipY);
  const terminalLen = Math.max(0.85, spec.totalHeight - (spec.leaderTipY - 0.10));
  pushFoliage(
    'apical',
    'trunk',
    new THREE.Vector3(apexCenter.x, spec.leaderTipY - 0.10, apexCenter.z),
    new THREE.Vector3(0.015, 0.999, -0.012),
    new THREE.Vector3(0.56, 0.56, terminalLen / 1.0),
    0.35,
    1.0,
    0.78,
    -0.04,
  );
  for (let k = 0; k < 2; k++) {
    const a = spireAz + k * Math.PI + rng.range(-0.35, 0.35);
    pushFoliage(
      'apical',
      'trunk',
      new THREE.Vector3(apexCenter.x + Math.cos(a) * 0.03, spec.leaderTipY - 0.24, apexCenter.z + Math.sin(a) * 0.03),
      new THREE.Vector3(Math.cos(a) * 0.12, 0.99, Math.sin(a) * 0.12),
      new THREE.Vector3(0.62, 0.62, terminalLen * 0.84),
      rng.range(0, Math.PI),
      0.99,
      0.74,
      -0.06,
    );
  }

  return {
    spec,
    trunk,
    branches,
    foliage,
  };
}

/**
 * Computes structural, dimensional, and connectivity QA metrics for a generated TreeSkeleton.
 */
export function computeSkeletonMetrics(skeleton: TreeSkeleton): TreeMetrics {
  const { spec, trunk, branches, foliage } = skeleton;

  let minY = trunk.minY;
  let maxY = trunk.maxY;
  let maxCrownRadius = 0;
  let maxDisconnectedBranchGap = 0;
  let primaryBranchCount = 0;
  let secondaryBranchCount = 0;
  let lowestLiveBranchY = Infinity;

  for (const b of branches) {
    if (b.kind === 'branch-primary') {
      primaryBranchCount++;
      if (b.points[0].y < lowestLiveBranchY) lowestLiveBranchY = b.points[0].y;
    } else if (b.kind === 'branch-secondary') {
      secondaryBranchCount++;
    }
    const gap = Math.max(0, b.parentAnchorDistance - b.parentRadiusAtAnchor * 0.95);
    if (gap > maxDisconnectedBranchGap) maxDisconnectedBranchGap = gap;

    for (const p of b.points) {
      if (p.y > maxY) maxY = p.y;
      if (b.kind !== 'branch-stub') {
        const r = Math.hypot(p.x, p.z);
        if (r > maxCrownRadius) maxCrownRadius = r;
      }
    }
  }

  const foliageCounts: Record<FoliageLayerKind, number> = {
    broad: 0,
    spray: 0,
    apical: 0,
  };
  let maxDisconnectedFoliageGap = 0;
  let highestFoliageY = -Infinity;

  for (const f of foliage) {
    foliageCounts[f.kind]++;
    if (f.branchAnchorDistance > maxDisconnectedFoliageGap) {
      maxDisconnectedFoliageGap = f.branchAnchorDistance;
    }
    const horizDir = Math.hypot(f.direction.x, f.direction.z);
    const outerX = f.position.x + f.direction.x * f.extentRadius;
    const outerZ = f.position.z + f.direction.z * f.extentRadius;
    const r = Math.max(
      Math.hypot(f.position.x, f.position.z) + f.extentRadius * Math.max(0.35, horizDir),
      Math.hypot(outerX, outerZ),
    );
    if (r > maxCrownRadius) maxCrownRadius = r;

    const topY = f.position.y + f.extentTop;
    if (topY > highestFoliageY) highestFoliageY = topY;
    if (topY > maxY) maxY = topY;
  }

  const bareTrunkHeight = Number.isFinite(lowestLiveBranchY) ? lowestLiveBranchY - spec.baseY : spec.crownBaseY;

  return {
    minY: Number(minY.toFixed(3)),
    maxY: Number(maxY.toFixed(3)),
    totalHeight: Number((maxY - minY).toFixed(3)),
    mainTrunkHeight: Number((spec.mainTrunkHeight - spec.baseY).toFixed(3)),
    bareTrunkHeight: Number(bareTrunkHeight.toFixed(3)),
    trunkBaseDiameter: Number((trunk.sampleRadiusAtY(spec.baseY + 2.4) * 2).toFixed(3)),
    trunkCollarDiameter: Number((trunk.sampleRadiusAtY(spec.baseY) * 2).toFixed(3)),
    trunkMidDiameter: Number((trunk.sampleRadiusAtY(spec.mainTrunkHeight * 0.5) * 2).toFixed(3)),
    trunkUpperDiameter: Number((trunk.sampleRadiusAtY(spec.mainTrunkHeight - 2.5) * 2).toFixed(3)),
    maxCrownRadius: Number(maxCrownRadius.toFixed(3)),
    crownWidth: Number((maxCrownRadius * 2).toFixed(3)),
    branchCount: branches.length,
    primaryBranchCount,
    secondaryBranchCount,
    foliageCounts,
    totalFoliageInstances: foliage.length,
    leaderTipY: Number(spec.leaderTipY.toFixed(3)),
    topFoliageClearance: Number((highestFoliageY - spec.leaderTipY).toFixed(3)),
    maxDisconnectedBranchGap: Number(maxDisconnectedBranchGap.toFixed(4)),
    maxDisconnectedFoliageGap: Number(maxDisconnectedFoliageGap.toFixed(4)),
  };
}

// ============================================================================
// PROCEDURAL GEOMETRIES (TRUNK, BRANCHES, FOLIAGE)
// ============================================================================

/**
 * Builds the ultra-optimized low-poly sculpted main pine trunk geometry (~320 triangles).
 * - 16 non-uniform vertical rings concentrated around the natural flared ground collar (y = 0..3.5m).
 * - 10 radial segments with seamless UV wrapping.
 * - Clean closed flat bottom cap flush at y = 0.0m (ZERO exposed roots, solid when orbited underneath).
 * - Outward CCW winding verified for Three.js front-face culling & tangent-space normal maps.
 */
export function buildTrunkGeometry(
  trunk: TrunkData,
  baseY: number,
  crownBaseY: number,
): THREE.BufferGeometry {
  const maxY = trunk.maxY;
  const span = maxY - baseY;

  // Non-uniform ring heights: denser near the flared base, sleek vertical spans up the tall bole
  const ringHeights = [
    baseY,
    baseY + 0.38,
    baseY + 0.92,
    baseY + 1.65,
    baseY + 2.55,
    baseY + 3.80,
    baseY + 6.10,
    baseY + 8.50,
    crownBaseY,
    crownBaseY + (maxY - crownBaseY) * 0.16,
    crownBaseY + (maxY - crownBaseY) * 0.32,
    crownBaseY + (maxY - crownBaseY) * 0.48,
    crownBaseY + (maxY - crownBaseY) * 0.64,
    crownBaseY + (maxY - crownBaseY) * 0.79,
    crownBaseY + (maxY - crownBaseY) * 0.91,
    maxY,
  ];

  const ringCount = ringHeights.length;
  const radialSegs = 12;
  const ringStride = radialSegs + 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // UV vertical scale calibrated for 512x512 seamless 16x4 tall-plate bark texture (~3.8m per tile)
  const vPerMeter = 0.26;

  for (let r = 0; r < ringCount; r++) {
    const y = ringHeights[r];
    const center = trunk.sampleCenterAtY(y);
    const heightT = clamp((y - baseY) / span, 0, 1);

    // Subtle organic vertex shading: richer ground-collar AO, warm sunlit bole, gentle crown shade
    const groundAO = THREE.MathUtils.lerp(0.76, 1.0, smoothstep(baseY, baseY + 1.85, y));
    const crownShade = 1.0 - 0.12 * smoothstep(crownBaseY - 1.2, crownBaseY + 4.5, y) * (1 - smoothstep(0.76, 1.0, heightT));
    const upperWarmth = smoothstep(0.58, 0.96, heightT);

    const baseR = clamp((1.0 + upperWarmth * 0.08) * groundAO * crownShade, 0.55, 1.12);
    const baseG = clamp((0.99 + upperWarmth * 0.02) * groundAO * crownShade, 0.52, 1.06);
    const baseB = clamp((0.97 - upperWarmth * 0.04) * groundAO * crownShade, 0.50, 1.02);

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const theta = u * Math.PI * 2;
      const rad = trunk.sampleSculptedRadius(y, theta);
      const px = center.x + Math.cos(theta) * rad;
      const pz = center.z + Math.sin(theta) * rad;

      positions.push(px, y, pz);
      uvs.push(u, (y - baseY) * vPerMeter);

      // Very gentle cavity shading between lower collar swells
      const nomRad = trunk.sampleRadiusAtY(y);
      const swellAO = y < baseY + 3.4 ? clamp(0.95 + (rad - nomRad) * 0.85, 0.88, 1.04) : 1.0;
      colors.push(baseR * swellAO, baseG * swellAO, baseB * swellAO);
    }
  }

  // Side surface quads — outward CCW winding: (a, c, b) & (b, c, d)
  for (let r = 0; r < ringCount - 1; r++) {
    const row0 = r * ringStride;
    const row1 = (r + 1) * ringStride;
    for (let s = 0; s < radialSegs; s++) {
      const a = row0 + s;
      const b = row0 + s + 1;
      const c = row1 + s;
      const d = row1 + s + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Clean closed flat bottom cap flush at y = baseY (normal facing -Y)
  const baseCenter = trunk.sampleCenterAtY(baseY);
  const botCenterIdx = positions.length / 3;
  positions.push(baseCenter.x, baseY, baseCenter.z);
  uvs.push(0.5, 0.5);
  colors.push(0.62, 0.58, 0.54);

  const botRingStart = positions.length / 3;
  for (let s = 0; s <= radialSegs; s++) {
    const u = s / radialSegs;
    const theta = u * Math.PI * 2;
    const rad = trunk.sampleSculptedRadius(baseY, theta);
    positions.push(baseCenter.x + Math.cos(theta) * rad, baseY, baseCenter.z + Math.sin(theta) * rad);
    uvs.push(0.5 + Math.cos(theta) * 0.45, 0.5 + Math.sin(theta) * 0.45);
    colors.push(0.66, 0.62, 0.58);
  }
  for (let s = 0; s < radialSegs; s++) {
    indices.push(botCenterIdx, botRingStart + s, botRingStart + s + 1);
  }

  // Clean closed top cap at leaderTipY (normal facing +Y)
  const topCenter = trunk.sampleCenterAtY(maxY);
  const topCenterIdx = positions.length / 3;
  positions.push(topCenter.x, maxY, topCenter.z);
  uvs.push(0.5, (maxY - baseY) * vPerMeter);
  colors.push(0.92, 0.88, 0.82);

  const lastRow = (ringCount - 1) * ringStride;
  for (let s = 0; s < radialSegs; s++) {
    indices.push(topCenterIdx, lastRow + s + 1, lastRow + s);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeTangents();
  return geo;
}

/**
 * Builds one ultra-lean non-indexed BufferGeometry containing all wood branch strands (1 draw call).
 * - Uses each strand's low-poly tubularSegments & radialSegments directly (no hidden subdivision).
 * - Omits internal base caps (every branch begins embedded on its parent centerline).
 * - Preserves verified outward CCW winding: (a, c, b) / (b, c, d) and tip cap (last+s, apex, last+s+1).
 */
export function buildMergedStrandsGeometry(strands: WoodStrand[]): THREE.BufferGeometry {
  let totalTris = 0;
  for (const st of strands) {
    totalTris += st.tubularSegments * st.radialSegments * 2 + st.radialSegments;
  }

  const totalVerts = totalTris * 3;
  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);
  const outCol = new Float32Array(totalVerts * 3);

  let writeVert = 0;
  const worldUp = new THREE.Vector3(0, 1, 0);
  const fallbackUp = new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const prevRight = new THREE.Vector3();

  for (const st of strands) {
    const segs = Math.max(1, st.tubularSegments);
    const sides = Math.max(3, st.radialSegments);
    const stride = sides + 1;
    const curve = new THREE.CatmullRomCurve3(st.points, false, 'centripetal', 0.5);
    const curveLen = Math.max(0.05, curve.getLength());

    const ringCount = segs + 1;
    const vCount = ringCount * stride + 1; // +1 for tip apex
    const lPos = new Float32Array(vCount * 3);
    const lNorm = new Float32Array(vCount * 3);
    const lUv = new Float32Array(vCount * 2);
    const lCol = new Float32Array(vCount * 3);

    const vScale = st.kind === 'branch-stub' ? 0.55 : 0.45;
    const uScale = st.kind === 'branch-secondary' ? 0.5 : 0.72;

    for (let r = 0; r < ringCount; r++) {
      const t = r / segs;
      const pt = curve.getPoint(t);
      const tan = curve.getTangent(t).normalize();

      if (r === 0) {
        const ref = Math.abs(tan.dot(worldUp)) > 0.94 ? fallbackUp : worldUp;
        right.crossVectors(tan, ref).normalize();
      } else {
        // Parallel-transport frame prevents sudden twist pinching on curved boughs
        right.copy(prevRight).addScaledVector(tan, -prevRight.dot(tan));
        if (right.lengthSq() < 1e-6) {
          const ref = Math.abs(tan.dot(worldUp)) > 0.94 ? fallbackUp : worldUp;
          right.crossVectors(tan, ref);
        }
        right.normalize();
      }
      prevRight.copy(right);
      up.crossVectors(right, tan).normalize();

      const rad = sampleStrandRadius(st, t);
      const vAspect = THREE.MathUtils.lerp(st.baseVerticalAspect, 1.0, smoothstep(0, 0.55, t));

      // Natural AO: darker socket nestled inside trunk/foliage, gently warmer sunlit twigs
      const socketAO = THREE.MathUtils.lerp(0.68, 0.94, smoothstep(0, 0.45, t));
      const crownShade = st.kind === 'branch-stub' ? 0.92 : THREE.MathUtils.lerp(0.84, 1.02, st.crownT);
      const colR = clamp(socketAO * crownShade * 1.02, 0.48, 1.06);
      const colG = clamp(socketAO * crownShade * 0.96, 0.45, 1.02);
      const colB = clamp(socketAO * crownShade * 0.90, 0.42, 0.98);

      for (let s = 0; s <= sides; s++) {
        const uFrac = s / sides;
        const theta = uFrac * Math.PI * 2;
        const cs = Math.cos(theta);
        const sn = Math.sin(theta);

        const nx = right.x * cs + up.x * (sn / vAspect);
        const ny = right.y * cs + up.y * (sn / vAspect);
        const nz = right.z * cs + up.z * (sn / vAspect);
        const nInv = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));

        const vi = r * stride + s;
        lPos[vi * 3] = pt.x + right.x * (cs * rad) + up.x * (sn * rad * vAspect);
        lPos[vi * 3 + 1] = pt.y + right.y * (cs * rad) + up.y * (sn * rad * vAspect);
        lPos[vi * 3 + 2] = pt.z + right.z * (cs * rad) + up.z * (sn * rad * vAspect);

        lNorm[vi * 3] = nx * nInv;
        lNorm[vi * 3 + 1] = ny * nInv;
        lNorm[vi * 3 + 2] = nz * nInv;

        lUv[vi * 2] = uFrac * uScale;
        lUv[vi * 2 + 1] = t * curveLen * vScale;

        // Subtle underside branch darkening
        const underAO = clamp(0.92 + ny * 0.08, 0.82, 1.02);
        lCol[vi * 3] = colR * underAO;
        lCol[vi * 3 + 1] = colG * underAO;
        lCol[vi * 3 + 2] = colB * underAO;
      }
    }

    // Tip apex vertex
    const endPt = curve.getPoint(1);
    const endTan = curve.getTangent(1).normalize();
    const apexIdx = ringCount * stride;
    const tipExt = Math.max(0.012, st.radiusEnd * (st.kind === 'branch-stub' ? 0.55 : 1.1));
    lPos[apexIdx * 3] = endPt.x + endTan.x * tipExt;
    lPos[apexIdx * 3 + 1] = endPt.y + endTan.y * tipExt;
    lPos[apexIdx * 3 + 2] = endPt.z + endTan.z * tipExt;
    lNorm[apexIdx * 3] = endTan.x;
    lNorm[apexIdx * 3 + 1] = endTan.y;
    lNorm[apexIdx * 3 + 2] = endTan.z;
    lUv[apexIdx * 2] = 0.35;
    lUv[apexIdx * 2 + 1] = curveLen * vScale + 0.02;
    lCol[apexIdx * 3] = 0.80;
    lCol[apexIdx * 3 + 1] = 0.74;
    lCol[apexIdx * 3 + 2] = 0.68;

    const emitTri = (i0: number, i1: number, i2: number) => {
      const idxList = [i0, i1, i2];
      for (let k = 0; k < 3; k++) {
        const src = idxList[k];
        outPos[writeVert * 3] = lPos[src * 3];
        outPos[writeVert * 3 + 1] = lPos[src * 3 + 1];
        outPos[writeVert * 3 + 2] = lPos[src * 3 + 2];
        outNorm[writeVert * 3] = lNorm[src * 3];
        outNorm[writeVert * 3 + 1] = lNorm[src * 3 + 1];
        outNorm[writeVert * 3 + 2] = lNorm[src * 3 + 2];
        outUv[writeVert * 2] = lUv[src * 2];
        outUv[writeVert * 2 + 1] = lUv[src * 2 + 1];
        outCol[writeVert * 3] = lCol[src * 3];
        outCol[writeVert * 3 + 1] = lCol[src * 3 + 1];
        outCol[writeVert * 3 + 2] = lCol[src * 3 + 2];
        writeVert++;
      }
    };

    // Side tube quads — outward CCW winding (a, c, b) / (b, c, d)
    for (let r = 0; r < segs; r++) {
      const row0 = r * stride;
      const row1 = (r + 1) * stride;
      for (let s = 0; s < sides; s++) {
        const a = row0 + s;
        const b = row0 + s + 1;
        const c = row1 + s;
        const d = row1 + s + 1;
        emitTri(a, c, b);
        emitTri(b, c, d);
      }
    }

    // Closed tip cap — outward CCW winding (last+s, apex, last+s+1)
    const lastStart = segs * stride;
    for (let s = 0; s < sides; s++) {
      emitTri(lastStart + s, apexIdx, lastStart + s + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  return geo;
}

// ============================================================================
// ULTRA-LOW-POLY VOLUMETRIC PINE FOLIAGE CARD BOUQUETS
// ============================================================================

interface CardBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createCardBuilder(): CardBuilder {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function finalizeCardBuilder(
  cb: CardBuilder,
  domeCenter: THREE.Vector3,
  domeBlend: number,
  upBias: number,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(cb.positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(cb.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cb.colors, 3));
  geo.setIndex(cb.indices);
  geo.computeVertexNormals();

  // Blend geometric face normals with a soft spherical upward-biased dome normal
  // so low-poly folded alpha cards shade like lush, velvety 3D pine cushions with zero crease seams!
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const dome = new THREE.Vector3();

  for (let i = 0; i < posAttr.count; i++) {
    p.fromBufferAttribute(posAttr, i);
    n.fromBufferAttribute(normAttr, i);
    dome.subVectors(p, domeCenter);
    dome.y += upBias;
    if (dome.lengthSq() < 1e-6) dome.set(0, 1, 0);
    dome.normalize();
    n.lerp(dome, domeBlend).normalize();
    normAttr.setXYZ(i, n.x, n.y, n.z);
  }
  normAttr.needsUpdate = true;
  return geo;
}

interface CardTransform {
  offset?: [number, number, number];
  pitch?: number;
  yaw?: number;
  roll?: number;
  zStart: number;
  zEnd: number;
  halfWBase: number;
  halfWTip: number;
  aoBase?: number;
  aoTip?: number;
  camberY?: number;
  tipDropY?: number;
}

function applyCardTransform(v: THREE.Vector3, euler: THREE.Euler, offset: [number, number, number]): void {
  v.applyEuler(euler);
  v.x += offset[0];
  v.y += offset[1];
  v.z += offset[2];
}

/**
 * Adds a sleek 2x1 folded convex V-camber card (4 triangles total, 6 vertices).
 * Gives rich 3D arched canopy volume from both side and oblique views at 1/2 the tris of a 2x2 grid.
 */
function pushFoldedVCard(cb: CardBuilder, cfg: CardTransform): void {
  const euler = new THREE.Euler(cfg.pitch ?? 0, cfg.yaw ?? 0, cfg.roll ?? 0, 'YXZ');
  const off: [number, number, number] = cfg.offset ?? [0, 0, 0];
  const camber = cfg.camberY ?? 0.18;
  const tipDrop = cfg.tipDropY ?? -0.06;
  const aoB = cfg.aoBase ?? 0.74;
  const aoT = cfg.aoTip ?? 1.02;

  const baseIdx = cb.positions.length / 3;
  const v = new THREE.Vector3();

  // Row 0 (base, v=0): left, center ridge, right
  const rows: { z: number; hw: number; uvV: number; yDrop: number; ao: number }[] = [
    { z: cfg.zStart, hw: cfg.halfWBase, uvV: 0, yDrop: 0, ao: aoB },
    { z: cfg.zEnd, hw: cfg.halfWTip, uvV: 1, yDrop: tipDrop, ao: aoT },
  ];

  for (const row of rows) {
    const cols: { xFrac: number; uvU: number; yArch: number; colMul: number }[] = [
      { xFrac: -1, uvU: 0.0, yArch: -camber * 0.55, colMul: 0.96 },
      { xFrac: 0, uvU: 0.5, yArch: camber * 0.65, colMul: 1.03 },
      { xFrac: 1, uvU: 1.0, yArch: -camber * 0.55, colMul: 0.96 },
    ];
    for (const col of cols) {
      v.set(col.xFrac * row.hw, col.yArch + row.yDrop, row.z);
      applyCardTransform(v, euler, off);
      cb.positions.push(v.x, v.y, v.z);
      cb.uvs.push(col.uvU, row.uvV);
      const c = clamp(row.ao * col.colMul, 0.55, 1.08);
      cb.colors.push(c, c, c);
    }
  }

  // 4 triangles (2 per wing)
  cb.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 3);
  cb.indices.push(baseIdx + 1, baseIdx + 4, baseIdx + 3);
  cb.indices.push(baseIdx + 1, baseIdx + 2, baseIdx + 4);
  cb.indices.push(baseIdx + 2, baseIdx + 5, baseIdx + 4);
}

/**
 * Adds a sleek 1x1 flat alpha card (2 triangles total, 4 vertices).
 */
function pushQuadCard(cb: CardBuilder, cfg: CardTransform): void {
  const euler = new THREE.Euler(cfg.pitch ?? 0, cfg.yaw ?? 0, cfg.roll ?? 0, 'YXZ');
  const off: [number, number, number] = cfg.offset ?? [0, 0, 0];
  const tipDrop = cfg.tipDropY ?? 0;
  const aoB = cfg.aoBase ?? 0.76;
  const aoT = cfg.aoTip ?? 1.02;

  const baseIdx = cb.positions.length / 3;
  const v = new THREE.Vector3();

  const corners: [number, number, number, number, number, number][] = [
    [-cfg.halfWBase, 0, cfg.zStart, 0, 0, aoB],
    [cfg.halfWBase, 0, cfg.zStart, 1, 0, aoB],
    [-cfg.halfWTip, tipDrop, cfg.zEnd, 0, 1, aoT],
    [cfg.halfWTip, tipDrop, cfg.zEnd, 1, 1, aoT],
  ];

  for (const [x, y, z, u, uvV, ao] of corners) {
    v.set(x, y, z);
    applyCardTransform(v, euler, off);
    cb.positions.push(v.x, v.y, v.z);
    cb.uvs.push(u, uvV);
    cb.colors.push(ao, ao, ao);
  }

  cb.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 2);
  cb.indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
}

/**
 * Broad sweeping low-poly pine frond bouquet: EXACTLY 12 triangles (down from 40 tris — 70% savings!).
 * Combines 2 staggered convex V-camber arched fronds (8 tris) + 2 opposing tilted cross-cards (4 tris)
 * so every cluster reads as a full, feathery 3D pine bough from front, side, top, and underneath.
 */
export function buildBroadFrondBouquetGeometry(): THREE.BufferGeometry {
  const cb = createCardBuilder();

  // 1. Primary wide sweeping convex V-camber fan (4 tris) — deep 3D arch for plump bough cushions
  pushFoldedVCard(cb, {
    offset: [0, -0.04, 0],
    pitch: -0.04,
    zStart: -0.24,
    zEnd: 1.13,
    halfWBase: 0.83,
    halfWTip: 0.89,
    camberY: 0.34,
    tipDropY: -0.14,
    aoBase: 0.81,
    aoTip: 1.05,
  });

  // 2. Raised secondary overlapping convex V-camber fan (4 tris)
  pushFoldedVCard(cb, {
    offset: [0.02, 0.25, -0.06],
    pitch: 0.28,
    yaw: 0.08,
    zStart: -0.24,
    zEnd: 0.98,
    halfWBase: 0.72,
    halfWTip: 0.78,
    camberY: 0.30,
    tipDropY: -0.07,
    aoBase: 0.84,
    aoTip: 1.07,
  });

  // 3. Left diagonal vertical-volume cross-card (2 tris) — steeper roll fills side silhouette thickness
  pushQuadCard(cb, {
    offset: [-0.07, 0.14, 0.01],
    pitch: 0.16,
    yaw: -0.34,
    roll: -1.0,
    zStart: -0.22,
    zEnd: 0.96,
    halfWBase: 0.64,
    halfWTip: 0.69,
    aoBase: 0.8,
    aoTip: 1.02,
  });

  // 4. Right diagonal vertical-volume cross-card (2 tris)
  pushQuadCard(cb, {
    offset: [0.07, 0.13, 0.01],
    pitch: 0.12,
    yaw: 0.34,
    roll: 1.0,
    zStart: -0.22,
    zEnd: 0.96,
    halfWBase: 0.64,
    halfWTip: 0.69,
    aoBase: 0.8,
    aoTip: 1.02,
  });

  return finalizeCardBuilder(cb, new THREE.Vector3(0, -0.18, 0.36), 0.82, 0.42);
}

/**
 * Dense low-poly pine tuft spray: EXACTLY 8 triangles (down from 32 tris — 75% savings!).
 * Used for secondary lateral tips, upper sun crests, and dark inner trunk-veiling shadow depth.
 */
export function buildDenseTuftSprayGeometry(): THREE.BufferGeometry {
  const cb = createCardBuilder();

  // 1. Core arched V-camber frond (4 tris)
  pushFoldedVCard(cb, {
    offset: [0, 0.02, 0],
    pitch: 0.07,
    zStart: -0.24,
    zEnd: 1.04,
    halfWBase: 0.71,
    halfWTip: 0.76,
    camberY: 0.3,
    tipDropY: -0.09,
    aoBase: 0.82,
    aoTip: 1.04,
  });

  // 2. Opposing crossed diagonal wings (2 + 2 = 4 tris)
  pushQuadCard(cb, {
    offset: [0, 0.11, -0.03],
    pitch: 0.14,
    yaw: 0.28,
    roll: 1.06,
    zStart: -0.22,
    zEnd: 0.93,
    halfWBase: 0.6,
    halfWTip: 0.64,
    aoBase: 0.8,
    aoTip: 1.02,
  });

  pushQuadCard(cb, {
    offset: [0, 0.11, -0.03],
    pitch: 0.14,
    yaw: -0.28,
    roll: -1.06,
    zStart: -0.22,
    zEnd: 0.93,
    halfWBase: 0.6,
    halfWTip: 0.64,
    aoBase: 0.8,
    aoTip: 1.02,
  });

  return finalizeCardBuilder(cb, new THREE.Vector3(0, -0.12, 0.34), 0.84, 0.38);
}

/**
 * Pointed low-poly apical spire candle cluster: EXACTLY 6 triangles (down from 24 tris — 75% savings!).
 * 3 radially crossed tapered alpha cards rotated at 0 / 60 / 120 deg around +Z.
 */
export function buildApicalSpireClusterGeometry(): THREE.BufferGeometry {
  const cb = createCardBuilder();

  for (let i = 0; i < 3; i++) {
    pushQuadCard(cb, {
      roll: (i * Math.PI) / 3,
      zStart: -0.18,
      zEnd: 1.04,
      halfWBase: 0.56,
      halfWTip: 0.29,
      aoBase: 0.85,
      aoTip: 1.04,
    });
  }

  return finalizeCardBuilder(cb, new THREE.Vector3(0, 0, 0.28), 0.78, 0.24);
}

// ============================================================================
// PROCEDURAL PBR TEXTURES (BARK, FROND, BACKDROP)
// ============================================================================

export interface PineTextureSet {
  barkMap: THREE.CanvasTexture;
  barkNormal: THREE.CanvasTexture;
  barkRoughness: THREE.CanvasTexture;
  frondMap: THREE.CanvasTexture;
  frondNormal: THREE.CanvasTexture;
  frondRoughness: THREE.CanvasTexture;
  backdropMap: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Generates a linear tangent-space normal map CanvasTexture from a grayscale height buffer [0..1].
 */
function heightToNormalTexture(
  height: Float32Array,
  width: number,
  heightPx: number,
  strength: number,
  tileable: boolean,
  anisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;

  const sample = (x: number, y: number): number => {
    const sx = tileable ? ((x % width) + width) % width : clamp(x, 0, width - 1);
    const sy = tileable ? ((y % heightPx) + heightPx) % heightPx : clamp(y, 0, heightPx - 1);
    return height[sy * width + sx];
  };

  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = dy; // OpenGL-style tangent Y+ up
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tileable ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = tileable ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates mature plated pine bark PBR textures (512x512, seamless tiling).
 * Optimized to half VRAM vs 512x1024 while preserving identical vertical plate elongation.
 */
function createBarkTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  // Tall, elongated vertical pine bark ridge plates (cellsY >= 3 guarantees unique 3x3 Voronoi neighbors!)
  const cellsX = 16;
  const cellsY = 4;
  const rng = createRng(90421);

  const ptsX = new Float32Array(cellsX * cellsY);
  const ptsY = new Float32Array(cellsX * cellsY);
  const cellTint = new Float32Array(cellsX * cellsY);
  const cellLift = new Float32Array(cellsX * cellsY);

  for (let cy = 0; cy < cellsY; cy++) {
    for (let cx = 0; cx < cellsX; cx++) {
      const i = cy * cellsX + cx;
      ptsX[i] = cx + rng.range(0.18, 0.82);
      ptsY[i] = cy + rng.range(0.12, 0.88);
      cellTint[i] = rng.signed(); // -1 cooler weathered ash-umber, +1 warmer cinnamon-brown
      cellLift[i] = rng.range(-0.10, 0.12);
    }
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(w, h);
  const aData = aImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(w, h);
  const rData = rImg.data;

  const heightBuf = new Float32Array(w * h);

  for (let py = 0; py < h; py++) {
    const v = py / h;
    for (let px = 0; px < w; px++) {
      const u = px / w;

      // Strong vertical-biased domain warp for fibrous organic bark fissures
      const warpX = (tileableFbm2D(u, v, 6, 4, 3, 101) - 0.5) * 0.52;
      const warpY = (tileableFbm2D(u, v, 4, 2, 3, 211) - 0.5) * 0.22;

      const gx = (((u + warpX * 0.065) % 1) + 1) % 1 * cellsX;
      const gy = (((v + warpY * 0.055) % 1) + 1) % 1 * cellsY;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);

      let f1 = 1e9;
      let f2 = 1e9;
      let bestCell = 0;

      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const ncx = (((ix + ox) % cellsX) + cellsX) % cellsX;
          const ncy = (((iy + oy) % cellsY) + cellsY) % cellsY;
          const ci = ncy * cellsX + ncx;

          let dx = ptsX[ci] - gx;
          let dy = ptsY[ci] - gy;
          if (dx > cellsX * 0.5) dx -= cellsX;
          if (dx < -cellsX * 0.5) dx += cellsX;
          if (dy > cellsY * 0.5) dy -= cellsY;
          if (dy < -cellsY * 0.5) dy += cellsY;

          // Strong vertical elongation so fissures run skyward like mature conifer bark
          const d = Math.sqrt(dx * dx * 1.55 + dy * dy * 0.24);
          if (d < f1) {
            f2 = f1;
            f1 = d;
            bestCell = ci;
          } else if (d < f2) {
            f2 = d;
          }
        }
      }

      const edgeDist = f2 - f1;
      // Multi-scale vertical bark furrows + fine woody fiber grain (seamless 512x512 frequencies)
      const macroFurrow = tileableFbm2D(u, v, 14, 3, 3, 277);
      const fineFiber = tileableFbm2D(u, v, 48, 6, 3, 307);
      const subCrack = tileableFbm2D(u, v, 28, 4, 3, 419);
      const peelLayer = tileableFbm2D(u, v, 18, 12, 2, 523);
      const lichenNoise = tileableFbm2D(u, v, 14, 8, 3, 641);

      // Blend Voronoi plate fissures with continuous vertical bark furrows (breaks cartoon tile outlines!)
      const jitter = (subCrack - 0.5) * 0.095 + (fineFiber - 0.5) * 0.04;
      const voroPlate = smoothstep(0.015, 0.21, edgeDist + jitter);
      const furrowRidge = smoothstep(0.24, 0.72, macroFurrow);
      const plateMask = clamp(voroPlate * 0.68 + furrowRidge * 0.32, 0, 1);

      // Subtle inner horizontal scale flaking inside mature plates
      const scaleStep = smoothstep(0.28, 0.72, peelLayer);
      const fiberStreak = (fineFiber - 0.5) * 0.26;
      const ridgeCrest = smoothstep(0.55, 0.90, plateMask) * smoothstep(0.35, 0.85, fineFiber);

      const heightVal = clamp(
        plateMask * (0.58 + cellLift[bestCell] + fiberStreak + (scaleStep - 0.5) * 0.14) +
          ridgeCrest * 0.12,
        0,
        1,
      );
      heightBuf[py * w + px] = heightVal;

      // Deep rich mature forest-pine bark palette (natural warm umber, walnut & weathered grey-brown)
      // Crevice: rich dark warm umber-brown (never stark flat black outlines!)
      const crvR = 46;
      const crvG = 32;
      const crvB = 24;

      const tint = cellTint[bestCell];
      let pltR = 108 + tint * 15 + (fineFiber - 0.5) * 28 + (macroFurrow - 0.5) * 18 + (scaleStep - 0.5) * 10;
      let pltG = 77 + tint * 8 + (fineFiber - 0.5) * 20 + (macroFurrow - 0.5) * 13 + (scaleStep - 0.5) * 8;
      let pltB = 56 + tint * 1 + (fineFiber - 0.5) * 14 + (macroFurrow - 0.5) * 10 + (scaleStep - 0.5) * 6;

      // Subtle dusty weathered ash highlight along outer raised fibers
      pltR += ridgeCrest * 18;
      pltG += ridgeCrest * 15;
      pltB += ridgeCrest * 13;

      // Very subtle desaturated moss-grey weathered patina on occasional plate crests
      const lichenAmt = smoothstep(0.76, 0.90, lichenNoise) * smoothstep(0.45, 0.85, plateMask) * 0.20;
      pltR = pltR * (1 - lichenAmt) + 106 * lichenAmt;
      pltG = pltG * (1 - lichenAmt) + 112 * lichenAmt;
      pltB = pltB * (1 - lichenAmt) + 96 * lichenAmt;

      const mix = Math.pow(plateMask, 0.88);
      const r = clamp(crvR + (pltR - crvR) * mix, 0, 255);
      const g = clamp(crvG + (pltG - crvG) * mix, 0, 255);
      const b = clamp(crvB + (pltB - crvB) * mix, 0, 255);

      const idx = (py * w + px) * 4;
      aData[idx] = Math.round(r);
      aData[idx + 1] = Math.round(g);
      aData[idx + 2] = Math.round(b);
      aData[idx + 3] = 255;

      // Matte organic bark roughness: fissures ~0.97, plates ~0.82-0.89, worn crests ~0.73
      const rough = clamp(0.97 - plateMask * 0.12 - ridgeCrest * 0.08 + (fineFiber - 0.5) * 0.06, 0.70, 0.99);
      const rByte = Math.round(rough * 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.anisotropy = anisotropy;
  roughness.needsUpdate = true;

  const normal = heightToNormalTexture(heightBuf, w, h, 3.2, true, anisotropy);

  return { map, normal, roughness };
}

/**
 * Dilates RGB colors from opaque pixels into adjacent transparent pixels
 * so alpha-cutout mipmaps and bilinear filtering never show dark/grey seam fringes.
 */
function bleedAlphaEdges(img: ImageData, iterations = 10, fallbackRgb: [number, number, number] = [92, 126, 78]): void {
  const { width, height, data } = img;
  const total = width * height;
  let mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    mask[i] = data[i * 4 + 3] >= 32 ? 1 : 0;
  }

  for (let iter = 0; iter < iterations; iter++) {
    const nextMask = mask.slice();
    const copy = new Uint8ClampedArray(data);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (mask[i]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= height) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = x + ox;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            if (mask[ni]) {
              const p = ni * 4;
              sr += copy[p];
              sg += copy[p + 1];
              sb += copy[p + 2];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          const p = i * 4;
          data[p] = Math.round(sr / cnt);
          data[p + 1] = Math.round(sg / cnt);
          data[p + 2] = Math.round(sb / cnt);
          nextMask[i] = 1;
        }
      }
    }
    mask = nextMask;
  }

  for (let i = 0; i < total; i++) {
    if (!mask[i]) {
      const p = i * 4;
      data[p] = fallbackRgb[0];
      data[p + 1] = fallbackRgb[1];
      data[p + 2] = fallbackRgb[2];
    }
  }
}

/**
 * Draws one stylized curved tapered pine needle stroke into both color and height canvases.
 */
function drawStylizedNeedle(
  ctx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  angle: number,
  length: number,
  baseWidth: number,
  bend: number,
  baseColor: string,
  tipColor: string,
  heightVal: number,
): void {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const px = -dy;
  const py = dx;

  const xm = x0 + dx * (length * 0.52) + px * bend;
  const ym = y0 + dy * (length * 0.52) + py * bend;
  const x1 = x0 + dx * length + px * (bend * 1.45);
  const y1 = y0 + dy * length + py * (bend * 1.45);

  const hw = baseWidth * 0.5;
  const mw = baseWidth * 0.42;

  const trace = (c: CanvasRenderingContext2D) => {
    c.beginPath();
    c.moveTo(x0 - px * hw, y0 - py * hw);
    c.quadraticCurveTo(xm - px * mw, ym - py * mw, x1, y1);
    c.quadraticCurveTo(xm + px * mw, ym + py * mw, x0 + px * hw, y0 + py * hw);
    c.closePath();
  };

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, baseColor);
  grad.addColorStop(1, tipColor);
  ctx.fillStyle = grad;
  trace(ctx);
  ctx.fill();

  const hByte0 = Math.round(clamp(heightVal * 0.72, 0.05, 1) * 255);
  const hByte1 = Math.round(clamp(heightVal, 0.08, 1) * 255);
  const hGrad = hCtx.createLinearGradient(x0, y0, x1, y1);
  hGrad.addColorStop(0, `rgb(${hByte0},${hByte0},${hByte0})`);
  hGrad.addColorStop(1, `rgb(${hByte1},${hByte1},${hByte1})`);
  hCtx.fillStyle = hGrad;
  trace(hCtx);
  hCtx.fill();
}

/**
 * Generates an AAA stylized-realistic pine needle branchlet frond texture (512x512 RGBA).
 * Colors are intentionally value-normalized bright sage/pine so per-instance vertex/color
 * tinting yields rich deep forest shadows without crushing to flat black.
 */
function createPineFrondTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const rng = createRng(55109);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = 'rgb(0,0,0)';
  hCtx.fillRect(0, 0, size, size);

  interface ShootDef {
    x0: number;
    y0: number;
    angle: number; // canvas radians (-PI/2 is straight up)
    length: number;
    needleLen: number;
    density: number;
    curve: number;
  }

  // Lush symmetrical-yet-organic bouquet of 9 radiating pine branchlet shoots
  // Anchored near bottom-center (256, 480) fanning cleanly into a plump feathery spray!
  const cx = size * 0.5;
  const baseY = size * 0.91;
  const up = -Math.PI / 2;

  const shoots: ShootDef[] = [
    // Basal side wings (wide cushiony base so frond joins branch cleanly)
    { x0: cx - 10, y0: baseY - 26, angle: up - 1.18, length: 168, needleLen: 64, density: 26, curve: 0.14 },
    { x0: cx + 10, y0: baseY - 26, angle: up + 1.18, length: 172, needleLen: 64, density: 26, curve: -0.14 },
    // Lower-mid broad fanning boughs
    { x0: cx - 8, y0: baseY - 68, angle: up - 0.84, length: 215, needleLen: 68, density: 32, curve: 0.10 },
    { x0: cx + 8, y0: baseY - 68, angle: up + 0.84, length: 212, needleLen: 68, density: 32, curve: -0.10 },
    // Upper-mid fullness shoots
    { x0: cx - 5, y0: baseY - 140, angle: up - 0.52, length: 205, needleLen: 64, density: 30, curve: 0.08 },
    { x0: cx + 5, y0: baseY - 140, angle: up + 0.52, length: 208, needleLen: 64, density: 30, curve: -0.08 },
    // Sub-apical side shoots
    { x0: cx - 3, y0: baseY - 220, angle: up - 0.28, length: 158, needleLen: 56, density: 24, curve: 0.05 },
    { x0: cx + 3, y0: baseY - 220, angle: up + 0.28, length: 162, needleLen: 56, density: 24, curve: -0.05 },
    // Dominant central terminal pine shoot
    { x0: cx, y0: baseY, angle: up + 0.01, length: 390, needleLen: 72, density: 44, curve: -0.02 },
  ];

  // Sample a point and tangent along a shoot
  const sampleShoot = (s: ShootDef, t: number) => {
    const a = s.angle + s.curve * t;
    const x = s.x0 + Math.cos(s.angle) * (s.length * t) + Math.cos(s.angle + Math.PI / 2) * (s.curve * s.length * t * t * 0.45);
    const y = s.y0 + Math.sin(s.angle) * (s.length * t) + Math.sin(s.angle + Math.PI / 2) * (s.curve * s.length * t * t * 0.45);
    return { x, y, a };
  };

  // PASS 1: Plump deep-shadow under-bed needle bundles (creates cohesive volume, ZERO wispy holes!)
  for (const s of shoots) {
    for (let i = 0; i < s.density; i++) {
      const t = i / (s.density - 1);
      const { x, y, a } = sampleShoot(s, t);
      const taper = 0.58 + 0.48 * Math.sin(clamp(t, 0.05, 0.98) * Math.PI * 0.88);
      for (const side of [-1, 1]) {
        const splay = side * rng.range(0.42, 1.05) * (1 - t * 0.35);
        const len = s.needleLen * taper * rng.range(0.92, 1.18);
        const w = rng.range(12.2, 17.8); // plump stylized under-bundle for lush cohesive core volume
        const bend = side * rng.range(-7, 4);
        drawStylizedNeedle(
          ctx,
          hCtx,
          x,
          y,
          a + splay,
          len,
          w,
          bend,
          'rgb(96, 138, 84)',
          'rgb(132, 178, 108)',
          0.34 + t * 0.14,
        );
      }
    }
    // Rounded rosette cluster at shoot tip
    const tip = sampleShoot(s, 1.0);
    for (let k = -3; k <= 3; k++) {
      drawStylizedNeedle(
        ctx,
        hCtx,
        tip.x,
        tip.y,
        tip.a + k * 0.22 + rng.range(-0.06, 0.06),
        s.needleLen * rng.range(0.66, 0.90),
        rng.range(10.5, 14.8),
        k * -1.2,
        'rgb(104, 148, 88)',
        'rgb(142, 188, 114)',
        0.44,
      );
    }
  }

  // PASS 2: Subtle woody reddish-brown central pine twigs tucked inside the needle heart
  ctx.lineCap = 'round';
  for (const s of shoots) {
    const end = sampleShoot(s, 0.78);
    ctx.strokeStyle = 'rgb(112, 80, 56)';
    ctx.lineWidth = s.length > 300 ? 9.5 : 5.5;
    ctx.beginPath();
    ctx.moveTo(s.x0, s.y0);
    const mid = sampleShoot(s, 0.4);
    ctx.quadraticCurveTo(mid.x, mid.y, end.x, end.y);
    ctx.stroke();
  }

  // PASS 3: Rich mid-tone crisp stylized pine needle fascicles
  for (const s of shoots) {
    const count = Math.round(s.density * 1.45);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const { x, y, a } = sampleShoot(s, t);
      const taper = 0.54 + 0.50 * Math.sin(clamp(t, 0.04, 0.99) * Math.PI * 0.9);
      for (const side of [-1, 1]) {
        const splay = side * rng.range(0.28, 0.94) * (1 - t * 0.36);
        const len = s.needleLen * taper * rng.range(0.80, 1.15);
        const w = rng.range(7.0, 10.8);
        const bend = side * rng.range(-8.5, 3.0);
        const vShift = rng.int(-10, 12);
        drawStylizedNeedle(
          ctx,
          hCtx,
          x + rng.range(-3, 3),
          y + rng.range(-3, 3),
          a + splay,
          len,
          w,
          bend,
          `rgb(${126 + vShift}, ${168 + vShift}, ${104 + Math.round(vShift * 0.55)})`,
          `rgb(${168 + vShift}, ${212 + vShift}, ${132 + Math.round(vShift * 0.55)})`,
          0.58 + t * 0.18 + rng.range(-0.04, 0.04),
        );
      }
    }
  }

  // PASS 4: Sunlit upper highlight needle feathers & rosette tips (gives crisp AAA painterly pop!)
  for (const s of shoots) {
    const count = Math.round(s.density * 1.1);
    for (let i = 0; i < count; i++) {
      const t = clamp(i / (count - 1), 0.08, 1.0);
      const { x, y, a } = sampleShoot(s, t);
      const taper = 0.48 + 0.52 * Math.sin(t * Math.PI * 0.92);
      const side = i % 2 === 0 ? 1 : -1;
      const splay = side * rng.range(0.14, 0.68) * (1 - t * 0.42);
      const len = s.needleLen * taper * rng.range(0.66, 1.02);
      const w = rng.range(4.8, 7.4);
      const bend = side * rng.range(-6.5, 2.0);
      const bright = Math.round(t * 26 + rng.range(-8, 12));
      drawStylizedNeedle(
        ctx,
        hCtx,
        x + rng.range(-2, 2),
        y + rng.range(-2, 2),
        a + splay,
        len,
        w,
        bend,
        `rgb(${152 + bright}, ${196 + bright}, ${120 + Math.round(bright * 0.48)})`,
        `rgb(${clamp(196 + bright, 0, 242)}, ${clamp(232 + bright, 0, 252)}, ${clamp(154 + Math.round(bright * 0.48), 0, 206)})`,
        0.78 + t * 0.2,
      );
    }

    // Bright feathery apical rosette needles at tip of every shoot
    const tip = sampleShoot(s, 0.96);
    for (let k = -4; k <= 4; k++) {
      const len = s.needleLen * rng.range(0.58, 0.90) * (1 - Math.abs(k) * 0.06);
      drawStylizedNeedle(
        ctx,
        hCtx,
        tip.x,
        tip.y,
        tip.a + k * 0.19 + rng.range(-0.05, 0.05),
        len,
        rng.range(4.6, 7.0),
        k * -1.4,
        'rgb(160, 204, 126)',
        'rgb(212, 244, 164)',
        0.88 + rng.range(0, 0.12),
      );
    }
  }

  // Clean subtle crisp edge alpha & dilate RGB to kill mipmap haloing
  const img = ctx.getImageData(0, 0, size, size);
  bleedAlphaEdges(img, 14, [126, 166, 102]);
  ctx.putImageData(img, 0, 0);

  // Extract height & build normal + roughness maps
  const hImg = hCtx.getImageData(0, 0, size, size);
  const heightBuf = new Float32Array(size * size);
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let i = 0; i < size * size; i++) {
    const hv = hImg.data[i * 4] / 255;
    heightBuf[i] = hv;
    // Waxy pine needles: outer sunlit tips ~0.52 roughness, deep shaded inner bases ~0.82
    const rough = clamp(0.84 - hv * 0.30, 0.50, 0.88);
    const rb = Math.round(rough * 255);
    rImg.data[i * 4] = rb;
    rImg.data[i * 4 + 1] = rb;
    rImg.data[i * 4 + 2] = rb;
    rImg.data[i * 4 + 3] = 255;
  }
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.wrapS = THREE.ClampToEdgeWrapping;
  roughness.wrapT = THREE.ClampToEdgeWrapping;
  roughness.anisotropy = anisotropy;
  roughness.needsUpdate = true;

  const normal = heightToNormalTexture(heightBuf, size, size, 2.2, false, anisotropy);

  return { map, normal, roughness };
}

/**
 * Subtle neutral daylight studio look-dev cyclorama backdrop texture (no ground line, no environment).
 */
function createStudioBackdropTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#b5c3cf');
  grad.addColorStop(0.28, '#ced9e2');
  grad.addColorStop(0.56, '#dde4ea');
  grad.addColorStop(0.82, '#cad3db');
  grad.addColorStop(1.0, '#b0bcc6');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates all 100% procedural PBR textures for the optimized low-poly Pine Tree (2 shared texture sets).
 */
export function createPineTextureSet(maxAnisotropy: number): PineTextureSet {
  const aniso = Math.max(1, Math.min(maxAnisotropy, 4));
  const bark = createBarkTextures(aniso);
  const frond = createPineFrondTextures(aniso);
  const backdropMap = createStudioBackdropTexture();

  return {
    barkMap: bark.map,
    barkNormal: bark.normal,
    barkRoughness: bark.roughness,
    frondMap: frond.map,
    frondNormal: frond.normal,
    frondRoughness: frond.roughness,
    backdropMap,
    dispose: () => {
      bark.map.dispose();
      bark.normal.dispose();
      bark.roughness.dispose();
      frond.map.dispose();
      frond.normal.dispose();
      frond.roughness.dispose();
      backdropMap.dispose();
    },
  };
}

// ============================================================================
// SHARED PBR MATERIALS & FOLIAGE SHADER
// ============================================================================

export interface PineMaterialSet {
  bark: THREE.MeshStandardMaterial;
  frond: THREE.MeshStandardMaterial;
  setFoliageShaderParams: (sssStrength: number, hdrBoost: number) => void;
  dispose: () => void;
}

interface FoliageShaderUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSssColor: { value: THREE.Color };
  uSssStrength: { value: number };
  uHdrBoost: { value: number };
}

/**
 * Injects soft AAA foliage wrap-diffuse + subtle backlit pine-needle translucency
 * into MeshStandardMaterial while exposing live uniform updates without recompiling.
 */
function enhanceFoliageShader(
  material: THREE.MeshStandardMaterial,
  uniforms: FoliageShaderUniforms,
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSssColor = uniforms.uSssColor;
    shader.uniforms.uSssStrength = uniforms.uSssStrength;
    shader.uniforms.uHdrBoost = uniforms.uHdrBoost;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPineWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 pineWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          pineWp = instanceMatrix * pineWp;
        #endif
        pineWp = modelMatrix * pineWp;
        vPineWorldPos = pineWp.xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSssColor;
        uniform float uSssStrength;
        uniform float uHdrBoost;
        varying vec3 vPineWorldPos;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Soft sunlit subsurface translucency + green canopy bounce (prevents blackish shadow crush without white wash)
        if (uSssStrength > 0.001 || uHdrBoost > 0.001) {
          vec3 pineViewDir = normalize(cameraPosition - vPineWorldPos);
          vec3 pineViewSun = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          vec3 pineNorm = normalize(vNormal);
          float ndl = dot(pineNorm, pineViewSun);
          float backScatter = pow(clamp(dot(-uSunDir, pineViewDir), 0.0, 1.0), 2.8);
          float heightExposure = smoothstep(10.5, 34.0, vPineWorldPos.y);
          float radialExposure = smoothstep(0.6, 5.2, length(vPineWorldPos.xz));
          float exposureMask = 0.50 + 0.50 * max(heightExposure, radialExposure);
          float wrapLight = clamp((ndl + 0.52) / 1.52, 0.0, 1.0);
          float thinTrans = clamp(-ndl, 0.0, 1.0) * 0.24;
          reflectedLight.directDiffuse += diffuseColor.rgb * uSssColor * (backScatter * 0.44 + wrapLight * 0.20 + thinTrans) * exposureMask * uSssStrength;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.08, 0.22, 0.08) * exposureMask * min(uSssStrength, 0.85);
          // In HDR mode, lift sunlit needle crowns with warm sunlit pine radiance (avoids frosty white wash)
          float sunRim = pow(clamp(ndl, 0.0, 1.0), 2.4) * (0.35 + 0.65 * heightExposure);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.76, 1.08, 0.42) * sunRim * uHdrBoost;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'pine-foliage-sss-v4-dynamic';
}

/**
 * Creates 2 shared, mobile-optimized PBR materials for the low-poly Pine Tree.
 * Note: `color` is kept at 0xffffff whenever `map` is bound so albedo textures are not doubly darkened.
 */
export function createPineMaterials(textures: PineTextureSet): PineMaterialSet {
  // 1. Mature plated pine bark: tactile matte-organic PBR with crisp Sobel normal relief
  const bark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.barkMap,
    normalMap: textures.barkNormal,
    normalScale: new THREE.Vector2(1.18, 1.18),
    roughnessMap: textures.barkRoughness,
    roughness: 1.0, // Multiplied by roughnessMap (0.70..0.99)
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.30,
  });

  // 2. Alpha-cutout feathery pine needle frond clusters with natural matte-waxy conifer shading
  const frond = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.frondMap,
    normalMap: textures.frondNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.frondRoughness,
    roughness: 1.0, // Multiplied by roughnessMap (0.50..0.88) — rich natural pine needles, zero grey sheen
    metalness: 0.0,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    vertexColors: true,
    envMapIntensity: 0.22,
  });

  const foliageUniforms: FoliageShaderUniforms = {
    uSunDir: { value: new THREE.Vector3(30, 52, 26).normalize() },
    uSssColor: { value: new THREE.Color('#72b84c') },
    uSssStrength: { value: 0.32 },
    uHdrBoost: { value: 0.0 },
  };
  enhanceFoliageShader(frond, foliageUniforms);

  return {
    bark,
    frond,
    setFoliageShaderParams: (sssStrength: number, hdrBoost: number) => {
      foliageUniforms.uSssStrength.value = sssStrength;
      foliageUniforms.uHdrBoost.value = hdrBoost;
    },
    dispose: () => {
      bark.dispose();
      frond.dispose();
    },
  };
}

// ============================================================================
// COMPLETE PINE TREE ASSEMBLY
// ============================================================================

export interface BuiltPineTree {
  group: THREE.Group;
  backdropTexture: THREE.CanvasTexture;
  materials: PineMaterialSet;
  textures: PineTextureSet;
  meshes: {
    trunk: THREE.Mesh;
    branches: THREE.Mesh;
    foliage: THREE.InstancedMesh[];
  };
  geometryUuids: string[];
  metrics: TreeMetrics;
  actualBounds: {
    minY: number;
    maxY: number;
    height: number;
    widthX: number;
    widthZ: number;
    maxRadius: number;
  };
  triangleCount: number;
  drawCalls: number;
  dispose: () => void;
}

// Curated ultra-realistic stylized conifer palette (multiplied with bright-normalized needle texture!)
const COL_DEEP_SHADOW = new THREE.Color('#265b33'); // Rich deep forest pine shadow green (never crushed black)
const COL_MID_FOREST = new THREE.Color('#377a40'); // Healthy mature mountain pine green
const COL_SUNLIT_PINE = new THREE.Color('#4f964a'); // Natural sunlit pine green
const COL_FRESH_TIP = new THREE.Color('#65ac52'); // Fresh vibrant needle highlight
const COL_COOL_SPRUCE = new THREE.Color('#2a6946'); // Subtle blue-spruce cool shadow shift
const COL_WARM_OLIVE = new THREE.Color('#5a9142'); // Subtle warm olive-pine sun shift

function computeFoliageInstanceColor(p: FoliagePlacement, target: THREE.Color): THREE.Color {
  const s = clamp(p.sunBias, 0, 1);

  if (s < 0.34) {
    target.copy(COL_DEEP_SHADOW).lerp(COL_MID_FOREST, s / 0.34);
  } else if (s < 0.72) {
    target.copy(COL_MID_FOREST).lerp(COL_SUNLIT_PINE, (s - 0.34) / 0.38);
  } else {
    target.copy(COL_SUNLIT_PINE).lerp(COL_FRESH_TIP, (s - 0.72) / 0.28);
  }

  // Darken deep inner trunk-veiling sprays slightly for rich volumetric interior depth
  if (p.radialT < 0.16) {
    target.multiplyScalar(0.9);
  }

  // Subtle organic hue variation across adjacent clusters
  if (p.hueShift < 0) {
    target.lerp(COL_COOL_SPRUCE, Math.abs(p.hueShift) * 0.16);
  } else {
    target.lerp(COL_WARM_OLIVE, p.hueShift * 0.12);
  }

  // Gentle, seamless vertical luminance lift (no abrupt bright hat on treetop)
  const vLift = 0.94 + p.heightT * 0.10;
  target.multiplyScalar(vLift);
  return target;
}

export function geometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return geo.index.count / 3;
  return geo.attributes.position.count / 3;
}

/**
 * Builds the complete, game-ready, ultra-low-poly 35.2m Stylized 3D Pine Tree.
 * Exactly 5 draw calls sharing 2 PBR materials (bark + frond) for smooth low-end mobile rendering.
 */
export function createPineTree(
  maxAnisotropy: number,
  customSpec?: Partial<PineTreeSpec>,
): BuiltPineTree {
  const skeleton = generatePineSkeleton(customSpec);
  const metrics = computeSkeletonMetrics(skeleton);
  const textures: PineTextureSet = createPineTextureSet(maxAnisotropy);
  const materials: PineMaterialSet = createPineMaterials(textures);

  const geometries: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'PineTree05_LowPoly_35m';

  let triangleCount = 0;
  let drawCalls = 0;

  // 1. Main Sculpted Trunk with Natural Ground-Collar Flare — NO exposed roots (1 draw call)
  const trunkGeo = buildTrunkGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
  );
  geometries.push(trunkGeo);
  const trunkMesh = new THREE.Mesh(trunkGeo, materials.bark);
  trunkMesh.name = 'PineTrunk';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  group.add(trunkMesh);
  triangleCount += geometryTriangles(trunkGeo);
  drawCalls++;

  // 2. Irregular Primary, Secondary Branches & Pruned Lower Stubs (1 draw call)
  const branchGeo = buildMergedStrandsGeometry(skeleton.branches);
  geometries.push(branchGeo);
  const branchMesh = new THREE.Mesh(branchGeo, materials.bark);
  branchMesh.name = 'PineBranches';
  branchMesh.castShadow = true;
  branchMesh.receiveShadow = true;
  group.add(branchMesh);
  triangleCount += geometryTriangles(branchGeo);
  drawCalls++;

  // 3. Instanced Ultra-Low-Poly Volumetric Pine Foliage (3 draw calls total)
  const grouped: Record<FoliageLayerKind, FoliagePlacement[]> = {
    broad: [],
    spray: [],
    apical: [],
  };
  for (const f of skeleton.foliage) {
    grouped[f.kind].push(f);
  }

  const broadGeo = buildBroadFrondBouquetGeometry();
  const sprayGeo = buildDenseTuftSprayGeometry();
  const apicalGeo = buildApicalSpireClusterGeometry();
  geometries.push(broadGeo, sprayGeo, apicalGeo);

  const layerConfigs: {
    kind: FoliageLayerKind;
    name: string;
    geo: THREE.BufferGeometry;
    mat: THREE.MeshStandardMaterial;
  }[] = [
    { kind: 'broad', name: 'FoliageBroadFronds', geo: broadGeo, mat: materials.frond },
    { kind: 'spray', name: 'FoliageTuftSprays', geo: sprayGeo, mat: materials.frond },
    { kind: 'apical', name: 'FoliageApicalSpire', geo: apicalGeo, mat: materials.frond },
  ];

  const _mat = new THREE.Matrix4();
  const _rot = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _rollQ = new THREE.Quaternion();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _xAxis = new THREE.Vector3();
  const _yAxis = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _fallbackUp = new THREE.Vector3(1, 0, 0);
  const _col = new THREE.Color();

  const buildBasisQuat = (dir: THREE.Vector3, upHint: THREE.Vector3, roll: number, out: THREE.Quaternion) => {
    _fwd.copy(dir).normalize();
    const refUp = Math.abs(_fwd.dot(upHint)) > 0.96 ? _fallbackUp : upHint;
    _xAxis.crossVectors(refUp, _fwd).normalize();
    _yAxis.crossVectors(_fwd, _xAxis).normalize();
    _rot.makeBasis(_xAxis, _yAxis, _fwd);
    out.setFromRotationMatrix(_rot);
    if (roll !== 0) {
      _rollQ.setFromAxisAngle(_zAxis, roll);
      out.multiply(_rollQ);
    }
  };

  const foliageMeshes: THREE.InstancedMesh[] = [];
  for (const cfg of layerConfigs) {
    const items = grouped[cfg.kind];
    if (items.length === 0) continue;

    const inst = new THREE.InstancedMesh(cfg.geo, cfg.mat, items.length);
    inst.name = cfg.name;
    inst.castShadow = true;
    inst.receiveShadow = true;

    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      buildBasisQuat(p.direction, p.up, p.roll, _quat);
      _mat.compose(p.position, _quat, p.scale);
      inst.setMatrixAt(i, _mat);
      inst.setColorAt(i, computeFoliageInstanceColor(p, _col));
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();

    group.add(inst);
    foliageMeshes.push(inst);
    triangleCount += geometryTriangles(cfg.geo) * items.length;
    drawCalls++;
  }

  // Measure actual world Box3 bounds across all regular and instanced meshes
  group.updateMatrixWorld(true);
  const fullBox = new THREE.Box3();
  const childBox = new THREE.Box3();
  for (const child of group.children) {
    if (child instanceof THREE.InstancedMesh) {
      child.computeBoundingBox();
      if (child.boundingBox) {
        childBox.copy(child.boundingBox).applyMatrix4(child.matrixWorld);
        fullBox.union(childBox);
      }
    } else if (child instanceof THREE.Mesh) {
      child.geometry.computeBoundingBox();
      if (child.geometry.boundingBox) {
        childBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
        fullBox.union(childBox);
      }
    }
  }

  // Seat natural flat trunk base cleanly at y = 0.00m
  if (Number.isFinite(fullBox.min.y)) {
    const shiftY = -fullBox.min.y;
    group.position.y += shiftY;
    fullBox.min.y += shiftY;
    fullBox.max.y += shiftY;
  }

  const widthX = fullBox.max.x - fullBox.min.x;
  const widthZ = fullBox.max.z - fullBox.min.z;
  const maxRadius = Math.max(
    Math.abs(fullBox.min.x),
    Math.abs(fullBox.max.x),
    Math.abs(fullBox.min.z),
    Math.abs(fullBox.max.z),
  );

  return {
    group,
    backdropTexture: textures.backdropMap,
    materials,
    textures,
    meshes: {
      trunk: trunkMesh,
      branches: branchMesh,
      foliage: foliageMeshes,
    },
    geometryUuids: geometries.map((g) => g.uuid),
    metrics,
    actualBounds: {
      minY: Number(fullBox.min.y.toFixed(2)),
      maxY: Number(fullBox.max.y.toFixed(2)),
      height: Number((fullBox.max.y - fullBox.min.y).toFixed(2)),
      widthX: Number(widthX.toFixed(2)),
      widthZ: Number(widthZ.toFixed(2)),
      maxRadius: Number(maxRadius.toFixed(2)),
    },
    triangleCount: Math.round(triangleCount),
    drawCalls,
    dispose: () => {
      for (const g of geometries) g.dispose();
      materials.dispose();
      textures.dispose();
    },
  };
}
export const createPineTree05 = createPineTree;
