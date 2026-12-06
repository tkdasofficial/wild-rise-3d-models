/**
 * WILD RISE — Five-Tier Procedural Pine Tree Geometry LOD Builder.
 *
 * Wraps any untouched self-contained BuiltPineTree (PineTree01..PineTree05)
 * with dedicated, visually distinct geometry LOD meshes for:
 *   - SD  : Clean, sharp-cornered angular cartoon clusters (10–18 angular leaf blades per branch,
 *           flat-shaded opaque foliage with zero alpha overdraw, simplified trunk & primary branches).
 *   - HD  : Smooth, clean stylized-natural foliage with crisp surface rib/vein lines & subtle
 *           leaf detail (dedicated shared 512x512 painted stylized textures, curved 6-tri fronds).
 *   - FHD : Subdivided natural-stylized foliage with individual needle separation (8-tri fans,
 *           all secondary branches, full source PBR needle & plated bark materials).
 *   - QHD : EXACT untouched original source geometry verbatim (zero duplication, zero downgrade).
 *   - UHD : EXACT untouched original source geometry verbatim (maximum quality rendering pipeline).
 *
 * Pure geometry builders are exported separately without DOM calls so Node unit tests
 * can verify exact polygon counts, blade counts, bounds, and attribute sanity across all 5 variants.
 */
import * as THREE from 'three';
import type {
  BuiltPineTree,
  FoliageLayerKind,
  FoliagePlacement,
  TreeSkeleton,
  TrunkData,
  WoodStrand,
} from '../pine/PineTree01';
import { computeGeometryStats } from './lodPipeline';
import type { GraphicsPresetId } from './qualityConfig';

export interface PineTierMetrics {
  tier: GraphicsPresetId;
  trunkTriangles: number;
  branchTriangles: number;
  foliageTriangles: number;
  totalTriangles: number;
  drawCalls: number;
  foliageInstances: number;
  estimatedGeometryBytes: number;
  usesOriginalSource: boolean;
  sdBladesPerBranchMin: number;
  sdBladesPerBranchMax: number;
  sdBladesPerBranchAvg: number;
}

export interface PineLodMetricsReport {
  id: string;
  tiers: Record<GraphicsPresetId, PineTierMetrics>;
}

export interface SharedPineLodMaterials {
  sdBark: THREE.MeshStandardMaterial;
  sdFoliage: THREE.MeshStandardMaterial;
  hdBark: THREE.MeshStandardMaterial;
  hdFrond: THREE.MeshStandardMaterial;
  hdTextures: {
    barkMap: THREE.CanvasTexture;
    barkNormal: THREE.CanvasTexture;
    barkRoughness: THREE.CanvasTexture;
    frondMap: THREE.CanvasTexture;
    frondNormal: THREE.CanvasTexture;
    frondRoughness: THREE.CanvasTexture;
  };
  estimatedTextureBytes: number;
  setHdFoliageShaderParams: (sssStrength: number, hdrBoost: number) => void;
  dispose: () => void;
}

export interface PineLodTierMeshes {
  group: THREE.Group;
  trunk: THREE.Mesh;
  branches: THREE.Mesh;
  foliage: THREE.InstancedMesh[];
  metrics: PineTierMetrics;
}

