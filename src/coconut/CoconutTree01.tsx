/**
 * Self-contained procedural low-poly 3D Coconut Tree implementation (CoconutTree01).
 * Variant 01: Straight, tall trunk with a balanced crown.
 * Contains all types, PRNG/noise helpers, trunk/frond/leaflet/coconut skeleton,
 * procedural geometries, PBR textures, materials/shader, and tree assembly.
 */
import * as THREE from 'three';

// ============================================================================
// TYPES & SPECIFICATION
// ============================================================================

export interface CoconutTreeSpec {
  seed: number;
  /** Target total height from trunk base (y = 0) to highest frond arch (m). */
  totalHeight: number;
  /** Y height of trunk base seated flush at origin (m). */
  baseY: number;
  /** Vertical height of the trunk up to the crownshaft apex (m). */
  trunkHeight: number;
  /** Trunk radius just above the ground-collar flare (m). */
  trunkBaseRadius: number;
  /** Trunk radius at the upper neck beneath the crownshaft (m). */
  trunkTopRadius: number;
  /** Target maximum crown radius from trunk center to outer frond tips (m). */
  maxCrownRadius: number;
  /** Total number of arched palm fronds in the crown. */
  frondCount: number;
  /** Number of coconuts clustered beneath the crownshaft. */
  coconutCount: number;
  /** Lateral lean offset at the top of the trunk in X/Z (m). */
  leanX: number;
  leanZ: number;
  /** Mid-trunk bow curve offset (0 = gentle straight, >0 = curved sweep). */
  curveBow: number;
}

export const DEFAULT_COCONUT_SPEC: CoconutTreeSpec = {
  seed: 30410101,
  totalHeight: 18.6,
  baseY: 0.0,
  trunkHeight: 16.2,
  trunkBaseRadius: 0.33,
  trunkTopRadius: 0.165,
  maxCrownRadius: 4.35,
  frondCount: 18,
  coconutCount: 7,
  leanX: 0.28,
  leanZ: 0.14,
  curveBow: 0.24,
};

export interface TrunkBaseSwell {
  angle: number;
  strength: number;
  width: number;
  reachY: number;
}

export interface CoconutTrunkData {
  points: THREE.Vector3[];
  curve: THREE.CatmullRomCurve3;
  sampleCenterAtT: (t: number) => THREE.Vector3;
  sampleTangentAtT: (t: number) => THREE.Vector3;
  sampleRadiusAtT: (t: number) => number;
  sampleSculptedRadius: (t: number, theta: number) => number;
  baseSwells: TrunkBaseSwell[];
  crownAnchor: THREE.Vector3;
  crownTangent: THREE.Vector3;
  minY: number;
  maxY: number;
}

export type FrondTierKind = 'lower' | 'mid' | 'upper' | 'spear';

export interface CoconutFrondSpec {
  id: string;
  tier: FrondTierKind;
  azimuth: number;
  length: number;
  points: THREE.Vector3[];
  radiusStart: number;
  radiusEnd: number;
  tubularSegments: number;
  radialSegments: number;
  leafletPairs: number;
  leafletBaseLength: number;
  leafletWidth: number;
  leafletDroop: number;
  bareStartT: number;
  roll: number;
  sunBias: number;
  hueShift: number;
}

export interface CoconutLeafletPlacement {
  frondId: string;
  tier: FrondTierKind;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  up: THREE.Vector3;
  scale: THREE.Vector3;
  roll: number;
  tAlongFrond: number;
  sunBias: number;
  hueShift: number;
  stemAnchorDistance: number;
}

export interface CoconutFruitPlacement {
  position: THREE.Vector3;
  direction: THREE.Vector3;
  up: THREE.Vector3;
  scale: THREE.Vector3;
  roll: number;
  ripeness: number;
  trunkAnchorDistance: number;
}

export interface CoconutTreeSkeleton {
  spec: CoconutTreeSpec;
  trunk: CoconutTrunkData;
  fronds: CoconutFrondSpec[];
  leaflets: CoconutLeafletPlacement[];
  coconuts: CoconutFruitPlacement[];
}

export interface CoconutTreeMetrics {
  minY: number;
  maxY: number;
  totalHeight: number;
  trunkHeight: number;
  trunkBaseDiameter: number;
  trunkCollarDiameter: number;
  trunkMidDiameter: number;
  trunkTopDiameter: number;
  maxCrownRadius: number;
  crownWidth: number;
  frondCount: number;
  leafletCount: number;
  coconutCount: number;
  maxDisconnectedLeafletGap: number;
  maxDisconnectedCoconutGap: number;
}

// ============================================================================
// DETERMINISTIC PRNG & PROCEDURAL NOISE
// ============================================================================

export interface Rng {
  next: () => number;
  range: (min: number, max: number) => number;
  int: (min: number, max: number) => number;
  signed: () => number;
  chance: (p: number) => boolean;
}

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

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