export interface PineLodAsset {
  id: string;
  label: string;
  /** Root container placed in the scene; child tier groups flip `.visible` with zero rebuild. */
  rootGroup: THREE.Group;
  /** Original untouched BuiltPineTree (used verbatim for QHD and UHD). */
  source: BuiltPineTree;
  /** Reusable tier groups mapped by preset id (QHD and UHD reference the same source group). */
  tiers: Record<GraphicsPresetId, PineLodTierMeshes>;
  /** Currently visible LOD tier. */
  activeTier: GraphicsPresetId;
  /** Stable UUIDs across all LOD geometries (proves zero runtime geometry regeneration). */
  allGeometryUuids: string[];
  /** Total GPU buffer bytes owned exclusively by SD/HD/FHD LOD meshes (excluding source). */
  extraLodGeometryBytes: number;
  /** Total GPU buffer bytes of original untouched source geometry. */
  sourceGeometryBytes: number;
  /** Switches active visible LOD tier instantaneously without rebuilding geometry. */
  setActiveTier: (tier: GraphicsPresetId) => void;
  /** Disposes SD/HD/FHD LOD geometries and the underlying source BuiltPineTree. */
  dispose: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function triCount(geo: THREE.BufferGeometry): number {
  return geo.index ? Math.round(geo.index.count / 3) : Math.round(geo.attributes.position.count / 3);
}

function strandLength(strand: WoodStrand): number {
  let len = 0;
  for (let i = 1; i < strand.points.length; i++) {
    len += strand.points[i - 1].distanceTo(strand.points[i]);
  }
  return len;
}

function sampleStrandRadiusLocal(strand: WoodStrand, t: number): number {
  const ct = clamp(t, 0, 1);
  return THREE.MathUtils.lerp(strand.radiusStart, strand.radiusEnd, Math.pow(ct, strand.taperExp));
}

// ============================================================================
// SHARED BASIS & COLOR HELPERS (matching PineTree01 palette cleanly)
// ============================================================================

const _rot = new THREE.Matrix4();
const _rollQ = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _fallbackUp = new THREE.Vector3(1, 0, 0);

function buildBasisQuat(
  dir: THREE.Vector3,
  upHint: THREE.Vector3,
  roll: number,
  out: THREE.Quaternion,
): void {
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
}

// Crisp natural-stylized pine palette for HD & FHD (multiplied with bright frond maps)
const COL_DEEP_SHADOW = new THREE.Color('#265b33');
const COL_MID_FOREST = new THREE.Color('#377a40');
const COL_SUNLIT_PINE = new THREE.Color('#4f964a');
const COL_FRESH_TIP = new THREE.Color('#65ac52');
const COL_COOL_SPRUCE = new THREE.Color('#2a6946');
const COL_WARM_OLIVE = new THREE.Color('#5a9142');

// Clean, smooth cartoon-stylized pine palette for SD opaque angular clusters (calibrated for shadows OFF)
const SD_COL_DEEP = new THREE.Color('#1d4b28');
const SD_COL_MID = new THREE.Color('#2a6734');
const SD_COL_SUN = new THREE.Color('#3b7f3d');
const SD_COL_TIP = new THREE.Color('#4f9748');

function computeFoliageInstanceColor(p: FoliagePlacement, target: THREE.Color): THREE.Color {
  const s = clamp(p.sunBias, 0, 1);
  if (s < 0.34) {
    target.copy(COL_DEEP_SHADOW).lerp(COL_MID_FOREST, s / 0.34);
  } else if (s < 0.72) {
    target.copy(COL_MID_FOREST).lerp(COL_SUNLIT_PINE, (s - 0.34) / 0.38);
  } else {
    target.copy(COL_SUNLIT_PINE).lerp(COL_FRESH_TIP, (s - 0.72) / 0.28);
  }
  if (p.radialT < 0.16) target.multiplyScalar(0.9);
  if (p.hueShift < 0) target.lerp(COL_COOL_SPRUCE, Math.abs(p.hueShift) * 0.16);
  else target.lerp(COL_WARM_OLIVE, p.hueShift * 0.12);
  target.multiplyScalar(0.94 + p.heightT * 0.10);
  return target;
}

function computeSdBranchClusterColor(
  crownT: number,
  azimuth: number,
  isUpper: boolean,
  target: THREE.Color,
): THREE.Color {
  // Subtle directional sunlight bias aligned with key light (+X, +Y, +Z) so SD cartoon volume pops cleanly
  const sunDot = Math.cos(azimuth - 0.72) * 0.5 + 0.5;
  const s = clamp(0.18 + crownT * 0.44 + sunDot * 0.30 + (isUpper ? 0.08 : 0), 0, 1);
  if (s < 0.36) {
    target.copy(SD_COL_DEEP).lerp(SD_COL_MID, s / 0.36);
  } else if (s < 0.74) {
    target.copy(SD_COL_MID).lerp(SD_COL_SUN, (s - 0.36) / 0.38);
  } else {
    target.copy(SD_COL_SUN).lerp(SD_COL_TIP, (s - 0.74) / 0.26);
  }
  const jitter = 0.95 + Math.sin(azimuth * 5.7 + crownT * 13.1) * 0.05;
  target.multiplyScalar(jitter);
  return target;
}

// ============================================================================
// PURE LOW-POLY TRUNK & BRANCH LOD GEOMETRY BUILDERS (ZERO DOM!)
// ============================================================================

export function buildPineTrunkLodGeometry(
  trunk: TrunkData,
  baseY: number,
  crownBaseY: number,
  radialSegments: number,
  verticalRings: number,
  style: 'sd-cartoon' | 'textured',
): THREE.BufferGeometry {
  const rSegs = Math.max(5, radialSegments);
  const vRings = Math.max(4, verticalRings);
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const ringCount = vRings + 1;
  const spanY = Math.max(0.1, trunk.maxY - baseY);

  // Subtle SD cartoon bark vertex-color palette (rich warm pine brown, zero blurry textures!)
  const sdBaseCol = new THREE.Color('#4a3222');
  const sdMidCol = new THREE.Color('#6f4c34');
  const sdTopCol = new THREE.Color('#7a5337');
  const tmpCol = new THREE.Color();

  for (let r = 0; r < ringCount; r++) {
    const t = r / vRings;
    // Slight spacing concentration near ground-collar flare for clean silhouette at y = 0
    const curvedT = Math.pow(t, 1.12);
    const y = baseY + curvedT * spanY;
    const center = trunk.sampleCenterAtY(y);
    const uvV = (y - baseY) * 0.32;

    const collarAo = clamp(0.68 + ((y - baseY) / 3.6) * 0.32, 0.68, 1.0);
    const crownShade = y > crownBaseY ? clamp(1.0 - ((y - crownBaseY) / spanY) * 0.20, 0.78, 1.0) : 1.0;

    for (let s = 0; s <= rSegs; s++) {
      const u = s / rSegs;
      const theta = u * Math.PI * 2;
      const rad =
        style === 'sd-cartoon'
          ? trunk.sampleRadiusAtY(y) * (y < baseY + 1.8 ? 1 + (1 - (y - baseY) / 1.8) * 0.22 : 1)
          : trunk.sampleSculptedRadius(y, theta);

      positions.push(
        center.x + Math.cos(theta) * rad,
        y,
        center.z + Math.sin(theta) * rad,
      );
      uvs.push(u * 2.0, uvV);

      if (style === 'sd-cartoon') {
        const flute = 0.92 + Math.sin(theta * 3 + t * 5) * 0.08;
        if (t < 0.22) tmpCol.copy(sdBaseCol).lerp(sdMidCol, t / 0.22);
        else tmpCol.copy(sdMidCol).lerp(sdTopCol, (t - 0.22) / 0.78);
        tmpCol.multiplyScalar(collarAo * crownShade * flute);
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      } else {
        const shade = clamp(collarAo * crownShade * (0.94 + Math.sin(theta * 4) * 0.05), 0.56, 1.04);
        colors.push(shade, shade * 0.985, shade * 0.97);
      }
    }
  }

  const stride = rSegs + 1;
  for (let r = 0; r < vRings; r++) {
    for (let s = 0; s < rSegs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Closed flat bottom cap seated cleanly at y = baseY (no hollow underside)
  const bottomCenter = trunk.sampleCenterAtY(baseY);
  const botIdx = positions.length / 3;
  positions.push(bottomCenter.x, baseY, bottomCenter.z);
  uvs.push(0.5, 0.0);
  if (style === 'sd-cartoon') {
    colors.push(sdBaseCol.r * 0.75, sdBaseCol.g * 0.75, sdBaseCol.b * 0.75);
  } else {
    colors.push(0.55, 0.53, 0.50);
  }
  for (let s = 0; s < rSegs; s++) {
    indices.push(botIdx, s, s + 1);
  }

  // Closed top cap at leader tip
  const topCenter = trunk.sampleCenterAtY(trunk.maxY);
  const topIdx = positions.length / 3;
  const topRingStart = vRings * stride;
  positions.push(topCenter.x, trunk.maxY, topCenter.z);
  uvs.push(0.5, 1.0);
  if (style === 'sd-cartoon') {
    colors.push(sdTopCol.r * 0.85, sdTopCol.g * 0.85, sdTopCol.b * 0.85);
  } else {
    colors.push(0.75, 0.73, 0.70);
  }
  for (let s = 0; s < rSegs; s++) {
    indices.push(topIdx, topRingStart + s + 1, topRingStart + s);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildPineBranchesLodGeometry(
  branches: WoodStrand[],
  tier: 'SD' | 'HD' | 'FHD',
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const sdWoodDark = new THREE.Color('#4d3322');
  const sdWoodLit = new THREE.Color('#6a4831');
  const tmpCol = new THREE.Color();

  const worldUp = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const pt = new THREE.Vector3();

  for (const strand of branches) {
    const len = strandLength(strand);
    if (len < 0.05) continue;

    // Filter branches per LOD tier
    if (tier === 'SD' && strand.kind === 'branch-secondary') continue;
    if (tier === 'HD' && strand.kind === 'branch-secondary' && len < 1.28) continue;

    let tSegs = 1;
    let rSegs = 3;
    if (tier === 'SD') {
      tSegs = 1;
      rSegs = 3;
    } else if (tier === 'HD') {
      tSegs = strand.kind === 'branch-primary' ? (len > 1.8 ? 2 : 1) : 1;
      rSegs = 3;
    } else {
      // FHD: all primaries & all secondaries kept with lean polygonal cross-sections
      if (strand.kind === 'branch-primary') {
        tSegs = len > 2.4 ? 2 : 2;
        rSegs = len > 2.6 ? 4 : 3;
      } else if (strand.kind === 'branch-secondary') {
        tSegs = len > 1.45 ? 2 : 1;
        rSegs = 3;
      } else {
        tSegs = 1;
        rSegs = 3;
      }
    }

    const curve =
      strand.points.length >= 3
        ? new THREE.CatmullRomCurve3(strand.points, false, 'centripetal', 0.45)
        : new THREE.LineCurve3(strand.points[0], strand.points[strand.points.length - 1]);

    const baseVertex = positions.length / 3;
    const stride = rSegs + 1;

    for (let r = 0; r <= tSegs; r++) {
      const t = r / tSegs;
      curve.getPoint(t, pt);
      curve.getTangent(t, tangent).normalize();
      const ref = Math.abs(tangent.dot(worldUp)) > 0.94 ? altUp : worldUp;
      side.crossVectors(tangent, ref).normalize();
      up.crossVectors(side, tangent).normalize();

      const rad = Math.max(0.012, sampleStrandRadiusLocal(strand, t));
      const vAspect = THREE.MathUtils.lerp(strand.baseVerticalAspect, 1.0, t);
      const ao = clamp(0.68 + t * 0.28, 0.62, 0.98);

      for (let s = 0; s <= rSegs; s++) {
        const u = s / rSegs;
        const theta = u * Math.PI * 2;
        const ca = Math.cos(theta) * rad;
        const sa = Math.sin(theta) * rad * vAspect;
        positions.push(
          pt.x + side.x * ca + up.x * sa,
          pt.y + side.y * ca + up.y * sa,
          pt.z + side.z * ca + up.z * sa,
        );
        uvs.push(u, t * Math.max(0.6, len * 0.55));
        if (tier === 'SD') {
          tmpCol.copy(sdWoodDark).lerp(sdWoodLit, clamp(0.25 + t * 0.5 + (Math.sin(theta) * 0.5 + 0.5) * 0.25, 0, 1));
          colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
        } else {
          const lit = clamp(ao * (0.90 + Math.sin(theta) * 0.10), 0.55, 1.02);
          colors.push(lit, lit * 0.98, lit * 0.96);
        }
      }
    }

    for (let r = 0; r < tSegs; r++) {
      for (let s = 0; s < rSegs; s++) {
        const a = baseVertex + r * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    // Pointed tip cap
    const tipIdx = positions.length / 3;
    const tipPt = strand.points[strand.points.length - 1];
    positions.push(tipPt.x, tipPt.y, tipPt.z);
    uvs.push(0.5, 1.0);
    if (tier === 'SD') {
      colors.push(sdWoodLit.r, sdWoodLit.g, sdWoodLit.b);
    } else {
      colors.push(0.90, 0.88, 0.86);
    }
    const lastRing = baseVertex + tSegs * stride;
    for (let s = 0; s < rSegs; s++) {
      indices.push(lastRing + s, lastRing + s + 1, tipIdx);
    }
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
// SD ANGULAR CARTOON FOLIAGE CLUSTER BUILDERS (10–18 SHARP LEAF SHAPES / BRANCH)
// ============================================================================

interface RawBuilder {
  positions: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createRawBuilder(): RawBuilder {
  return { positions: [], uvs: [], colors: [], indices: [] };
}

interface AngularBladeSpec {
  offset: [number, number, number];
  yaw: number;
  pitch: number;
  roll: number;
  length: number;
  halfWidth: number;
  widestAt: number; // [0.22..0.52] distance along blade where sharp side corners sit
  ridgeY: number;   // positive upward ridge camber along centerline for crisp faceted 3D shading
  tipDropY: number; // subtle tip droop or lift
  shadeBase: number;
  shadeMid: number;
  shadeTip: number;
}

/**
 * Pushes ONE sharp-cornered angular folded diamond/spear leaf shape (2 crisp triangles, 4 vertices).
 * Each blade is a bold, clean, unmistakable angular cartoon conifer leaf with a faceted central crease!
 */
function pushAngularLeafBlade(rb: RawBuilder, spec: AngularBladeSpec): void {
  const euler = new THREE.Euler(spec.pitch, spec.yaw, spec.roll, 'YXZ');
  const baseIdx = rb.positions.length / 3;
  const v = new THREE.Vector3();

  const midZ = spec.length * spec.widestAt;
  const verts: [number, number, number, number, number, number][] = [
    // 0: Base attachment point (tucked tightly into branch axis)
    [0, spec.ridgeY * 0.35, 0, 0.5, 0.0, spec.shadeBase],
    // 1: Sharp left corner
    [-spec.halfWidth, -spec.ridgeY * 0.65, midZ, 0.0, spec.widestAt, spec.shadeMid],
    // 2: Sharp right corner
    [spec.halfWidth, -spec.ridgeY * 0.65, midZ, 1.0, spec.widestAt, spec.shadeMid * 1.03],
    // 3: Sharp pointed outer tip
    [0, spec.tipDropY + spec.ridgeY * 0.25, spec.length, 0.5, 1.0, spec.shadeTip],
  ];

  for (const [x, y, z, u, uvV, shade] of verts) {
    v.set(x, y, z).applyEuler(euler);
    rb.positions.push(
      v.x + spec.offset[0],
      v.y + spec.offset[1],
      v.z + spec.offset[2],
    );
    rb.uvs.push(u, uvV);
    const c = clamp(shade, 0.58, 1.18);
    rb.colors.push(c, c, c);
  }

  // Split along central spine (0 -> 3) so the two triangles form a crisp folded ridge!
  rb.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 3);
  rb.indices.push(baseIdx + 0, baseIdx + 3, baseIdx + 2);
}

function finalizeFlatGeometry(rb: RawBuilder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rb.positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(rb.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rb.colors, 3));
  geo.setIndex(rb.indices);
  geo.computeVertexNormals();
  return geo;
}

export const SD_HERO_BLADE_COUNT = 18;
export const SD_WIDE_BLADE_COUNT = 14;
export const SD_COMPACT_BLADE_COUNT = 10;
export const SD_APICAL_BLADE_COUNT = 12;

/**
 * Generates a connected, branch-spanning angular low-poly cartoon foliage cluster.
 * Local +Z runs from branch inner attachment (z = 0) to outer branch tip (z = 1.0).
 * Every blade shares the branch core cleanly so the cluster reads as one cohesive,
 * lush, sharp-cornered stylized pine bough made of `bladeCount` large leaf shapes.
 */
function buildSdBranchClusterByCount(bladeCount: 10 | 14 | 18): THREE.BufferGeometry {
  const rb = createRawBuilder();

  // Base lateral pair stations along the branch (z = 0.04..0.78) — fuller 3D cascading cartoon skirt
  const lowerPairs = bladeCount === 18 ? 5 : bladeCount === 14 ? 4 : 3;
  for (let i = 0; i < lowerPairs; i++) {
    const t = i / (lowerPairs - 1);
    const z = THREE.MathUtils.lerp(0.02, 0.78, t);
    const fanYaw = THREE.MathUtils.lerp(1.22, 0.54, t);
    const len = THREE.MathUtils.lerp(0.76, 0.60, t * 0.72) * (i === 1 ? 1.08 : 1.0);
    const hw = len * THREE.MathUtils.lerp(0.57, 0.50, t);
    const pitch = THREE.MathUtils.lerp(-0.28, -0.14, t);
    const shadeBase = THREE.MathUtils.lerp(0.82, 0.90, t);
    const shadeMid = THREE.MathUtils.lerp(0.93, 1.02, t);
    const shadeTip = THREE.MathUtils.lerp(1.02, 1.13, t);

    for (const side of [-1, 1] as const) {
      pushAngularLeafBlade(rb, {
        offset: [side * 0.03, THREE.MathUtils.lerp(0.01, 0.06, t), z],
        yaw: side * (fanYaw + (side > 0 ? 0.05 : -0.04)),
        pitch: pitch + (i % 2 === 0 ? -0.05 : 0.04),
        // Steeper outer roll gives chunky 3D cartoon thickness from every side angle
        roll: side * 0.56,
        length: len,
        halfWidth: hw,
        widestAt: 0.38,
        ridgeY: 0.235,
        tipDropY: -0.33,
        shadeBase,
        shadeMid,
        shadeTip,
      });
    }
  }

  // Raised upper sun-catching chevron ridge blades (bold stacked 3D faceted cartoon volume!)
  const upperPairs = bladeCount === 18 ? 3 : bladeCount === 14 ? 2 : 1;
  for (let i = 0; i < upperPairs; i++) {
    const t = upperPairs === 1 ? 0.44 : i / (upperPairs - 1);
    const z = THREE.MathUtils.lerp(0.08, 0.64, t);
    const fanYaw = THREE.MathUtils.lerp(0.86, 0.36, t);
    const len = THREE.MathUtils.lerp(0.66, 0.52, t);
    const hw = len * 0.55;
    for (const side of [-1, 1] as const) {
      pushAngularLeafBlade(rb, {
        offset: [side * 0.02, 0.31 - t * 0.08, z],
        yaw: side * fanYaw,
        pitch: 0.24 - t * 0.10,
        roll: side * -0.66,
        length: len,
        halfWidth: hw,
        widestAt: 0.36,
        ridgeY: 0.215,
        tipDropY: -0.27,
        shadeBase: 0.91,
        shadeMid: 1.03,
        shadeTip: 1.15,
      });
    }
  }

  // Central high tent-crest spine blade (gives bold rounded-conical cartoon silhouette from every angle)
  pushAngularLeafBlade(rb, {
    offset: [0, 0.37, 0.12],
    yaw: 0.04,
    pitch: 0.16,
    roll: 0.0,
    length: 0.74,
    halfWidth: 0.36,
    widestAt: 0.40,
    ridgeY: 0.24,
    tipDropY: -0.22,
    shadeBase: 0.92,
    shadeMid: 1.06,
    shadeTip: 1.16,
  });

  // Sharp forward terminal spearhead blade sweeping outward & gently downward past branch tip
  pushAngularLeafBlade(rb, {
    offset: [0, 0.10, 0.64],
    yaw: -0.02,
    pitch: -0.08,
    roll: 0.0,
    length: 0.63,
    halfWidth: 0.34,
    widestAt: 0.36,
    ridgeY: 0.21,
    tipDropY: -0.25,
    shadeBase: 0.92,
    shadeMid: 1.06,
    shadeTip: 1.18,
  });

  return finalizeFlatGeometry(rb);
}

/** SD Hero lower/long primary branch foliage cluster: 18 sharp angular leaf blades (36 tris). */
export function buildSdHeroBranchClusterGeometry(): THREE.BufferGeometry {
  return buildSdBranchClusterByCount(SD_HERO_BLADE_COUNT);
}

/** SD Wide mid-crown primary branch foliage cluster: 14 sharp angular leaf blades (28 tris). */
export function buildSdWideBranchClusterGeometry(): THREE.BufferGeometry {
  return buildSdBranchClusterByCount(SD_WIDE_BLADE_COUNT);
}

/** SD Compact upper primary branch foliage cluster: 10 sharp angular leaf blades (20 tris). */
export function buildSdCompactBranchClusterGeometry(): THREE.BufferGeometry {
  return buildSdBranchClusterByCount(SD_COMPACT_BLADE_COUNT);
}

/**
 * SD Pointed angular cartoon apical spire cap: 12 sharp upward-pointing leaf blades (24 tris).
 * Oriented along local +Y from y = 0 to y = 1.0 to completely enclose the wooden leader tip.
 */
export function buildSdApicalSpireGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  const rings = [
    { y: 0.0, count: 5, radius: 0.12, tilt: 0.78, len: 0.66, hw: 0.30, shade: 0.92 },
    { y: 0.30, count: 4, radius: 0.07, tilt: 0.50, len: 0.58, hw: 0.25, shade: 0.99 },
    { y: 0.58, count: 3, radius: 0.02, tilt: 0.22, len: 0.48, hw: 0.19, shade: 1.08 },
  ];

  let azBase = 0.25;
  for (const ring of rings) {
    for (let k = 0; k < ring.count; k++) {
      const az = azBase + (k / ring.count) * Math.PI * 2;
      pushAngularLeafBlade(rb, {
        offset: [Math.sin(az) * ring.radius, ring.y, Math.cos(az) * ring.radius],
        yaw: az,
        // Local blade grows along +Z; negative pitch pitches +Z upward toward +Y!
        pitch: -(Math.PI * 0.5 - ring.tilt),
        roll: 0,
        length: ring.len,
        halfWidth: ring.hw,
        widestAt: 0.34,
        ridgeY: 0.095,
        tipDropY: 0,
        shadeBase: ring.shade * 0.87,
        shadeMid: ring.shade,
        shadeTip: ring.shade * 1.10,
      });
    }
    azBase += 0.62;
  }

  return finalizeFlatGeometry(rb);
}

// ============================================================================
// HD & FHD CURVED FOLIAGE CARD GEOMETRY BUILDERS (ZERO DOM!)
// ============================================================================

function finalizeDomeCardGeometry(
  rb: RawBuilder,
  domeCenter: THREE.Vector3,
  upBias: number,
  domeBlend: number,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rb.positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(rb.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rb.colors, 3));
  geo.setIndex(rb.indices);
  geo.computeVertexNormals();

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

interface CardSpec {
  offset?: [number, number, number];
  pitch?: number;
  yaw?: number;
  roll?: number;
  zStart: number;
  zEnd: number;
  halfWBase: number;
  halfWTip: number;
  camberY?: number;
  tipDropY?: number;
  aoBase?: number;
  aoTip?: number;
}

function pushVCard(rb: RawBuilder, cfg: CardSpec): void {
  const euler = new THREE.Euler(cfg.pitch ?? 0, cfg.yaw ?? 0, cfg.roll ?? 0, 'YXZ');
  const off = cfg.offset ?? [0, 0, 0];
  const camber = cfg.camberY ?? 0.20;
  const tipDrop = cfg.tipDropY ?? -0.06;
  const aoB = cfg.aoBase ?? 0.74;
  const aoT = cfg.aoTip ?? 1.04;
  const baseIdx = rb.positions.length / 3;
  const v = new THREE.Vector3();

  const rows = [
    { z: cfg.zStart, hw: cfg.halfWBase, uvV: 0, yDrop: 0, ao: aoB },
    { z: cfg.zEnd, hw: cfg.halfWTip, uvV: 1, yDrop: tipDrop, ao: aoT },
  ];
  for (const row of rows) {
    const cols = [
      { xf: -1, u: 0.0, ya: -camber * 0.55, cm: 0.96 },
      { xf: 0, u: 0.5, ya: camber * 0.65, cm: 1.03 },
      { xf: 1, u: 1.0, ya: -camber * 0.55, cm: 0.96 },
    ];
    for (const col of cols) {
      v.set(col.xf * row.hw, col.ya + row.yDrop, row.z).applyEuler(euler);
      rb.positions.push(v.x + off[0], v.y + off[1], v.z + off[2]);
      rb.uvs.push(col.u, row.uvV);
      const c = clamp(row.ao * col.cm, 0.55, 1.08);
      rb.colors.push(c, c, c);
    }
  }
  rb.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 3);
  rb.indices.push(baseIdx + 1, baseIdx + 4, baseIdx + 3);
  rb.indices.push(baseIdx + 1, baseIdx + 2, baseIdx + 4);
  rb.indices.push(baseIdx + 2, baseIdx + 5, baseIdx + 4);
}

function pushQuad(rb: RawBuilder, cfg: CardSpec): void {
  const euler = new THREE.Euler(cfg.pitch ?? 0, cfg.yaw ?? 0, cfg.roll ?? 0, 'YXZ');
  const off = cfg.offset ?? [0, 0, 0];
  const tipDrop = cfg.tipDropY ?? 0;
  const aoB = cfg.aoBase ?? 0.74;
  const aoT = cfg.aoTip ?? 1.02;
  const baseIdx = rb.positions.length / 3;
  const v = new THREE.Vector3();

  const corners: [number, number, number, number, number, number][] = [
    [-cfg.halfWBase, 0, cfg.zStart, 0, 0, aoB],
    [cfg.halfWBase, 0, cfg.zStart, 1, 0, aoB],
    [-cfg.halfWTip, tipDrop, cfg.zEnd, 0, 1, aoT],
    [cfg.halfWTip, tipDrop, cfg.zEnd, 1, 1, aoT],
  ];
  for (const [x, y, z, u, uvV, ao] of corners) {
    v.set(x, y, z).applyEuler(euler);
    rb.positions.push(v.x + off[0], v.y + off[1], v.z + off[2]);
    rb.uvs.push(u, uvV);
    rb.colors.push(ao, ao, ao);
  }
  rb.indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 2);
  rb.indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
}

/** HD Broad stylized frond cluster: 6 triangles (vs 12 in QHD/UHD). */
export function buildHdBroadFrondGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  pushVCard(rb, {
    offset: [0, 0.0, 0],
    pitch: 0.02,
    zStart: -0.24,
    zEnd: 1.14,
    halfWBase: 0.86,
    halfWTip: 0.92,
    camberY: 0.36,
    tipDropY: -0.12,
    aoBase: 0.82,
    aoTip: 1.06,
  });
  pushQuad(rb, {
    offset: [0, 0.19, -0.01],
    pitch: 0.22,
    yaw: 0.14,
    roll: -1.04,
    zStart: -0.22,
    zEnd: 0.98,
    halfWBase: 0.64,
    halfWTip: 0.68,
    aoBase: 0.81,
    aoTip: 1.04,
  });
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, -0.22, 0.35), 0.72, 0.76);
}

/** HD Tuft spray cluster: 4 triangles (vs 8 in QHD/UHD). */
export function buildHdSprayGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  pushVCard(rb, {
    offset: [0, 0.05, 0],
    pitch: 0.08,
    zStart: -0.22,
    zEnd: 1.04,
    halfWBase: 0.75,
    halfWTip: 0.80,
    camberY: 0.37,
    tipDropY: -0.08,
    aoBase: 0.81,
    aoTip: 1.05,
  });
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, -0.16, 0.32), 0.68, 0.78);
}

/** HD Apical spire candle: 4 triangles (crossed pair, vs 6 in QHD/UHD). */
export function buildHdApicalGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  pushQuad(rb, {
    roll: 0.0,
    zStart: -0.15,
    zEnd: 1.04,
    halfWBase: 0.55,
    halfWTip: 0.40,
    aoBase: 0.85,
    aoTip: 1.05,
  });
  pushQuad(rb, {
    roll: Math.PI * 0.5,
    zStart: -0.15,
    zEnd: 1.04,
    halfWBase: 0.55,
    halfWTip: 0.40,
    aoBase: 0.85,
    aoTip: 1.05,
  });
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, 0, 0.28), 0.55, 0.72);
}

/** FHD Subdivided broad needle frond cluster: 8 triangles (vs 12 in QHD/UHD). */
export function buildFhdBroadFrondGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  pushVCard(rb, {
    offset: [0, -0.02, 0],
    pitch: -0.02,
    zStart: -0.24,
    zEnd: 1.13,
    halfWBase: 0.84,
    halfWTip: 0.90,
    camberY: 0.35,
    tipDropY: -0.13,
    aoBase: 0.81,
    aoTip: 1.05,
  });
  pushQuad(rb, {
    offset: [-0.06, 0.18, 0.0],
    pitch: 0.18,
    yaw: -0.34,
    roll: -1.0,
    zStart: -0.22,
    zEnd: 0.97,
    halfWBase: 0.65,
    halfWTip: 0.70,
    aoBase: 0.8,
    aoTip: 1.04,
  });
  pushQuad(rb, {
    offset: [0.06, 0.19, -0.02],
    pitch: 0.22,
    yaw: 0.32,
    roll: 1.0,
    zStart: -0.22,
    zEnd: 0.96,
    halfWBase: 0.65,
    halfWTip: 0.69,
    aoBase: 0.82,
    aoTip: 1.04,
  });
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, -0.20, 0.34), 0.70, 0.74);
}