function wrapAngleDiff(a: number, b: number): number {
  let d = (((a - b + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ============================================================================
// COCONUT PALM SKELETON (TRUNK, CROWN FRONDS, LEAFLETS, COCONUTS)
// ============================================================================

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function generateCoconutSkeleton(customSpec?: Partial<CoconutTreeSpec>): CoconutTreeSkeleton {
  const spec: CoconutTreeSpec = { ...DEFAULT_COCONUT_SPEC, ...customSpec };
  const rng = createRng(spec.seed);

  // =========================================================================
  // 1. STRAIGHT, TALL ORGANIC TRUNK WITH RINGED PALM SILHOUETTE
  // =========================================================================
  const swayPhaseX = rng.range(0, Math.PI * 2);
  const swayPhaseZ = rng.range(0, Math.PI * 2);
  const leanDirLen = Math.hypot(spec.leanX, spec.leanZ) || 1;
  const leanUx = spec.leanX / leanDirLen;
  const leanUz = spec.leanZ / leanDirLen;

  const trunkPts: THREE.Vector3[] = [];
  const ctrlCount = 9;
  for (let i = 0; i < ctrlCount; i++) {
    const t = i / (ctrlCount - 1);
    const y = spec.baseY + t * spec.trunkHeight;
    const anchor = smoothstep(0.0, 0.16, t);
    const bowProfile = Math.sin(t * Math.PI);
    const swayX = Math.sin(t * Math.PI * 1.4 + swayPhaseX) * 0.085 * anchor;
    const swayZ = Math.cos(t * Math.PI * 1.3 + swayPhaseZ) * 0.075 * anchor;
    const x = anchor * (spec.leanX * Math.pow(t, 1.15) + leanUx * spec.curveBow * bowProfile) + swayX;
    const z = anchor * (spec.leanZ * Math.pow(t, 1.15) + leanUz * spec.curveBow * bowProfile) + swayZ;
    trunkPts.push(new THREE.Vector3(x, y, z));
  }

  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts, false, 'centripetal', 0.5);

  const baseSwells: TrunkBaseSwell[] = [];
  const swellCount = 5;
  const swellStart = rng.range(0, Math.PI * 2);
  for (let i = 0; i < swellCount; i++) {
    baseSwells.push({
      angle: swellStart + (i / swellCount) * Math.PI * 2 + rng.range(-0.22, 0.22),
      strength: rng.range(0.032, 0.058),
      width: rng.range(0.50, 0.72),
      reachY: rng.range(1.2, 1.85),
    });
  }

  const ringCountAlongTrunk = Math.round(spec.trunkHeight / 0.44);

  const sampleCenterAtT = (t: number): THREE.Vector3 => trunkCurve.getPoint(clamp(t, 0, 1));
  const sampleTangentAtT = (t: number): THREE.Vector3 => trunkCurve.getTangent(clamp(t, 0, 1)).normalize();

  const sampleRadiusAtT = (t: number): number => {
    const u = clamp(t, 0, 1);
    const flareT = 1 - smoothstep(0.0, 0.11, u);
    const bellFlare = 0.125 * Math.pow(flareT, 1.95);
    const coreR = lerp(spec.trunkBaseRadius, spec.trunkTopRadius, Math.pow(u, 0.72));
    // Subtle crownshaft swell just beneath the frond crown (top ~4%)
    const crownSwell = 0.038 * Math.exp(-Math.pow((u - 0.96) / 0.035, 2));
    return coreR + bellFlare + crownSwell;
  };

  const sampleSculptedRadius = (t: number, theta: number): number => {
    const u = clamp(t, 0, 1);
    let r = sampleRadiusAtT(u);
    const approxY = spec.baseY + u * spec.trunkHeight;

    if (approxY < spec.baseY + 2.0) {
      for (const sw of baseSwells) {
        const vFade = 1 - smoothstep(spec.baseY, spec.baseY + sw.reachY, approxY);
        if (vFade <= 0) continue;
        const dAng = wrapAngleDiff(theta, sw.angle);
        const lobe = Math.exp(-(dAng * dAng) / (2 * sw.width * sw.width));
        r += sw.strength * lobe * Math.pow(vFade, 1.75);
      }
    }

    // Subtle annular leaf-scar rings characteristic of coconut palms
    const ringPhase = (u * ringCountAlongTrunk) % 1;
    const scarRidge = (ringPhase < 0.72 ? ringPhase / 0.72 : (1 - ringPhase) / 0.28) - 0.45;
    const scarFade = smoothstep(0.06, 0.16, u) * (1 - 0.45 * smoothstep(0.92, 1.0, u));
    r += scarRidge * 0.009 * scarFade;

    const oval = Math.sin(theta * 2 + u * 5.2) * 0.006 * (1 - u * 0.5);
    return Math.max(0.08, r + oval);
  };

  const crownAnchor = sampleCenterAtT(0.975);
  const crownTangent = sampleTangentAtT(0.975);

  const trunk: CoconutTrunkData = {
    points: trunkPts,
    curve: trunkCurve,
    sampleCenterAtT,
    sampleTangentAtT,
    sampleRadiusAtT,
    sampleSculptedRadius,
    baseSwells,
    crownAnchor,
    crownTangent,
    minY: spec.baseY,
    maxY: spec.trunkHeight,
  };

  // =========================================================================
  // 2. BALANCED RADIATING PALM FRONDS (CENTRAL RACHIS + ARCHED LEAFLETS)
  // =========================================================================
  const fronds: CoconutFrondSpec[] = [];
  const leaflets: CoconutLeafletPlacement[] = [];
  const worldUp = new THREE.Vector3(0, 1, 0);
  const sunDir = new THREE.Vector3(24, 46, 20).normalize();
  const baseAz = rng.range(0, Math.PI * 2);

  interface TierConfig {
    tier: FrondTierKind;
    count: number;
    anchorT: number;
    pitchStartMin: number;
    pitchStartMax: number;
    archHeightMin: number;
    archHeightMax: number;
    tipDropMin: number;
    tipDropMax: number;
    lenMin: number;
    lenMax: number;
    droopMin: number;
    droopMax: number;
    sunBiasBase: number;
  }

  const tiers: TierConfig[] = [
    {
      tier: 'lower',
      count: 6,
      anchorT: 0.962,
      pitchStartMin: 0.14,
      pitchStartMax: 0.34,
      archHeightMin: 0.42,
      archHeightMax: 0.68,
      tipDropMin: 1.45,
      tipDropMax: 2.05,
      lenMin: 4.05,
      lenMax: 4.55,
      droopMin: 0.92,
      droopMax: 1.15,
      sunBiasBase: 0.34,
    },
    {
      tier: 'mid',
      count: 7,
      anchorT: 0.978,
      pitchStartMin: 0.48,
      pitchStartMax: 0.72,
      archHeightMin: 0.65,
      archHeightMax: 0.98,
      tipDropMin: 0.92,
      tipDropMax: 1.42,
      lenMin: 3.95,
      lenMax: 4.50,
      droopMin: 0.78,
      droopMax: 1.00,
      sunBiasBase: 0.62,
    },
    {
      tier: 'upper',
      count: 4,
      anchorT: 0.990,
      pitchStartMin: 0.88,
      pitchStartMax: 1.16,
      archHeightMin: 0.55,
      archHeightMax: 0.85,
      tipDropMin: 0.34,
      tipDropMax: 0.65,
      lenMin: 3.15,
      lenMax: 3.70,
      droopMin: 0.58,
      droopMax: 0.78,
      sunBiasBase: 0.84,
    },
    {
      tier: 'spear',
      count: 1,
      anchorT: 0.996,
      pitchStartMin: 1.28,
      pitchStartMax: 1.42,
      archHeightMin: 0.28,
      archHeightMax: 0.42,
      tipDropMin: 0.08,
      tipDropMax: 0.18,
      lenMin: 2.35,
      lenMax: 2.75,
      droopMin: 0.38,
      droopMax: 0.52,
      sunBiasBase: 0.96,
    },
  ];

  let frondSeq = 0;
  let globalAz = baseAz;

  for (const tc of tiers) {
    const tierOffset = rng.range(0, Math.PI * 2 / Math.max(1, tc.count));
    for (let k = 0; k < tc.count; k++) {
      const az =
        tc.tier === 'spear'
          ? globalAz + rng.range(-0.5, 0.5)
          : baseAz + tierOffset + (k / tc.count) * Math.PI * 2 + rng.range(-0.18, 0.18);
      globalAz += GOLDEN_ANGLE;

      const dx = Math.cos(az);
      const dz = Math.sin(az);
      const px = -dz;
      const pz = dx;

      const len = rng.range(tc.lenMin, tc.lenMax);
      const pitch0 = rng.range(tc.pitchStartMin, tc.pitchStartMax);
      const archH = rng.range(tc.archHeightMin, tc.archHeightMax);
      const tipDrop = rng.range(tc.tipDropMin, tc.tipDropMax);
      const sideCurve = rng.range(-0.24, 0.24) * (len / 4.2);
      const roll = rng.range(-0.14, 0.14);

      const anchor = sampleCenterAtT(tc.anchorT);
      const dirVec = new THREE.Vector3(dx, 0, dz);

      // 5-point parabolic arching palm frond rachis
      const horizSpan = len * Math.cos(pitch0 * 0.42);
      const p0 = anchor.clone();
      const p1 = anchor
        .clone()
        .addScaledVector(dirVec, horizSpan * 0.22)
        .add(new THREE.Vector3(px * sideCurve * 0.18, Math.sin(pitch0) * len * 0.25 + archH * 0.42, pz * sideCurve * 0.18));
      const p2 = anchor
        .clone()
        .addScaledVector(dirVec, horizSpan * 0.52)
        .add(new THREE.Vector3(px * sideCurve * 0.52, Math.sin(pitch0) * len * 0.45 + archH, pz * sideCurve * 0.52));
      const p3 = anchor
        .clone()
        .addScaledVector(dirVec, horizSpan * 0.80)
        .add(new THREE.Vector3(px * sideCurve * 0.85, Math.sin(pitch0) * len * 0.48 + archH * 0.65 - tipDrop * 0.48, pz * sideCurve * 0.85));
      const p4 = anchor
        .clone()
        .addScaledVector(dirVec, horizSpan * 1.02)
        .add(new THREE.Vector3(px * sideCurve, Math.sin(pitch0) * len * 0.36 + archH * 0.20 - tipDrop, pz * sideCurve));

      const frondId = `coconut-frond-${frondSeq++}`;
      const sunDot = clamp(dirVec.dot(sunDir) * 0.5 + 0.5, 0, 1);
      const frondSunBias = clamp(tc.sunBiasBase * 0.78 + sunDot * 0.22 + rng.range(-0.06, 0.06), 0, 1);
      const hueShift = rng.signed();

      const frondSpec: CoconutFrondSpec = {
        id: frondId,
        tier: tc.tier,
        azimuth: az,
        length: len,
        points: [p0, p1, p2, p3, p4],
        radiusStart: tc.tier === 'spear' ? 0.036 : 0.048,
        radiusEnd: 0.007,
        tubularSegments: 7,
        radialSegments: 4,
        leafletPairs: tc.tier === 'spear' ? 14 : 18,
        leafletBaseLength: tc.tier === 'spear' ? 0.58 : rng.range(0.76, 0.88),
        leafletWidth: tc.tier === 'spear' ? 0.062 : rng.range(0.074, 0.088),
        leafletDroop: rng.range(tc.droopMin, tc.droopMax),
        bareStartT: tc.tier === 'spear' ? 0.20 : 0.16,
        roll,
        sunBias: frondSunBias,
        hueShift,
      };
      fronds.push(frondSpec);

      // Place paired elongated leaflets along the curved central rachis
      const frondCurve = new THREE.CatmullRomCurve3(frondSpec.points, false, 'centripetal', 0.5);
      const stemTan = new THREE.Vector3();
      const stemRight = new THREE.Vector3();
      const stemUp = new THREE.Vector3();
      const leafDir = new THREE.Vector3();
      const leafPos = new THREE.Vector3();
      const leafUp = new THREE.Vector3();

      for (let i = 0; i < frondSpec.leafletPairs; i++) {
        const uPair = i / Math.max(1, frondSpec.leafletPairs - 1);
        const t = lerp(frondSpec.bareStartT, 0.96, uPair);
        const pt = frondCurve.getPoint(t);
        frondCurve.getTangent(t, stemTan).normalize();

        stemRight.crossVectors(stemTan, worldUp);
        if (stemRight.lengthSq() < 1e-5) stemRight.set(1, 0, 0);
        stemRight.normalize();
        stemUp.crossVectors(stemRight, stemTan).normalize();

        // Apply slight frond roll around stem tangent
        if (Math.abs(frondSpec.roll) > 1e-4) {
          stemRight.applyAxisAngle(stemTan, frondSpec.roll);
          stemUp.crossVectors(stemRight, stemTan).normalize();
        }

        const stemRad = lerp(frondSpec.radiusStart, frondSpec.radiusEnd, Math.pow(t, 0.85));
        // Classic lanceolate palm-frond leaflet envelope: shorter at base & tip, longest across middle
        const env = Math.pow(Math.sin(clamp((t - 0.10) / 0.92, 0.06, 0.98) * Math.PI), 0.62);
        const leafLen = frondSpec.leafletBaseLength * (0.34 + 0.72 * env);
        const leafW = frondSpec.leafletWidth * (0.72 + 0.34 * env);

        for (const side of [-1, 1] as const) {
          const stagger = side === 1 ? 0.012 : 0.0;
          const tStag = clamp(t + stagger, frondSpec.bareStartT, 0.975);
          const pStag = frondCurve.getPoint(tStag);

          const forwardSweep = lerp(0.52, 0.88, uPair) + rng.range(-0.05, 0.05);
          const vLift = lerp(0.28, 0.06, uPair) + rng.range(-0.04, 0.04);
          const sideSpread = (1.0 - forwardSweep * 0.42) * side;

          leafDir
            .set(0, 0, 0)
            .addScaledVector(stemRight, sideSpread)
            .addScaledVector(stemTan, forwardSweep)
            .addScaledVector(stemUp, vLift)
            .normalize();

          leafPos
            .copy(pStag)
            .addScaledVector(stemRight, side * stemRad * 0.62)
            .addScaledVector(stemUp, stemRad * 0.20);

          leafUp.copy(stemUp).lerp(worldUp, 0.48).normalize();

          const droopScale = frondSpec.leafletDroop * lerp(0.75, 1.15, uPair) * rng.range(0.90, 1.10);
          leaflets.push({
            frondId,
            tier: tc.tier,
            position: leafPos.clone(),
            direction: leafDir.clone(),
            up: leafUp.clone(),
            scale: new THREE.Vector3(leafW, leafLen * droopScale, leafLen * rng.range(0.94, 1.06)),
            roll: side * rng.range(-0.16, 0.10),
            tAlongFrond: tStag,
            sunBias: clamp(frondSunBias + uPair * 0.10 + rng.range(-0.06, 0.06), 0, 1),
            hueShift: clamp(hueShift + rng.range(-0.18, 0.18), -1, 1),
            stemAnchorDistance: leafPos.distanceTo(pStag),
          });
        }
      }

      // Terminal apical leaflet closing the tip of each frond cleanly
      const tipPt = frondCurve.getPoint(0.99);
      frondCurve.getTangent(0.99, stemTan).normalize();
      stemUp.crossVectors(
        stemRight.crossVectors(stemTan, worldUp).normalize(),
        stemTan,
      ).normalize();
      leaflets.push({
        frondId,
        tier: tc.tier,
        position: tipPt.clone(),
        direction: stemTan.clone(),
        up: stemUp.clone().lerp(worldUp, 0.45).normalize(),
        scale: new THREE.Vector3(frondSpec.leafletWidth * 0.65, frondSpec.leafletBaseLength * 0.36, frondSpec.leafletBaseLength * 0.44),
        roll: 0,
        tAlongFrond: 0.99,
        sunBias: clamp(frondSunBias + 0.12, 0, 1),
        hueShift,
        stemAnchorDistance: 0,
      });
    }
  }

  // =========================================================================
  // 3. COCONUT FRUITS CLUSTERED BENEATH THE CROWNSHAFT
  // =========================================================================
  const coconuts: CoconutFruitPlacement[] = [];
  const fruitAnchorCenter = sampleCenterAtT(0.946);
  const fruitTrunkR = sampleRadiusAtT(0.946);
  const fruitStartAz = rng.range(0, Math.PI * 2);

  for (let c = 0; c < spec.coconutCount; c++) {
    // Group into 2-3 natural tight bunches around the crownshaft neck
    const bunchIdx = c % 3;
    const az =
      fruitStartAz +
      bunchIdx * ((Math.PI * 2) / 3) +
      rng.range(-0.42, 0.42);
    const yOff = (bunchIdx === 1 ? -0.10 : 0.0) + rng.range(-0.14, 0.06);
    const radialInset = fruitTrunkR * 0.80 + rng.range(0.01, 0.05);

    const pos = new THREE.Vector3(
      fruitAnchorCenter.x + Math.cos(az) * radialInset,
      fruitAnchorCenter.y + yOff,
      fruitAnchorCenter.z + Math.sin(az) * radialInset,
    );

    // Hang downward under gravity with slight outward splay
    const outTilt = rng.range(0.18, 0.32);
    const dir = new THREE.Vector3(Math.cos(az) * outTilt, -1.0, Math.sin(az) * outTilt).normalize();
    const upHint = new THREE.Vector3(Math.cos(az), 0, Math.sin(az)).normalize();
    const size = rng.range(0.92, 1.14);

    coconuts.push({
      position: pos,
      direction: dir,
      up: upHint,
      scale: new THREE.Vector3(0.145 * size, 0.145 * size, 0.195 * size),
      roll: rng.range(0, Math.PI * 2),
      ripeness: rng.range(0.0, 1.0),
      trunkAnchorDistance: Math.max(0, Math.hypot(pos.x - fruitAnchorCenter.x, pos.z - fruitAnchorCenter.z) - fruitTrunkR),
    });
  }

  return {
    spec,
    trunk,
    fronds,
    leaflets,
    coconuts,
  };
}

export function computeCoconutMetrics(skeleton: CoconutTreeSkeleton): CoconutTreeMetrics {
  const { spec, trunk, fronds, leaflets, coconuts } = skeleton;
  let minY = trunk.minY;
  let maxY = trunk.maxY;
  let maxCrownRadius = 0;

  for (const f of fronds) {
    for (const p of f.points) {
      if (p.y > maxY) maxY = p.y;
      const r = Math.hypot(p.x - trunk.crownAnchor.x, p.z - trunk.crownAnchor.z);
      if (r > maxCrownRadius) maxCrownRadius = r;
    }
  }

  let maxLeafletGap = 0;
  for (const lf of leaflets) {
    if (lf.stemAnchorDistance > maxLeafletGap) maxLeafletGap = lf.stemAnchorDistance;
    const tipX = lf.position.x + lf.direction.x * lf.scale.z;
    const tipY = lf.position.y + lf.direction.y * lf.scale.z;
    const tipZ = lf.position.z + lf.direction.z * lf.scale.z;
    if (tipY > maxY) maxY = tipY;
    const r = Math.hypot(tipX - trunk.crownAnchor.x, tipZ - trunk.crownAnchor.z);
    if (r > maxCrownRadius) maxCrownRadius = r;
  }

  let maxCoconutGap = 0;
  for (const c of coconuts) {
    if (c.trunkAnchorDistance > maxCoconutGap) maxCoconutGap = c.trunkAnchorDistance;
  }

  return {
    minY: Number(minY.toFixed(3)),
    maxY: Number(maxY.toFixed(3)),
    totalHeight: Number((maxY - minY).toFixed(3)),
    trunkHeight: Number(spec.trunkHeight.toFixed(3)),
    trunkBaseDiameter: Number((trunk.sampleRadiusAtT(0.08) * 2).toFixed(3)),
    trunkCollarDiameter: Number((trunk.sampleRadiusAtT(0.0) * 2).toFixed(3)),
    trunkMidDiameter: Number((trunk.sampleRadiusAtT(0.5) * 2).toFixed(3)),
    trunkTopDiameter: Number((trunk.sampleRadiusAtT(0.95) * 2).toFixed(3)),
    maxCrownRadius: Number(maxCrownRadius.toFixed(3)),
    crownWidth: Number((maxCrownRadius * 2).toFixed(3)),
    frondCount: fronds.length,
    leafletCount: leaflets.length,
    coconutCount: coconuts.length,
    maxDisconnectedLeafletGap: Number(maxLeafletGap.toFixed(4)),
    maxDisconnectedCoconutGap: Number(maxCoconutGap.toFixed(4)),
  };
}

// ============================================================================
// PROCEDURAL GEOMETRIES (TRUNK, FROND STEMS, ARCHED LEAFLETS, COCONUTS)
// ============================================================================

/**
 * Builds the curved, tapered, subtly ringed palm trunk geometry with parallel-transport rings
 * and a flat closed base cap seated cleanly at y = baseY.
 */
export function buildCoconutTrunkGeometry(
  trunk: CoconutTrunkData,
  baseY: number,
): THREE.BufferGeometry {
  const verticalRings = 24;
  const radialSegs = 10;
  const ringStride = radialSegs + 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const worldUp = new THREE.Vector3(0, 1, 0);
  const sideA = new THREE.Vector3(1, 0, 0);
  const sideB = new THREE.Vector3(0, 0, 1);
  const prevSideA = new THREE.Vector3(1, 0, 0);
  const tan = new THREE.Vector3();
  const vPerMeter = 0.42;

  for (let r = 0; r <= verticalRings; r++) {
    const rawT = r / verticalRings;
    // Slightly denser sampling near ground collar and upper crownshaft
    const t = rawT < 0.25 ? rawT * 0.72 : rawT > 0.85 ? 0.80 + (rawT - 0.85) * (0.20 / 0.15) : lerp(0.18, 0.80, (rawT - 0.25) / 0.60);
    const center = trunk.sampleCenterAtT(t);
    tan.copy(r === 0 ? worldUp : trunk.sampleTangentAtT(t));

    if (r === 0) {
      sideA.set(1, 0, 0);
      sideB.set(0, 0, 1);
    } else {
      sideA.copy(prevSideA).addScaledVector(tan, -prevSideA.dot(tan));
      if (sideA.lengthSq() < 1e-6) {
        sideA.crossVectors(tan, new THREE.Vector3(0, 0, 1));
      }
      sideA.normalize();
      sideB.crossVectors(sideA, tan).normalize();
    }
    prevSideA.copy(sideA);

    const groundAO = lerp(0.76, 1.0, smoothstep(0.0, 0.12, t));
    const shaftShade = t > 0.91 ? lerp(1.0, 0.82, smoothstep(0.91, 1.0, t)) : 1.0;

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const theta = u * Math.PI * 2;
      const rad = trunk.sampleSculptedRadius(t, theta);
      const ca = Math.cos(theta) * rad;
      const sa = Math.sin(theta) * rad;

      const px = center.x + sideA.x * ca + sideB.x * sa;
      const py = r === 0 ? baseY : center.y + sideA.y * ca + sideB.y * sa;
      const pz = center.z + sideA.z * ca + sideB.z * sa;

      positions.push(px, py, pz);
      uvs.push(u * 1.5, t * trunk.maxY * vPerMeter);

      const nomR = trunk.sampleRadiusAtT(t);
      const ringAO = clamp(0.95 + (rad - nomR) * 1.8, 0.86, 1.05);
      const shade = clamp(groundAO * shaftShade * ringAO, 0.56, 1.06);
      colors.push(shade, shade * 0.985, shade * 0.96);
    }
  }

  for (let r = 0; r < verticalRings; r++) {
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

  // Flat closed bottom cap seated at y = baseY
  const botCenter = trunk.sampleCenterAtT(0);
  const botCenterIdx = positions.length / 3;
  positions.push(botCenter.x, baseY, botCenter.z);
  uvs.push(0.5, 0.5);
  colors.push(0.60, 0.56, 0.52);

  const botRingStart = positions.length / 3;
  for (let s = 0; s <= radialSegs; s++) {
    const u = s / radialSegs;
    const theta = u * Math.PI * 2;
    const rad = trunk.sampleSculptedRadius(0, theta);
    positions.push(botCenter.x + Math.cos(theta) * rad, baseY, botCenter.z + Math.sin(theta) * rad);
    uvs.push(0.5 + Math.cos(theta) * 0.4, 0.5 + Math.sin(theta) * 0.4);
    colors.push(0.66, 0.62, 0.58);
  }
  for (let s = 0; s < radialSegs; s++) {
    indices.push(botCenterIdx, botRingStart + s, botRingStart + s + 1);
  }

  // Closed crownshaft top cap
  const topCenter = trunk.sampleCenterAtT(1);
  const topCenterIdx = positions.length / 3;
  positions.push(topCenter.x, topCenter.y, topCenter.z);
  uvs.push(0.5, 1.0);
  colors.push(0.76, 0.72, 0.64);
  const lastRow = verticalRings * ringStride;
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
 * Merges all arched central palm frond stems (petioles + rachises) into 1 draw call.
 */
export function buildCoconutStemsGeometry(fronds: CoconutFrondSpec[]): THREE.BufferGeometry {
  let totalTris = 0;
  for (const fr of fronds) {
    totalTris += fr.tubularSegments * fr.radialSegments * 2 + fr.radialSegments;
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

  const petioleCol = new THREE.Color('#7c7640');
  const rachisCol = new THREE.Color('#668c3a');
  const tipCol = new THREE.Color('#7ca342');
  const tmpCol = new THREE.Color();

  for (const fr of fronds) {
    const segs = Math.max(2, fr.tubularSegments);
    const sides = Math.max(3, fr.radialSegments);
    const stride = sides + 1;
    const curve = new THREE.CatmullRomCurve3(fr.points, false, 'centripetal', 0.5);
    const curveLen = Math.max(0.1, curve.getLength());

    const ringCount = segs + 1;
    const vCount = ringCount * stride + 1;
    const lPos = new Float32Array(vCount * 3);
    const lNorm = new Float32Array(vCount * 3);
    const lUv = new Float32Array(vCount * 2);
    const lCol = new Float32Array(vCount * 3);

    for (let r = 0; r < ringCount; r++) {
      const t = r / segs;
      const pt = curve.getPoint(t);
      const tan = curve.getTangent(t).normalize();

      if (r === 0) {
        const ref = Math.abs(tan.dot(worldUp)) > 0.94 ? fallbackUp : worldUp;
        right.crossVectors(tan, ref).normalize();
      } else {
        right.copy(prevRight).addScaledVector(tan, -prevRight.dot(tan));
        if (right.lengthSq() < 1e-6) {
          const ref = Math.abs(tan.dot(worldUp)) > 0.94 ? fallbackUp : worldUp;
          right.crossVectors(tan, ref);
        }
        right.normalize();
      }
      prevRight.copy(right);
      up.crossVectors(right, tan).normalize();

      const rad = lerp(fr.radiusStart, fr.radiusEnd, Math.pow(t, 0.85));
      // Petiole is slightly wider horizontally than vertically
      const hAspect = lerp(1.22, 1.0, t);
      const vAspect = lerp(0.84, 1.0, t);

      if (t < 0.25) {
        tmpCol.copy(petioleCol).lerp(rachisCol, t / 0.25);
      } else {
        tmpCol.copy(rachisCol).lerp(tipCol, (t - 0.25) / 0.75);
      }
      const ao = lerp(0.76, 1.04, smoothstep(0.0, 0.35, t));

      for (let s = 0; s <= sides; s++) {
        const uFrac = s / sides;
        const theta = uFrac * Math.PI * 2;
        const cs = Math.cos(theta);
        const sn = Math.sin(theta);

        const nx = right.x * (cs / hAspect) + up.x * (sn / vAspect);
        const ny = right.y * (cs / hAspect) + up.y * (sn / vAspect);
        const nz = right.z * (cs / hAspect) + up.z * (sn / vAspect);
        const nInv = 1 / Math.max(1e-6, Math.hypot(nx, ny, nz));

        const vi = r * stride + s;
        lPos[vi * 3] = pt.x + right.x * (cs * rad * hAspect) + up.x * (sn * rad * vAspect);
        lPos[vi * 3 + 1] = pt.y + right.y * (cs * rad * hAspect) + up.y * (sn * rad * vAspect);
        lPos[vi * 3 + 2] = pt.z + right.z * (cs * rad * hAspect) + up.z * (sn * rad * vAspect);

        lNorm[vi * 3] = nx * nInv;
        lNorm[vi * 3 + 1] = ny * nInv;
        lNorm[vi * 3 + 2] = nz * nInv;

        lUv[vi * 2] = uFrac;
        lUv[vi * 2 + 1] = t * curveLen * 0.5;

        const under = clamp(0.90 + ny * 0.10, 0.80, 1.04);
        lCol[vi * 3] = tmpCol.r * ao * under;
        lCol[vi * 3 + 1] = tmpCol.g * ao * under;
        lCol[vi * 3 + 2] = tmpCol.b * ao * under;
      }
    }

    const endPt = curve.getPoint(1);
    const endTan = curve.getTangent(1).normalize();
    const apexIdx = ringCount * stride;
    lPos[apexIdx * 3] = endPt.x + endTan.x * 0.04;
    lPos[apexIdx * 3 + 1] = endPt.y + endTan.y * 0.04;
    lPos[apexIdx * 3 + 2] = endPt.z + endTan.z * 0.04;
    lNorm[apexIdx * 3] = endTan.x;
    lNorm[apexIdx * 3 + 1] = endTan.y;
    lNorm[apexIdx * 3 + 2] = endTan.z;
    lUv[apexIdx * 2] = 0.5;
    lUv[apexIdx * 2 + 1] = curveLen * 0.5;
    lCol[apexIdx * 3] = tipCol.r;
    lCol[apexIdx * 3 + 1] = tipCol.g;
    lCol[apexIdx * 3 + 2] = tipCol.b;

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

/**
 * Builds a sleek 4-triangle arched, V-creased, pointed-tip 3D palm leaflet (pinna).
 * Local +Z runs from rachis attachment (z = -0.02) to drooping pointed tip (z = 1.0).
 */
export function buildCoconutLeafletGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    // 0: Base attachment tucked into rachis
    0.0, 0.0, -0.02,
    // 1: Mid-span left wing
    -0.5, 0.04, 0.42,
    // 2: Mid-span raised V-midrib ridge
    0.0, 0.14, 0.42,
    // 3: Mid-span right wing
    0.5, 0.04, 0.42,
    // 4: Drooping sharp tip
    0.0, -0.34, 1.0,
  ]);

  const uvs = new Float32Array([
    0.5, 0.0,
    0.0, 0.44,
    0.5, 0.44,
    1.0, 0.44,
    0.5, 1.0,
  ]);

  const colors = new Float32Array([
    0.84, 0.86, 0.78,
    0.96, 0.98, 0.94,
    1.04, 1.05, 0.98,
    0.96, 0.98, 0.94,
    1.08, 1.08, 0.96,
  ]);

  const indices = [
    0, 1, 2,
    0, 2, 3,
    1, 4, 2,
    2, 4, 3,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a stylized ovoid 3-lobed coconut fruit with an integrated top stalk (pedicel)
 * oriented along local +Z (from stalk base at z = -0.25 up into crownshaft to fruit apex at z = 1.0).
 */
export function buildCoconutFruitGeometry(): THREE.BufferGeometry {
  // Profile along Z: z = -0.25 (stalk buried in trunk) .. z = 0.0 (calyx) .. z = 1.0 (blossom tip)
  const rings: { z: number; r: number; col: [number, number, number] }[] = [
    { z: -0.42, r: 0.11, col: [0.48, 0.40, 0.28] },
    { z: -0.02, r: 0.16, col: [0.64, 0.56, 0.40] },
    { z: 0.10, r: 0.62, col: [0.84, 0.84, 0.78] },
    { z: 0.34, r: 0.96, col: [0.98, 0.98, 0.94] },
    { z: 0.62, r: 1.00, col: [1.02, 1.02, 0.98] },
    { z: 0.84, r: 0.76, col: [0.96, 0.96, 0.90] },
    { z: 0.97, r: 0.34, col: [0.88, 0.86, 0.80] },
  ];
  const rSegs = 8;
  const stride = rSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    const lobeStrength = i >= 2 ? 0.065 : 0.0;
    for (let s = 0; s <= rSegs; s++) {
      const u = s / rSegs;
      const theta = u * Math.PI * 2;
      const lobe = 1.0 + lobeStrength * Math.cos(theta * 3);
      const rad = ring.r * lobe;
      positions.push(Math.cos(theta) * rad, Math.sin(theta) * rad, ring.z);
      uvs.push(u, (ring.z + 0.26) / 1.26);
      colors.push(ring.col[0], ring.col[1], ring.col[2]);
    }
  }

  for (let i = 0; i < rings.length - 1; i++) {
    const row0 = i * stride;
    const row1 = (i + 1) * stride;
    for (let s = 0; s < rSegs; s++) {
      const a = row0 + s;
      const b = row0 + s + 1;
      const c = row1 + s;
      const d = row1 + s + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  // Blossom tip apex at z = 1.02
  const tipIdx = positions.length / 3;
  positions.push(0, 0, 1.02);
  uvs.push(0.5, 1.0);
  colors.push(0.82, 0.78, 0.72);
  const lastRow = (rings.length - 1) * stride;
  for (let s = 0; s < rSegs; s++) {
    indices.push(lastRow + s, lastRow + s + 1, tipIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ============================================================================
// PROCEDURAL PBR TEXTURES (RINGED PALM BARK, LEAFLET, COCONUT, BACKDROP)
// ============================================================================

export interface CoconutTextureSet {
  barkMap: THREE.CanvasTexture;
  barkNormal: THREE.CanvasTexture;
  barkRoughness: THREE.CanvasTexture;
  leafletMap: THREE.CanvasTexture;
  leafletNormal: THREE.CanvasTexture;
  leafletRoughness: THREE.CanvasTexture;
  coconutMap: THREE.CanvasTexture;
  backdropMap: THREE.CanvasTexture;
  dispose: () => void;
}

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
      const ny = dy;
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

function createPalmBarkTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;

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
  const ringsPerTile = 10;

  for (let py = 0; py < h; py++) {
    const v = py / h;
    for (let px = 0; px < w; px++) {
      const u = px / w;

      const ringWobble = (tileableFbm2D(u, v, 6, 4, 3, 401) - 0.5) * 0.28;
      const ringCoord = ((v * ringsPerTile + ringWobble) % 1 + 1) % 1;
      // Distinct palm leaf-scar band: darker recessed crease at ringCoord ~0, raised ridge just below
      const scarCrease = Math.exp(-Math.pow((ringCoord - 0.12) / 0.08, 2));
      const ridgeCrest = Math.exp(-Math.pow((ringCoord - 0.28) / 0.14, 2));

      const fiber = tileableFbm2D(u, v, 36, 8, 3, 509);
      const coarseFiber = tileableFbm2D(u, v, 14, 4, 3, 613);
      const weatherPatch = tileableFbm2D(u, v, 6, 6, 3, 727);

      const hVal = clamp(
        0.52 + ridgeCrest * 0.26 - scarCrease * 0.34 + (fiber - 0.5) * 0.22 + (coarseFiber - 0.5) * 0.14,
        0,
        1,
      );
      heightBuf[py * w + px] = hVal;

      // Sun-bleached coastal taupe-grey-brown palm trunk palette
      let r = 132 + (coarseFiber - 0.5) * 26 + (fiber - 0.5) * 22 + (weatherPatch - 0.5) * 18;
      let g = 114 + (coarseFiber - 0.5) * 22 + (fiber - 0.5) * 18 + (weatherPatch - 0.5) * 16;
      let b = 92 + (coarseFiber - 0.5) * 18 + (fiber - 0.5) * 15 + (weatherPatch - 0.5) * 14;

      // Darken horizontal leaf-scar rings and brighten bleached ridge crests
      r = r * (1 - scarCrease * 0.36) + ridgeCrest * 16;
      g = g * (1 - scarCrease * 0.38) + ridgeCrest * 14;
      b = b * (1 - scarCrease * 0.40) + ridgeCrest * 12;

      const idx = (py * w + px) * 4;
      aData[idx] = Math.round(clamp(r, 0, 255));
      aData[idx + 1] = Math.round(clamp(g, 0, 255));
      aData[idx + 2] = Math.round(clamp(b, 0, 255));
      aData[idx + 3] = 255;

      const rough = clamp(0.84 + scarCrease * 0.12 - ridgeCrest * 0.08 + (fiber - 0.5) * 0.08, 0.72, 0.98);
      const rb = Math.round(rough * 255);
      rData[idx] = rb;
      rData[idx + 1] = rb;
      rData[idx + 2] = rb;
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

  const normal = heightToNormalTexture(heightBuf, w, h, 2.8, true, anisotropy);
  return { map, normal, roughness };
}

function createPalmLeafletTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 256;

  const aCanvas = document.createElement('canvas');
  aCanvas.width = w;
  aCanvas.height = h;
  const aCtx = aCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(w, h);
  const aData = aImg.data;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = w;
  rCanvas.height = h;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(w, h);
  const rData = rImg.data;

  const heightBuf = new Float32Array(w * h);

  for (let py = 0; py < h; py++) {
    const v = 1 - py / (h - 1); // 0 at base -> 1 at tip
    for (let px = 0; px < w; px++) {
      const u = px / (w - 1);
      const centerDist = Math.abs(u - 0.5) * 2; // 0 at midrib -> 1 at edge

      // Raised central midrib + subtle parallel palm leaflet venation
      const midrib = Math.exp(-Math.pow(centerDist / 0.12, 2));
      const parallelVein = Math.sin(centerDist * Math.PI * 10) * 0.5 + 0.5;
      const microGrain = tileableNoise2D(u * 12, v * 8, 12, 8, 991);

      const hVal = clamp(0.45 + midrib * 0.38 + parallelVein * 0.08 + (microGrain - 0.5) * 0.06, 0, 1);
      heightBuf[py * w + px] = hVal;

      // Bright normalized tropical palm green (tinted per-instance for natural variety)
      let r = lerp(142, 186, v) + midrib * 34 - parallelVein * 8 + (microGrain - 0.5) * 10;
      let g = lerp(188, 224, v) + midrib * 22 - parallelVein * 6 + (microGrain - 0.5) * 10;
      let b = lerp(104, 122, v) + midrib * 10 - parallelVein * 6 + (microGrain - 0.5) * 8;

      // Slight darkening near outer edges for natural leaf separation
      const edgeShade = 1 - Math.pow(centerDist, 2.2) * 0.12;
      r *= edgeShade;
      g *= edgeShade;
      b *= edgeShade;

      const idx = (py * w + px) * 4;
      aData[idx] = Math.round(clamp(r, 0, 255));
      aData[idx + 1] = Math.round(clamp(g, 0, 255));
      aData[idx + 2] = Math.round(clamp(b, 0, 255));
      aData[idx + 3] = 255;

      // Waxy tropical palm cuticle (subtle sun highlights without plastic sheen)
      const rough = clamp(0.54 - midrib * 0.08 - v * 0.06 + (microGrain - 0.5) * 0.06, 0.38, 0.68);
      const rb = Math.round(rough * 255);
      rData[idx] = rb;
      rData[idx + 1] = rb;
      rData[idx + 2] = rb;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(aCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(rCanvas);
  roughness.wrapS = THREE.ClampToEdgeWrapping;
  roughness.wrapT = THREE.ClampToEdgeWrapping;
  roughness.anisotropy = anisotropy;
  roughness.needsUpdate = true;

  const normal = heightToNormalTexture(heightBuf, w, h, 1.8, false, anisotropy);
  return { map, normal, roughness };
}

function createCoconutFruitTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const fiber = tileableFbm2D(u, v, 14, 4, 3, 811);
      const streak = tileableNoise2D(u * 24, v * 5, 24, 5, 823);
      const base = 212 + (fiber - 0.5) * 28 + (streak - 0.5) * 18;
      // Subtle shading toward calyx/stalk top
      const stalkShade = v < 0.2 ? lerp(0.76, 1.0, v / 0.2) : 1.0;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(clamp(base * stalkShade, 0, 255));
      data[idx + 1] = Math.round(clamp(base * 0.98 * stalkShade, 0, 255));
      data[idx + 2] = Math.round(clamp(base * 0.92 * stalkShade, 0, 255));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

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

export function createCoconutTextureSet(maxAnisotropy: number): CoconutTextureSet {
  const aniso = Math.max(1, Math.min(maxAnisotropy, 4));
  const bark = createPalmBarkTextures(aniso);
  const leaflet = createPalmLeafletTextures(aniso);
  const coconutMap = createCoconutFruitTexture(aniso);
  const backdropMap = createStudioBackdropTexture();

  return {
    barkMap: bark.map,
    barkNormal: bark.normal,
    barkRoughness: bark.roughness,
    leafletMap: leaflet.map,
    leafletNormal: leaflet.normal,
    leafletRoughness: leaflet.roughness,
    coconutMap,
    backdropMap,
    dispose: () => {
      bark.map.dispose();
      bark.normal.dispose();
      bark.roughness.dispose();
      leaflet.map.dispose();
      leaflet.normal.dispose();
      leaflet.roughness.dispose();
      coconutMap.dispose();
      backdropMap.dispose();
    },
  };
}

// ============================================================================
// SHARED PBR MATERIALS & TROPICAL FOLIAGE SUBSURFACE SHADER
// ============================================================================

export interface CoconutMaterialSet {
  bark: THREE.MeshStandardMaterial;
  stem: THREE.MeshStandardMaterial;
  frond: THREE.MeshStandardMaterial;
  coconut: THREE.MeshStandardMaterial;
  setFoliageShaderParams: (sssStrength: number, hdrBoost: number) => void;
  dispose: () => void;
}

interface FoliageShaderUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSssColor: { value: THREE.Color };
  uSssStrength: { value: number };
  uHdrBoost: { value: number };
}

function enhancePalmFoliageShader(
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
        varying vec3 vPalmWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 palmWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          palmWp = instanceMatrix * palmWp;
        #endif
        palmWp = modelMatrix * palmWp;
        vPalmWorldPos = palmWp.xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSssColor;
        uniform float uSssStrength;
        uniform float uHdrBoost;
        varying vec3 vPalmWorldPos;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uSssStrength > 0.001 || uHdrBoost > 0.001) {
          vec3 palmViewDir = normalize(cameraPosition - vPalmWorldPos);
          vec3 palmViewSun = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          vec3 palmNorm = normalize(vNormal);
          float ndl = dot(palmNorm, palmViewSun);
          float backScatter = pow(clamp(dot(-uSunDir, palmViewDir), 0.0, 1.0), 2.5);
          float wrapLight = clamp((ndl + 0.55) / 1.55, 0.0, 1.0);
          float thinTrans = clamp(-ndl, 0.0, 1.0) * 0.28;
          reflectedLight.directDiffuse += diffuseColor.rgb * uSssColor * (backScatter * 0.46 + wrapLight * 0.22 + thinTrans) * uSssStrength;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.10, 0.24, 0.08) * min(uSssStrength, 0.85);
          float sunRim = pow(clamp(ndl, 0.0, 1.0), 2.2);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.84, 1.12, 0.44) * sunRim * uHdrBoost;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'coconut-foliage-sss-v1';
}

export function createCoconutMaterials(textures: CoconutTextureSet): CoconutMaterialSet {
  const bark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.barkMap,
    normalMap: textures.barkNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: textures.barkRoughness,
    roughness: 1.0,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.28,
  });

  const stem = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.64,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.26,
  });

  const frond = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.leafletMap,
    normalMap: textures.leafletNormal,
    normalScale: new THREE.Vector2(0.52, 0.52),
    roughnessMap: textures.leafletRoughness,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
    envMapIntensity: 0.28,
  });

  const coconut = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.coconutMap,
    roughness: 0.68,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.26,
  });

  const foliageUniforms: FoliageShaderUniforms = {
    uSunDir: { value: new THREE.Vector3(24, 46, 20).normalize() },
    uSssColor: { value: new THREE.Color('#8ad04e') },
    uSssStrength: { value: 0.36 },
    uHdrBoost: { value: 0.0 },
  };
  enhancePalmFoliageShader(frond, foliageUniforms);

  return {
    bark,
    stem,
    frond,
    coconut,
    setFoliageShaderParams: (sssStrength: number, hdrBoost: number) => {
      foliageUniforms.uSssStrength.value = sssStrength;
      foliageUniforms.uHdrBoost.value = hdrBoost;
    },
    dispose: () => {
      bark.dispose();
      stem.dispose();
      frond.dispose();
      coconut.dispose();
    },
  };
}

// ============================================================================
// COMPLETE COCONUT TREE ASSEMBLY
// ============================================================================

export interface BuiltCoconutTree {
  group: THREE.Group;
  backdropTexture: THREE.CanvasTexture;
  materials: CoconutMaterialSet;
  textures: CoconutTextureSet;
  meshes: {
    trunk: THREE.Mesh;
    stems: THREE.Mesh;
    branches: THREE.Mesh;
    coconuts: THREE.InstancedMesh;
    foliage: THREE.InstancedMesh[];
  };
  geometryUuids: string[];
  metrics: CoconutTreeMetrics;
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

const COL_PALM_SHADOW = new THREE.Color('#2d6e2e');
const COL_PALM_MID = new THREE.Color('#478f36');
const COL_PALM_SUN = new THREE.Color('#64ad3e');
const COL_PALM_FRESH = new THREE.Color('#7ec24a');
const COL_PALM_COOL = new THREE.Color('#2f7842');
const COL_PALM_WARM = new THREE.Color('#7ca33c');

function computeLeafletColor(p: CoconutLeafletPlacement, target: THREE.Color): THREE.Color {
  const s = clamp(p.sunBias, 0, 1);
  if (s < 0.35) {
    target.copy(COL_PALM_SHADOW).lerp(COL_PALM_MID, s / 0.35);
  } else if (s < 0.72) {
    target.copy(COL_PALM_MID).lerp(COL_PALM_SUN, (s - 0.35) / 0.37);
  } else {
    target.copy(COL_PALM_SUN).lerp(COL_PALM_FRESH, (s - 0.72) / 0.28);
  }

  if (p.hueShift < 0) {
    target.lerp(COL_PALM_COOL, Math.abs(p.hueShift) * 0.16);
  } else {
    target.lerp(COL_PALM_WARM, p.hueShift * 0.16);
  }

  // Slight warm highlight along the outer half of each frond
  const tipLift = lerp(0.92, 1.06, smoothstep(0.15, 0.95, p.tAlongFrond));
  target.multiplyScalar(tipLift);
  return target;
}

const COL_COCONUT_GREEN = new THREE.Color('#4e782f');
const COL_COCONUT_OLIVE = new THREE.Color('#7c8532');
const COL_COCONUT_BROWN = new THREE.Color('#6b4829');

function computeCoconutColor(ripeness: number, target: THREE.Color): THREE.Color {
  if (ripeness < 0.58) {
    target.copy(COL_COCONUT_GREEN).lerp(COL_COCONUT_OLIVE, ripeness / 0.58);
  } else {
    target.copy(COL_COCONUT_OLIVE).lerp(COL_COCONUT_BROWN, (ripeness - 0.58) / 0.42);
  }
  return target;
}

export function geometryTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return geo.index.count / 3;
  return geo.attributes.position.count / 3;
}

export function createCoconutTree(
  maxAnisotropy: number,
  customSpec?: Partial<CoconutTreeSpec>,
): BuiltCoconutTree {
  const skeleton = generateCoconutSkeleton(customSpec);
  const metrics = computeCoconutMetrics(skeleton);
  const textures = createCoconutTextureSet(maxAnisotropy);
  const materials = createCoconutMaterials(textures);

  const geometries: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();
  group.name = 'CoconutTree01_StraightBalanced';

  let triangleCount = 0;
  let drawCalls = 0;

  // 1. Ringed Tapered Trunk (1 draw call)
  const trunkGeo = buildCoconutTrunkGeometry(skeleton.trunk, skeleton.spec.baseY);
  geometries.push(trunkGeo);
  const trunkMesh = new THREE.Mesh(trunkGeo, materials.bark);
  trunkMesh.name = 'CoconutTrunk';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  group.add(trunkMesh);
  triangleCount += geometryTriangles(trunkGeo);
  drawCalls++;

  // 2. Curved Central Frond Stems / Rachises (1 draw call)
  const stemsGeo = buildCoconutStemsGeometry(skeleton.fronds);
  geometries.push(stemsGeo);
  const stemsMesh = new THREE.Mesh(stemsGeo, materials.stem);
  stemsMesh.name = 'CoconutFrondStems';
  stemsMesh.castShadow = true;
  stemsMesh.receiveShadow = true;
  group.add(stemsMesh);
  triangleCount += geometryTriangles(stemsGeo);
  drawCalls++;

  // Shared basis builder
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

  // 3. Instanced Individual 3D Arched Palm Leaflets (1 draw call)
  const leafletGeo = buildCoconutLeafletGeometry();
  geometries.push(leafletGeo);
  const leafletsMesh = new THREE.InstancedMesh(leafletGeo, materials.frond, skeleton.leaflets.length);
  leafletsMesh.name = 'CoconutLeaflets';
  leafletsMesh.castShadow = true;
  leafletsMesh.receiveShadow = true;

  for (let i = 0; i < skeleton.leaflets.length; i++) {
    const lf = skeleton.leaflets[i];
    buildBasisQuat(lf.direction, lf.up, lf.roll, _quat);
    _mat.compose(lf.position, _quat, lf.scale);
    leafletsMesh.setMatrixAt(i, _mat);
    leafletsMesh.setColorAt(i, computeLeafletColor(lf, _col));
  }
  leafletsMesh.instanceMatrix.needsUpdate = true;
  if (leafletsMesh.instanceColor) leafletsMesh.instanceColor.needsUpdate = true;
  leafletsMesh.computeBoundingBox();
  leafletsMesh.computeBoundingSphere();
  group.add(leafletsMesh);
  triangleCount += geometryTriangles(leafletGeo) * skeleton.leaflets.length;
  drawCalls++;

  // 4. Instanced Coconut Fruits Clustered Beneath Crownshaft (1 draw call)
  const coconutGeo = buildCoconutFruitGeometry();
  geometries.push(coconutGeo);
  const coconutsMesh = new THREE.InstancedMesh(coconutGeo, materials.coconut, skeleton.coconuts.length);
  coconutsMesh.name = 'CoconutFruits';
  coconutsMesh.castShadow = true;
  coconutsMesh.receiveShadow = true;

  for (let i = 0; i < skeleton.coconuts.length; i++) {
    const c = skeleton.coconuts[i];
    buildBasisQuat(c.direction, c.up, c.roll, _quat);
    _mat.compose(c.position, _quat, c.scale);
    coconutsMesh.setMatrixAt(i, _mat);
    coconutsMesh.setColorAt(i, computeCoconutColor(c.ripeness, _col));
  }
  coconutsMesh.instanceMatrix.needsUpdate = true;
  if (coconutsMesh.instanceColor) coconutsMesh.instanceColor.needsUpdate = true;
  coconutsMesh.computeBoundingBox();
  coconutsMesh.computeBoundingSphere();
  group.add(coconutsMesh);
  triangleCount += geometryTriangles(coconutGeo) * skeleton.coconuts.length;
  drawCalls++;

  // Measure actual world Box3 bounds across all meshes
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
      stems: stemsMesh,
      branches: stemsMesh,
      coconuts: coconutsMesh,
      foliage: [leafletsMesh],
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

export const createCoconutTree01 = createCoconutTree;