/** FHD Subdivided tuft spray cluster: 6 triangles (vs 8 in QHD/UHD). */
export function buildFhdSprayGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  pushVCard(rb, {
    offset: [0, 0.02, 0],
    pitch: 0.06,
    zStart: -0.22,
    zEnd: 1.03,
    halfWBase: 0.71,
    halfWTip: 0.76,
    camberY: 0.31,
    tipDropY: -0.09,
    aoBase: 0.81,
    aoTip: 1.04,
  });
  pushQuad(rb, {
    offset: [0, 0.14, -0.01],
    pitch: 0.20,
    roll: 1.06,
    zStart: -0.20,
    zEnd: 0.94,
    halfWBase: 0.58,
    halfWTip: 0.62,
    aoBase: 0.8,
    aoTip: 1.03,
  });
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, -0.14, 0.30), 0.66, 0.74);
}

/** FHD Apical spire cluster: 6 triangles (3-vane star matching QHD tip silhouette). */
export function buildFhdApicalGeometry(): THREE.BufferGeometry {
  const rb = createRawBuilder();
  for (let k = 0; k < 3; k++) {
    pushQuad(rb, {
      roll: (k * Math.PI) / 3,
      zStart: -0.16,
      zEnd: 1.04,
      halfWBase: 0.52,
      halfWTip: 0.36,
      aoBase: 0.84,
      aoTip: 1.05,
    });
  }
  return finalizeDomeCardGeometry(rb, new THREE.Vector3(0, 0, 0.28), 0.52, 0.70);
}

// ============================================================================
// PLACEMENT COMPUTATION (SHARED BY RUNTIME & PURE NODE UNIT TESTS)
// ============================================================================

interface SdBranchClusterPlacement {
  bucket: 'hero' | 'wide' | 'compact';
  bladeCount: number;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  scale: THREE.Vector3;
  roll: number;
  crownT: number;
  azimuth: number;
}

function buildSdClusterPlacements(skeleton: TreeSkeleton): {
  branches: SdBranchClusterPlacement[];
  apicalPos: THREE.Vector3;
  apicalScale: THREE.Vector3;
  bladeMin: number;
  bladeMax: number;
  bladeAvg: number;
} {
  const placements: SdBranchClusterPlacement[] = [];
  let bladeMin = Infinity;
  let bladeMax = 0;
  let bladeSum = 0;

  for (let i = 0; i < skeleton.branches.length; i++) {
    const b = skeleton.branches[i];
    if (b.kind !== 'branch-primary') continue;
    const len = strandLength(b);
    if (len < 0.25) continue;

    const pStart = b.points[0];
    const pTip = b.points[b.points.length - 1];
    // Anchor cluster near inner branch (20% out from trunk centerline) spanning cleanly past branch tip
    const anchor = new THREE.Vector3().lerpVectors(pStart, pTip, 0.16);
    const dir = new THREE.Vector3().subVectors(pTip, anchor);
    const span = Math.max(0.45, dir.length());
    dir.normalize();
    // Gentle outward-conical poise for clean cartoon pine layering
    dir.y = clamp(dir.y * 0.82 + THREE.MathUtils.lerp(-0.10, 0.12, b.crownT), -0.34, 0.58);
    dir.normalize();

    const bucket: SdBranchClusterPlacement['bucket'] =
      len >= 3.05 ? 'hero' : len >= 1.75 ? 'wide' : 'compact';
    const bladeCount =
      bucket === 'hero'
        ? SD_HERO_BLADE_COUNT
        : bucket === 'wide'
          ? SD_WIDE_BLADE_COUNT
          : SD_COMPACT_BLADE_COUNT;

    bladeMin = Math.min(bladeMin, bladeCount);
    bladeMax = Math.max(bladeMax, bladeCount);
    bladeSum += bladeCount;

    // Generous cohesive 3D angular cartoon bough proportions — fuller vertical thickness, same conical silhouette
    const overhang = THREE.MathUtils.lerp(1.52, 0.82, b.crownT);
    const scaleZ = span + overhang;
    const scaleX = Math.max(1.72, scaleZ * THREE.MathUtils.lerp(1.06, 1.20, b.crownT));
    const scaleY = Math.max(1.65, THREE.MathUtils.lerp(3.25, 2.00, b.crownT));

    placements.push({
      bucket,
      bladeCount,
      position: anchor.add(new THREE.Vector3(0, THREE.MathUtils.lerp(0.14, 0.06, b.crownT), 0)),
      direction: dir,
      scale: new THREE.Vector3(scaleX, scaleY, scaleZ),
      roll: Math.sin(i * 2.31 + b.azimuth) * 0.16,
      crownT: b.crownT,
      azimuth: b.azimuth,
    });
  }

  // Pointed cartoon apical spire completely enclosing upper wooden leader up to spec.totalHeight
  const spireStartY = skeleton.spec.mainTrunkHeight - 1.15;
  const spireCenter = skeleton.trunk.sampleCenterAtY(Math.min(spireStartY, skeleton.spec.leaderTipY));
  const spireHeight = Math.max(2.6, skeleton.spec.totalHeight - spireStartY + 0.12);
  const spireRadius = 2.15;

  return {
    branches: placements,
    apicalPos: new THREE.Vector3(spireCenter.x, spireStartY, spireCenter.z),
    apicalScale: new THREE.Vector3(spireRadius, spireHeight, spireRadius),
    bladeMin: Number.isFinite(bladeMin) ? bladeMin : 0,
    bladeMax,
    bladeAvg: placements.length > 0 ? Number((bladeSum / placements.length).toFixed(2)) : 0,
  };
}

function selectHdFoliagePlacements(foliage: FoliagePlacement[]): Record<FoliageLayerKind, FoliagePlacement[]> {
  const out: Record<FoliageLayerKind, FoliagePlacement[]> = { broad: [], spray: [], apical: [] };
  let sprayIdx = 0;
  for (const f of foliage) {
    if (f.kind === 'broad' || f.kind === 'apical') {
      out[f.kind].push(f);
    } else {
      // Keep ~78% of sprays (all outer sunlit sprays + most inner heart veils) for smooth clean density
      if (f.radialT > 0.25 || sprayIdx % 3 !== 0) {
        out.spray.push(f);
      }
      sprayIdx++;
    }
  }
  return out;
}

/**
 * Pure zero-DOM metrics evaluator for Node unit tests & automated QA reports.
 * Builds actual SD, HD, and FHD BufferGeometries, verifies real triangle counts and buffer sizes,
 * then immediately disposes them.
 */
export function computePineLodMetricsPure(
  id: string,
  skeleton: TreeSkeleton,
  sourceCounts: {
    trunkTriangles: number;
    branchTriangles: number;
    foliageTriangles: number;
    foliageInstances: number;
    estimatedGeometryBytes: number;
  },
): PineLodMetricsReport {
  // SD
  const sdTrunk = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    6,
    8,
    'sd-cartoon',
  );
  const sdBranches = buildPineBranchesLodGeometry(skeleton.branches, 'SD');
  const sdHeroGeo = buildSdHeroBranchClusterGeometry();
  const sdWideGeo = buildSdWideBranchClusterGeometry();
  const sdCompactGeo = buildSdCompactBranchClusterGeometry();
  const sdApicalGeo = buildSdApicalSpireGeometry();
  const sdPlan = buildSdClusterPlacements(skeleton);

  const heroCount = sdPlan.branches.filter((b) => b.bucket === 'hero').length;
  const wideCount = sdPlan.branches.filter((b) => b.bucket === 'wide').length;
  const compactCount = sdPlan.branches.filter((b) => b.bucket === 'compact').length;
  const sdFoliageTris =
    heroCount * triCount(sdHeroGeo) +
    wideCount * triCount(sdWideGeo) +
    compactCount * triCount(sdCompactGeo) +
    triCount(sdApicalGeo);
  const sdDrawCalls =
    2 +
    (heroCount > 0 ? 1 : 0) +
    (wideCount > 0 ? 1 : 0) +
    (compactCount > 0 ? 1 : 0) +
    1;
  const sdBytes =
    computeGeometryStats(sdTrunk).estimatedBytes +
    computeGeometryStats(sdBranches).estimatedBytes +
    computeGeometryStats(sdHeroGeo).estimatedBytes +
    computeGeometryStats(sdWideGeo).estimatedBytes +
    computeGeometryStats(sdCompactGeo).estimatedBytes +
    computeGeometryStats(sdApicalGeo).estimatedBytes +
    (sdPlan.branches.length + 1) * 76; // 16 floats matrix + 3 floats color

  const sdMetrics: PineTierMetrics = {
    tier: 'SD',
    trunkTriangles: triCount(sdTrunk),
    branchTriangles: triCount(sdBranches),
    foliageTriangles: sdFoliageTris,
    totalTriangles: triCount(sdTrunk) + triCount(sdBranches) + sdFoliageTris,
    drawCalls: sdDrawCalls,
    foliageInstances: sdPlan.branches.length + 1,
    estimatedGeometryBytes: sdBytes,
    usesOriginalSource: false,
    sdBladesPerBranchMin: sdPlan.bladeMin,
    sdBladesPerBranchMax: sdPlan.bladeMax,
    sdBladesPerBranchAvg: sdPlan.bladeAvg,
  };

  sdTrunk.dispose();
  sdBranches.dispose();
  sdHeroGeo.dispose();
  sdWideGeo.dispose();
  sdCompactGeo.dispose();
  sdApicalGeo.dispose();

  // HD
  const hdTrunk = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    8,
    11,
    'textured',
  );
  const hdBranches = buildPineBranchesLodGeometry(skeleton.branches, 'HD');
  const hdBroad = buildHdBroadFrondGeometry();
  const hdSpray = buildHdSprayGeometry();
  const hdApical = buildHdApicalGeometry();
  const hdGrouped = selectHdFoliagePlacements(skeleton.foliage);
  const hdInstCount = hdGrouped.broad.length + hdGrouped.spray.length + hdGrouped.apical.length;
  const hdFoliageTris =
    hdGrouped.broad.length * triCount(hdBroad) +
    hdGrouped.spray.length * triCount(hdSpray) +
    hdGrouped.apical.length * triCount(hdApical);
  const hdBytes =
    computeGeometryStats(hdTrunk).estimatedBytes +
    computeGeometryStats(hdBranches).estimatedBytes +
    computeGeometryStats(hdBroad).estimatedBytes +
    computeGeometryStats(hdSpray).estimatedBytes +
    computeGeometryStats(hdApical).estimatedBytes +
    hdInstCount * 76;

  const hdMetrics: PineTierMetrics = {
    tier: 'HD',
    trunkTriangles: triCount(hdTrunk),
    branchTriangles: triCount(hdBranches),
    foliageTriangles: hdFoliageTris,
    totalTriangles: triCount(hdTrunk) + triCount(hdBranches) + hdFoliageTris,
    drawCalls: 5,
    foliageInstances: hdInstCount,
    estimatedGeometryBytes: hdBytes,
    usesOriginalSource: false,
    sdBladesPerBranchMin: 0,
    sdBladesPerBranchMax: 0,
    sdBladesPerBranchAvg: 0,
  };

  hdTrunk.dispose();
  hdBranches.dispose();
  hdBroad.dispose();
  hdSpray.dispose();
  hdApical.dispose();

  // FHD
  const fhdTrunk = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    10,
    13,
    'textured',
  );
  const fhdBranches = buildPineBranchesLodGeometry(skeleton.branches, 'FHD');
  const fhdBroad = buildFhdBroadFrondGeometry();
  const fhdSpray = buildFhdSprayGeometry();
  const fhdApical = buildFhdApicalGeometry();
  let bCount = 0;
  let sCount = 0;
  let aCount = 0;
  for (const f of skeleton.foliage) {
    if (f.kind === 'broad') bCount++;
    else if (f.kind === 'spray') sCount++;
    else aCount++;
  }
  const fhdFoliageTris =
    bCount * triCount(fhdBroad) + sCount * triCount(fhdSpray) + aCount * triCount(fhdApical);
  const fhdBytes =
    computeGeometryStats(fhdTrunk).estimatedBytes +
    computeGeometryStats(fhdBranches).estimatedBytes +
    computeGeometryStats(fhdBroad).estimatedBytes +
    computeGeometryStats(fhdSpray).estimatedBytes +
    computeGeometryStats(fhdApical).estimatedBytes +
    skeleton.foliage.length * 76;

  const fhdMetrics: PineTierMetrics = {
    tier: 'FHD',
    trunkTriangles: triCount(fhdTrunk),
    branchTriangles: triCount(fhdBranches),
    foliageTriangles: fhdFoliageTris,
    totalTriangles: triCount(fhdTrunk) + triCount(fhdBranches) + fhdFoliageTris,
    drawCalls: 5,
    foliageInstances: skeleton.foliage.length,
    estimatedGeometryBytes: fhdBytes,
    usesOriginalSource: false,
    sdBladesPerBranchMin: 0,
    sdBladesPerBranchMax: 0,
    sdBladesPerBranchAvg: 0,
  };

  fhdTrunk.dispose();
  fhdBranches.dispose();
  fhdBroad.dispose();
  fhdSpray.dispose();
  fhdApical.dispose();

  const sourceTotal =
    sourceCounts.trunkTriangles + sourceCounts.branchTriangles + sourceCounts.foliageTriangles;

  const qhdMetrics: PineTierMetrics = {
    tier: 'QHD',
    trunkTriangles: sourceCounts.trunkTriangles,
    branchTriangles: sourceCounts.branchTriangles,
    foliageTriangles: sourceCounts.foliageTriangles,
    totalTriangles: sourceTotal,
    drawCalls: 5,
    foliageInstances: sourceCounts.foliageInstances,
    estimatedGeometryBytes: sourceCounts.estimatedGeometryBytes,
    usesOriginalSource: true,
    sdBladesPerBranchMin: 0,
    sdBladesPerBranchMax: 0,
    sdBladesPerBranchAvg: 0,
  };

  const uhdMetrics: PineTierMetrics = { ...qhdMetrics, tier: 'UHD' };

  return {
    id,
    tiers: {
      SD: sdMetrics,
      HD: hdMetrics,
      FHD: fhdMetrics,
      QHD: qhdMetrics,
      UHD: uhdMetrics,
    },
  };
}

// ============================================================================
// SHARED PROCEDURAL STYLIZED TEXTURES & MATERIALS FOR SD & HD (CREATED ONCE!)
// ============================================================================

function buildSobelNormalCanvas(heightCanvas: HTMLCanvasElement, strength: number, tileable: boolean): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d')!;
  const dstImg = outCtx.createImageData(w, h);
  const dst = dstImg.data;

  const sample = (x: number, y: number) => {
    const sx = tileable ? ((x % w) + w) % w : clamp(x, 0, w - 1);
    const sy = tileable ? ((y % h) + h) % h : clamp(y, 0, h - 1);
    return src[(sy * w + sx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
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
      const invLen = 1 / Math.hypot(dx, dy, 1);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(dstImg, 0, 0);
  return out;
}

/**
 * Generates crisp, smooth, painterly stylized HD pine frond textures (512x512).
 * Features grouped sweeping conifer leaf lobes, clean drawn surface rib/vein lines,
 * and subtle serrated tip separation — visibly cleaner/smoother than QHD's fine needles,
 * yet clearly richer and more natural than SD's flat angular cartoon polygons.
 */
function createHdStylizedFrondTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const ctx = colCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = '#000000';
  hCtx.fillRect(0, 0, size, size);

  const drawLobe = (
    cx: number,
    cy: number,
    angle: number,
    len: number,
    width: number,
    bright: number,
    ribAlpha: number,
  ) => {
    const drawShape = (target: CanvasRenderingContext2D) => {
      target.save();
      target.translate(cx, cy);
      target.rotate(angle);
      target.beginPath();
      target.moveTo(0, 0);
      // Clean sweeping stylized pine frond lobe with subtle angular edge steps
      target.quadraticCurveTo(-width * 0.56, -len * 0.24, -width * 0.50, -len * 0.44);
      target.lineTo(-width * 0.64, -len * 0.54);
      target.lineTo(-width * 0.38, -len * 0.68);
      target.lineTo(-width * 0.44, -len * 0.78);
      target.lineTo(-width * 0.18, -len * 0.89);
      target.lineTo(0, -len);
      target.lineTo(width * 0.18, -len * 0.89);
      target.lineTo(width * 0.44, -len * 0.78);
      target.lineTo(width * 0.38, -len * 0.68);
      target.lineTo(width * 0.64, -len * 0.54);
      target.lineTo(width * 0.50, -len * 0.44);
      target.quadraticCurveTo(width * 0.56, -len * 0.24, 0, 0);
      target.closePath();
    };

    // Bright-normalized albedo so instance colors control natural pine green hue accurately
    drawShape(ctx);
    const grad = ctx.createLinearGradient(0, 0, 0, -len);
    const b0 = Math.round(clamp(bright * 182, 110, 245));
    const b1 = Math.round(clamp(bright * 224, 150, 252));
    const b2 = Math.round(clamp(bright * 250, 175, 255));
    grad.addColorStop(0.0, `rgb(${Math.round(b0 * 0.80)}, ${b0}, ${Math.round(b0 * 0.74)})`);
    grad.addColorStop(0.55, `rgb(${Math.round(b1 * 0.85)}, ${b1}, ${Math.round(b1 * 0.78)})`);
    grad.addColorStop(1.0, `rgb(${Math.round(b2 * 0.90)}, ${b2}, ${Math.round(b2 * 0.80)})`);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle crisp foliage surface rib lines & chevron leaf lines (requested HD detail!)
    ctx.strokeStyle = `rgba(68, 114, 62, ${ribAlpha * 0.52})`;
    ctx.lineWidth = Math.max(1.8, width * 0.055);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -len * 0.04);
    ctx.lineTo(0, -len * 0.88);
    ctx.stroke();

    ctx.strokeStyle = `rgba(236, 255, 224, ${ribAlpha * 0.34})`;
    ctx.lineWidth = Math.max(1.4, width * 0.036);
    for (let s = 1; s <= 4; s++) {
      const f = s / 5.2;
      const y0 = -len * (0.14 + f * 0.68);
      const y1 = y0 - len * 0.14;
      const wx = width * (0.46 - f * 0.18);
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(-wx, y1);
      ctx.moveTo(0, y0);
      ctx.lineTo(wx, y1);
      ctx.stroke();
    }
    ctx.restore();

    // Soft pillow height for clean smooth Sobel normal shading
    drawShape(hCtx);
    const hGrad = hCtx.createLinearGradient(-width * 0.5, 0, width * 0.5, 0);
    hGrad.addColorStop(0.0, 'rgb(110,110,110)');
    hGrad.addColorStop(0.5, 'rgb(232,232,232)');
    hGrad.addColorStop(1.0, 'rgb(110,110,110)');
    hCtx.fillStyle = hGrad;
    hCtx.fill();
    hCtx.restore();
  };

  // Back shadow foliage lobes forming lush sweeping fan silhouette (UV bottom=0 -> top=1)
  const backLobes: [number, number, number, number, number, number][] = [
    [256, 468, -1.10, 214, 122, 0.78],
    [256, 468, 1.10, 214, 122, 0.78],
    [256, 412, -0.84, 242, 128, 0.84],
    [256, 412, 0.84, 242, 128, 0.84],
    [256, 336, -0.62, 236, 124, 0.90],
    [256, 336, 0.62, 236, 124, 0.90],
    [256, 250, -0.40, 210, 112, 0.95],
    [256, 250, 0.40, 210, 112, 0.95],
  ];
  for (const [x, y, a, l, w, br] of backLobes) {
    drawLobe(x, y, a, l, w, br, 0.72);
  }

  // Mid foreground layered stylized sprays with crisp rib lines
  const frontLobes: [number, number, number, number, number, number][] = [
    [256, 444, -0.66, 216, 112, 0.92],
    [256, 444, 0.66, 216, 112, 0.92],
    [256, 366, -0.44, 222, 110, 0.97],
    [256, 366, 0.44, 222, 110, 0.97],
    [256, 286, -0.24, 206, 102, 1.01],
    [256, 286, 0.24, 206, 102, 1.01],
    [256, 232, 0.0, 208, 106, 1.04],
  ];
  for (const [x, y, a, l, w, br] of frontLobes) {
    drawLobe(x, y, a, l, w, br, 0.90);
  }

  // Subtle dark woody twig centerline at base of fan
  ctx.strokeStyle = 'rgba(92, 66, 46, 0.72)';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 492);
  ctx.lineTo(256, 235);
  ctx.stroke();

  // Smooth matte-waxy roughness map
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = 'rgb(198,198,198)'; // ~0.78 natural matte stylized foliage
  rCtx.fillRect(0, 0, size, size);

  const nCanvas = buildSobelNormalCanvas(hCanvas, 2.2, false);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = Math.min(2, maxAnisotropy);
  map.needsUpdate = true;

  const normal = new THREE.CanvasTexture(nCanvas);
  normal.wrapS = THREE.ClampToEdgeWrapping;
  normal.wrapT = THREE.ClampToEdgeWrapping;
  normal.anisotropy = Math.min(2, maxAnisotropy);
  normal.needsUpdate = true;

  const roughness = new THREE.CanvasTexture(rCanvas);
  roughness.wrapS = THREE.ClampToEdgeWrapping;
  roughness.wrapT = THREE.ClampToEdgeWrapping;
  roughness.anisotropy = Math.min(2, maxAnisotropy);
  roughness.needsUpdate = true;

  return { map, normal, roughness };
}

/**
 * Generates clean, smooth painterly stylized tileable pine bark textures (512x512) for HD.
 */
function createHdStylizedBarkTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const ctx = colCanvas.getContext('2d')!;

  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;

  ctx.fillStyle = '#6c4932';
  ctx.fillRect(0, 0, size, size);
  hCtx.fillStyle = 'rgb(145,145,145)';
  hCtx.fillRect(0, 0, size, size);

  // Broad smooth vertical stylized pine bark plates with crisp dark-brown furrow lines
  const plates = 14;
  for (let i = 0; i < plates; i++) {
    const x = (i / plates) * size;
    const pw = (size / plates) * (0.76 + ((i * 37) % 10) * 0.025);
    const shade = 0.88 + ((i * 53) % 9) * 0.03;
    const r = Math.round(122 * shade);
    const g = Math.round(84 * shade);
    const b = Math.round(58 * shade);

    const drawBand = (ox: number) => {
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x + ox, 0, pw, size);
      // Soft vertical fissure
      ctx.fillStyle = '#3b2517';
      ctx.fillRect(x + ox - 3, 0, 5, size);
      // Soft highlight ridge
      ctx.fillStyle = 'rgba(182, 134, 96, 0.22)';
      ctx.fillRect(x + ox + pw * 0.28, 0, pw * 0.34, size);

      hCtx.fillStyle = 'rgb(192,192,192)';
      hCtx.fillRect(x + ox + 2, 0, pw - 4, size);
      hCtx.fillStyle = 'rgb(52,52,52)';
      hCtx.fillRect(x + ox - 3, 0, 6, size);
    };
    drawBand(0);
    if (x + pw > size) drawBand(-size);

    // Subtle horizontal plate breaks (staggered)
    for (let k = 0; k < 4; k++) {
      const y = ((i * 113 + k * 136) % size);
      ctx.fillStyle = 'rgba(54, 34, 21, 0.55)';
      ctx.fillRect(x, y, pw, 4);
      hCtx.fillStyle = 'rgb(84,84,84)';
      hCtx.fillRect(x, y, pw, 5);
    }
  }

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = 'rgb(228,228,228)'; // ~0.89 matte natural pine bark
  rCtx.fillRect(0, 0, size, size);

  const nCanvas = buildSobelNormalCanvas(hCanvas, 2.4, true);

  const makeTex = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(2, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: makeTex(colCanvas, true),
    normal: makeTex(nCanvas, false),
    roughness: makeTex(rCanvas, false),
  };
}

/**
 * Creates shared SD & HD stylized materials ONCE across all five Pine Trees
 * to keep VRAM and draw-call state switches minimal on low-end Android devices.
 */
export function createSharedPineLodMaterials(maxAnisotropy: number): SharedPineLodMaterials {
  // SD — Crisp, smooth, flat-shaded opaque cartoon materials (zero blur, zero pixelation, zero alpha overdraw!)
  const sdBark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
    envMapIntensity: 0.18,
  });

  const sdFoliage = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    // Subtle healthy forest-pine ambient fill lifts harsh shadow undersides while keeping crisp 3D facet contrast
    emissive: new THREE.Color('#0f3119'),
    emissiveIntensity: 0.24,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.16,
  });

  // HD — Clean smooth stylized-natural PBR materials with drawn leaf rib lines
  const hdBarkTex = createHdStylizedBarkTextures(maxAnisotropy);
  const hdFrondTex = createHdStylizedFrondTextures(maxAnisotropy);

  const hdBark = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hdBarkTex.map,
    normalMap: hdBarkTex.normal,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: hdBarkTex.roughness,
    roughness: 1.0,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.26,
  });

  const hdFrond = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hdFrondTex.map,
    normalMap: hdFrondTex.normal,
    normalScale: new THREE.Vector2(0.30, 0.30),
    roughnessMap: hdFrondTex.roughness,
    roughness: 1.0,
    metalness: 0.0,
    alphaTest: 0.46,
    side: THREE.DoubleSide,
    vertexColors: true,
    envMapIntensity: 0.16,
  });

  // Dynamic live SSS & HDR highlight boost uniforms on HD stylized foliage (zero recompile)
  const hdUniforms = {
    uSunDir: { value: new THREE.Vector3(30, 52, 26).normalize() },
    uSssColor: { value: new THREE.Color('#72b84c') },
    uSssStrength: { value: 0.28 },
    uHdrBoost: { value: 0.0 },
  };
  hdFrond.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = hdUniforms.uSunDir;
    shader.uniforms.uSssColor = hdUniforms.uSssColor;
    shader.uniforms.uSssStrength = hdUniforms.uSssStrength;
    shader.uniforms.uHdrBoost = hdUniforms.uHdrBoost;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vPineWorldPos;`)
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
        if (uSssStrength > 0.001 || uHdrBoost > 0.001) {
          vec3 pineViewDir = normalize(cameraPosition - vPineWorldPos);
          vec3 pineViewSun = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
          vec3 pineNorm = normalize(vNormal);
          float ndl = dot(pineNorm, pineViewSun);
          float backScatter = pow(clamp(dot(-uSunDir, pineViewDir), 0.0, 1.0), 2.8);
          float heightExposure = smoothstep(10.5, 34.0, vPineWorldPos.y);
          float exposureMask = 0.50 + 0.50 * heightExposure;
          float wrapLight = clamp((ndl + 0.52) / 1.52, 0.0, 1.0);
          float thinTrans = clamp(-ndl, 0.0, 1.0) * 0.22;
          reflectedLight.directDiffuse += diffuseColor.rgb * uSssColor * (backScatter * 0.42 + wrapLight * 0.22 + thinTrans) * exposureMask * uSssStrength;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.11, 0.28, 0.10) * exposureMask * max(min(uSssStrength * 1.4, 0.72), 0.34);
          float sunRim = pow(clamp(ndl, 0.0, 1.0), 2.4) * (0.35 + 0.65 * heightExposure);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.76, 1.08, 0.42) * sunRim * uHdrBoost;
        }`,
      );
  };
  hdFrond.customProgramCacheKey = () => 'wildrise-hd-pine-sss-v2';

  // 6 shared 512x512 RGBA textures * 4 bytes * 1.333 mip chain ≈ 8.4 MB total across ALL trees
  const estimatedTextureBytes = Math.round(6 * 512 * 512 * 4 * 1.333);

  return {
    sdBark,
    sdFoliage,
    hdBark,
    hdFrond,
    hdTextures: {
      barkMap: hdBarkTex.map,
      barkNormal: hdBarkTex.normal,
      barkRoughness: hdBarkTex.roughness,
      frondMap: hdFrondTex.map,
      frondNormal: hdFrondTex.normal,
      frondRoughness: hdFrondTex.roughness,
    },
    estimatedTextureBytes,
    setHdFoliageShaderParams: (sssStrength: number, hdrBoost: number) => {
      hdUniforms.uSssStrength.value = sssStrength;
      hdUniforms.uHdrBoost.value = hdrBoost;
    },
    dispose: () => {
      sdBark.dispose();
      sdFoliage.dispose();
      hdBark.dispose();
      hdFrond.dispose();
      hdBarkTex.map.dispose();
      hdBarkTex.normal.dispose();
      hdBarkTex.roughness.dispose();
      hdFrondTex.map.dispose();
      hdFrondTex.normal.dispose();
      hdFrondTex.roughness.dispose();
    },
  };
}

// ============================================================================
// RUNTIME 5-TIER PINE LOD ASSET BUILDER
// ============================================================================

export function buildPineLodAsset(
  id: string,
  label: string,
  source: BuiltPineTree,
  skeleton: TreeSkeleton,
  sharedMats: SharedPineLodMaterials,
): PineLodAsset {
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const rootGroup = new THREE.Group();
  rootGroup.name = `${label}_LodRoot`;

  // Preserve exact ground-seating shift applied to source tree
  const baseShiftY = source.group.position.y;
  source.group.position.set(0, baseShiftY, 0);
  rootGroup.add(source.group);

  const _mat = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _col = new THREE.Color();
  const _up = new THREE.Vector3(0, 1, 0);

  // ---------------- SD TIER (CLEAN ANGULAR CARTOON) ----------------
  const sdGroup = new THREE.Group();
  sdGroup.name = `${label}_LOD_SD`;
  sdGroup.position.y = baseShiftY;
  sdGroup.visible = false;

  const sdTrunkGeo = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    6,
    8,
    'sd-cartoon',
  );
  const sdBranchesGeo = buildPineBranchesLodGeometry(skeleton.branches, 'SD');
  const sdHeroGeo = buildSdHeroBranchClusterGeometry();
  const sdWideGeo = buildSdWideBranchClusterGeometry();
  const sdCompactGeo = buildSdCompactBranchClusterGeometry();
  const sdApicalGeo = buildSdApicalSpireGeometry();
  ownedGeometries.push(sdTrunkGeo, sdBranchesGeo, sdHeroGeo, sdWideGeo, sdCompactGeo, sdApicalGeo);

  const sdTrunkMesh = new THREE.Mesh(sdTrunkGeo, sharedMats.sdBark);
  sdTrunkMesh.name = 'PineTrunk_SD';
  const sdBranchesMesh = new THREE.Mesh(sdBranchesGeo, sharedMats.sdBark);
  sdBranchesMesh.name = 'PineBranches_SD';
  sdGroup.add(sdTrunkMesh, sdBranchesMesh);

  const sdPlan = buildSdClusterPlacements(skeleton);
  const sdFoliageMeshes: THREE.InstancedMesh[] = [];
  let sdFoliageTris = 0;

  const sdBuckets: {
    key: 'hero' | 'wide' | 'compact';
    name: string;
    geo: THREE.BufferGeometry;
  }[] = [
    { key: 'hero', name: 'FoliageAngularHero_SD', geo: sdHeroGeo },
    { key: 'wide', name: 'FoliageAngularWide_SD', geo: sdWideGeo },
    { key: 'compact', name: 'FoliageAngularCompact_SD', geo: sdCompactGeo },
  ];

  for (const b of sdBuckets) {
    const list = sdPlan.branches.filter((p) => p.bucket === b.key);
    if (list.length === 0) continue;
    const inst = new THREE.InstancedMesh(b.geo, sharedMats.sdFoliage, list.length);
    inst.name = b.name;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      buildBasisQuat(p.direction, _up, p.roll, _quat);
      _mat.compose(p.position, _quat, p.scale);
      inst.setMatrixAt(i, _mat);
      inst.setColorAt(i, computeSdBranchClusterColor(p.crownT, p.azimuth, p.bucket === 'compact', _col));
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    sdGroup.add(inst);
    sdFoliageMeshes.push(inst);
    sdFoliageTris += triCount(b.geo) * list.length;
  }

  // Apical angular cartoon spire
  const sdApicalInst = new THREE.InstancedMesh(sdApicalGeo, sharedMats.sdFoliage, 1);
  sdApicalInst.name = 'FoliageAngularApical_SD';
  _quat.setFromAxisAngle(_up, (skeleton.spec.seed % 628) * 0.01);
  _mat.compose(sdPlan.apicalPos, _quat, sdPlan.apicalScale);
  sdApicalInst.setMatrixAt(0, _mat);
  sdApicalInst.setColorAt(0, new THREE.Color('#3b7f3d'));
  sdApicalInst.instanceMatrix.needsUpdate = true;
  if (sdApicalInst.instanceColor) sdApicalInst.instanceColor.needsUpdate = true;
  sdApicalInst.computeBoundingBox();
  sdApicalInst.computeBoundingSphere();
  sdGroup.add(sdApicalInst);
  sdFoliageMeshes.push(sdApicalInst);
  sdFoliageTris += triCount(sdApicalGeo);

  rootGroup.add(sdGroup);

  const sdBytes =
    computeGeometryStats(sdTrunkGeo).estimatedBytes +
    computeGeometryStats(sdBranchesGeo).estimatedBytes +
    computeGeometryStats(sdHeroGeo).estimatedBytes +
    computeGeometryStats(sdWideGeo).estimatedBytes +
    computeGeometryStats(sdCompactGeo).estimatedBytes +
    computeGeometryStats(sdApicalGeo).estimatedBytes +
    (sdPlan.branches.length + 1) * 76;

  const sdTier: PineLodTierMeshes = {
    group: sdGroup,
    trunk: sdTrunkMesh,
    branches: sdBranchesMesh,
    foliage: sdFoliageMeshes,
    metrics: {
      tier: 'SD',
      trunkTriangles: triCount(sdTrunkGeo),
      branchTriangles: triCount(sdBranchesGeo),
      foliageTriangles: sdFoliageTris,
      totalTriangles: triCount(sdTrunkGeo) + triCount(sdBranchesGeo) + sdFoliageTris,
      drawCalls: 2 + sdFoliageMeshes.length,
      foliageInstances: sdPlan.branches.length + 1,
      estimatedGeometryBytes: sdBytes,
      usesOriginalSource: false,
      sdBladesPerBranchMin: sdPlan.bladeMin,
      sdBladesPerBranchMax: sdPlan.bladeMax,
      sdBladesPerBranchAvg: sdPlan.bladeAvg,
    },
  };

  // ---------------- HD TIER (SMOOTH STYLIZED-NATURAL) ----------------
  const hdGroup = new THREE.Group();
  hdGroup.name = `${label}_LOD_HD`;
  hdGroup.position.y = baseShiftY;
  hdGroup.visible = false;

  const hdTrunkGeo = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    8,
    11,
    'textured',
  );
  const hdBranchesGeo = buildPineBranchesLodGeometry(skeleton.branches, 'HD');
  const hdBroadGeo = buildHdBroadFrondGeometry();
  const hdSprayGeo = buildHdSprayGeometry();
  const hdApicalGeo = buildHdApicalGeometry();
  ownedGeometries.push(hdTrunkGeo, hdBranchesGeo, hdBroadGeo, hdSprayGeo, hdApicalGeo);

  const hdTrunkMesh = new THREE.Mesh(hdTrunkGeo, sharedMats.hdBark);
  hdTrunkMesh.name = 'PineTrunk_HD';
  const hdBranchesMesh = new THREE.Mesh(hdBranchesGeo, sharedMats.hdBark);
  hdBranchesMesh.name = 'PineBranches_HD';
  hdGroup.add(hdTrunkMesh, hdBranchesMesh);

  const hdGrouped = selectHdFoliagePlacements(skeleton.foliage);
  const hdFoliageMeshes: THREE.InstancedMesh[] = [];
  let hdFoliageTris = 0;
  let hdInstTotal = 0;

  const hdLayers: { kind: FoliageLayerKind; name: string; geo: THREE.BufferGeometry; boost: number }[] = [
    { kind: 'broad', name: 'FoliageStylizedBroad_HD', geo: hdBroadGeo, boost: 1.10 },
    { kind: 'spray', name: 'FoliageStylizedSpray_HD', geo: hdSprayGeo, boost: 1.12 },
    { kind: 'apical', name: 'FoliageStylizedApical_HD', geo: hdApicalGeo, boost: 1.06 },
  ];
  const _scaled = new THREE.Vector3();

  for (const layer of hdLayers) {
    const items = hdGrouped[layer.kind];
    if (items.length === 0) continue;
    const inst = new THREE.InstancedMesh(layer.geo, sharedMats.hdFrond, items.length);
    inst.name = layer.name;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      buildBasisQuat(p.direction, p.up, p.roll, _quat);
      _scaled.copy(p.scale).multiplyScalar(layer.boost);
      _mat.compose(p.position, _quat, _scaled);
      inst.setMatrixAt(i, _mat);
      // Keep HD smooth stylized green value consistent with FHD/QHD/UHD foliage
      computeFoliageInstanceColor(p, _col).multiplyScalar(1.07);
      inst.setColorAt(i, _col);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    hdGroup.add(inst);
    hdFoliageMeshes.push(inst);
    hdFoliageTris += triCount(layer.geo) * items.length;
    hdInstTotal += items.length;
  }

  rootGroup.add(hdGroup);

  const hdBytes =
    computeGeometryStats(hdTrunkGeo).estimatedBytes +
    computeGeometryStats(hdBranchesGeo).estimatedBytes +
    computeGeometryStats(hdBroadGeo).estimatedBytes +
    computeGeometryStats(hdSprayGeo).estimatedBytes +
    computeGeometryStats(hdApicalGeo).estimatedBytes +
    hdInstTotal * 76;

  const hdTier: PineLodTierMeshes = {
    group: hdGroup,
    trunk: hdTrunkMesh,
    branches: hdBranchesMesh,
    foliage: hdFoliageMeshes,
    metrics: {
      tier: 'HD',
      trunkTriangles: triCount(hdTrunkGeo),
      branchTriangles: triCount(hdBranchesGeo),
      foliageTriangles: hdFoliageTris,
      totalTriangles: triCount(hdTrunkGeo) + triCount(hdBranchesGeo) + hdFoliageTris,
      drawCalls: 2 + hdFoliageMeshes.length,
      foliageInstances: hdInstTotal,
      estimatedGeometryBytes: hdBytes,
      usesOriginalSource: false,
      sdBladesPerBranchMin: 0,
      sdBladesPerBranchMax: 0,
      sdBladesPerBranchAvg: 0,
    },
  };

  // ---------------- FHD TIER (SUBDIVIDED NATURAL STYLIZED) ----------------
  const fhdGroup = new THREE.Group();
  fhdGroup.name = `${label}_LOD_FHD`;
  fhdGroup.position.y = baseShiftY;
  fhdGroup.visible = false;

  const fhdTrunkGeo = buildPineTrunkLodGeometry(
    skeleton.trunk,
    skeleton.spec.baseY,
    skeleton.spec.crownBaseY,
    10,
    13,
    'textured',
  );
  const fhdBranchesGeo = buildPineBranchesLodGeometry(skeleton.branches, 'FHD');
  const fhdBroadGeo = buildFhdBroadFrondGeometry();
  const fhdSprayGeo = buildFhdSprayGeometry();
  const fhdApicalGeo = buildFhdApicalGeometry();
  ownedGeometries.push(fhdTrunkGeo, fhdBranchesGeo, fhdBroadGeo, fhdSprayGeo, fhdApicalGeo);

  // Reuses original individual-needle PBR materials from source tree (zero extra texture VRAM!)
  const fhdTrunkMesh = new THREE.Mesh(fhdTrunkGeo, source.materials.bark);
  fhdTrunkMesh.name = 'PineTrunk_FHD';
  const fhdBranchesMesh = new THREE.Mesh(fhdBranchesGeo, source.materials.bark);
  fhdBranchesMesh.name = 'PineBranches_FHD';
  fhdGroup.add(fhdTrunkMesh, fhdBranchesMesh);

  const fhdGrouped: Record<FoliageLayerKind, FoliagePlacement[]> = {
    broad: [],
    spray: [],
    apical: [],
  };
  for (const f of skeleton.foliage) fhdGrouped[f.kind].push(f);

  const fhdFoliageMeshes: THREE.InstancedMesh[] = [];
  let fhdFoliageTris = 0;
  let fhdInstTotal = 0;

  const fhdLayers: { kind: FoliageLayerKind; name: string; geo: THREE.BufferGeometry; boost: number }[] = [
    { kind: 'broad', name: 'FoliageSubdivBroad_FHD', geo: fhdBroadGeo, boost: 1.06 },
    { kind: 'spray', name: 'FoliageSubdivSpray_FHD', geo: fhdSprayGeo, boost: 1.07 },
    { kind: 'apical', name: 'FoliageSubdivApical_FHD', geo: fhdApicalGeo, boost: 1.04 },
  ];

  for (const layer of fhdLayers) {
    const items = fhdGrouped[layer.kind];
    if (items.length === 0) continue;
    const inst = new THREE.InstancedMesh(layer.geo, source.materials.frond, items.length);
    inst.name = layer.name;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      buildBasisQuat(p.direction, p.up, p.roll, _quat);
      _scaled.copy(p.scale).multiplyScalar(layer.boost);
      _mat.compose(p.position, _quat, _scaled);
      inst.setMatrixAt(i, _mat);
      inst.setColorAt(i, computeFoliageInstanceColor(p, _col));
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    fhdGroup.add(inst);
    fhdFoliageMeshes.push(inst);
    fhdFoliageTris += triCount(layer.geo) * items.length;
    fhdInstTotal += items.length;
  }

  rootGroup.add(fhdGroup);

  const fhdBytes =
    computeGeometryStats(fhdTrunkGeo).estimatedBytes +
    computeGeometryStats(fhdBranchesGeo).estimatedBytes +
    computeGeometryStats(fhdBroadGeo).estimatedBytes +
    computeGeometryStats(fhdSprayGeo).estimatedBytes +
    computeGeometryStats(fhdApicalGeo).estimatedBytes +
    fhdInstTotal * 76;

  const fhdTier: PineLodTierMeshes = {
    group: fhdGroup,
    trunk: fhdTrunkMesh,
    branches: fhdBranchesMesh,
    foliage: fhdFoliageMeshes,
    metrics: {
      tier: 'FHD',
      trunkTriangles: triCount(fhdTrunkGeo),
      branchTriangles: triCount(fhdBranchesGeo),
      foliageTriangles: fhdFoliageTris,
      totalTriangles: triCount(fhdTrunkGeo) + triCount(fhdBranchesGeo) + fhdFoliageTris,
      drawCalls: 2 + fhdFoliageMeshes.length,
      foliageInstances: fhdInstTotal,
      estimatedGeometryBytes: fhdBytes,
      usesOriginalSource: false,
      sdBladesPerBranchMin: 0,
      sdBladesPerBranchMax: 0,
      sdBladesPerBranchAvg: 0,
    },
  };

  // ---------------- QHD & UHD TIERS (EXACT UNTOUCHED SOURCE VERBATIM!) ----------------
  const srcTrunkTris = triCount(source.meshes.trunk.geometry);
  const srcBranchTris = triCount(source.meshes.branches.geometry);
  let srcFolTris = 0;
  let srcFolInst = 0;
  let srcBytes =
    computeGeometryStats(source.meshes.trunk.geometry).estimatedBytes +
    computeGeometryStats(source.meshes.branches.geometry).estimatedBytes;
  for (const fm of source.meshes.foliage) {
    srcFolTris += triCount(fm.geometry) * fm.count;
    srcFolInst += fm.count;
    srcBytes += computeGeometryStats(fm.geometry).estimatedBytes + fm.count * 76;
  }

  const qhdTier: PineLodTierMeshes = {
    group: source.group,
    trunk: source.meshes.trunk,
    branches: source.meshes.branches,
    foliage: source.meshes.foliage,
    metrics: {
      tier: 'QHD',
      trunkTriangles: srcTrunkTris,
      branchTriangles: srcBranchTris,
      foliageTriangles: srcFolTris,
      totalTriangles: srcTrunkTris + srcBranchTris + srcFolTris,
      drawCalls: source.drawCalls,
      foliageInstances: srcFolInst,
      estimatedGeometryBytes: srcBytes,
      usesOriginalSource: true,
      sdBladesPerBranchMin: 0,
      sdBladesPerBranchMax: 0,
      sdBladesPerBranchAvg: 0,
    },
  };

  const uhdTier: PineLodTierMeshes = {
    ...qhdTier,
    metrics: { ...qhdTier.metrics, tier: 'UHD' },
  };

  const tiers: Record<GraphicsPresetId, PineLodTierMeshes> = {
    SD: sdTier,
    HD: hdTier,
    FHD: fhdTier,
    QHD: qhdTier,
    UHD: uhdTier,
  };

  const asset: PineLodAsset = {
    id,
    label,
    rootGroup,
    source,
    tiers,
    activeTier: 'HD',
    allGeometryUuids: [...source.geometryUuids, ...ownedGeometries.map((g) => g.uuid)],
    extraLodGeometryBytes: sdBytes + hdBytes + fhdBytes,
    sourceGeometryBytes: srcBytes,
    setActiveTier: (tier: GraphicsPresetId) => {
      asset.activeTier = tier;
      sdGroup.visible = tier === 'SD';
      hdGroup.visible = tier === 'HD';
      fhdGroup.visible = tier === 'FHD';
      source.group.visible = tier === 'QHD' || tier === 'UHD';
    },
    dispose: () => {
      for (const g of ownedGeometries) g.dispose();
      source.dispose();
    },
  };

  // Start cleanly at default HD tier
  asset.setActiveTier('HD');
  return asset;
}
