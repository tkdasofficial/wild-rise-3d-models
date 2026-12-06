/**
 * WILD RISE — Reusable, Asset-Specific Geometry LOD Pipeline.
 *
 * Provides visual-quality-driven geometry simplification & clustering strategies
 * tailored to each open-world asset category:
 *   - tree        (Pine Trees, future conifers/broadleaves — preserves trunk & silhouette)
 *   - vegetation  (Coconut Palms, bushes, shrubs, grass, plants — clusters leaves/fronds)
 *   - rock        (Rocks, stones, cliffs — preserves silhouette hull, crisp faceted SD/HD)
 *   - building    (Architectural structures, bridges — preserves sharp corners & planar creases)
 *   - vehicle     (Vehicles & parts — preserves chassis, wheels & cabin silhouette)
 *   - terrain     (Chunked landscape grids — stride decimation with locked chunk borders)
 *   - prop        (Roads, signs, environmental props — balanced UV-preserving clustering)
 *
 * QHD and UHD ALWAYS return the untouched highest-quality source geometry (zero degradation).
 */
import * as THREE from 'three';
import { GRAPHICS_PRESETS, type GraphicsPresetId } from './qualityConfig';

export type AssetCategory =
  | 'tree'
  | 'vegetation'
  | 'rock'
  | 'building'
  | 'vehicle'
  | 'terrain'
  | 'prop';

export interface GeometryStats {
  triangles: number;
  vertices: number;
  estimatedBytes: number;
  hasNormals: boolean;
  hasUvs: boolean;
  hasColors: boolean;
  boundingRadius: number;
}

export interface VertexClusterOptions {
  /** Spatial grid cell size relative to bounding-box diagonal (e.g., 0.05 = 5% of diagonal). */
  cellRatio: number;
  /** Lock vertices on outer bounding-box extremes to preserve recognizable silhouettes. */
  preserveSilhouette?: boolean;
  /** Lock X/Z outer perimeter vertices (prevents T-junction cracks on adjacent terrain chunks). */
  lockPerimeterXZ?: boolean;
  /** Split normal quantization buckets to preserve sharp architectural/hard edges. */
  preserveHardEdges?: boolean;
  /** Generate flat faceted normals (clean cartoon look for SD rocks/props/foliage). */
  flatNormals?: boolean;
  /** Quantize UV islands in key so distinct UV seams never stretch across textures. */
  preserveUvSeams?: boolean;
}

/**
 * Measures exact triangle/vertex counts and estimated GPU buffer byte footprint.
 */
export function computeGeometryStats(geo: THREE.BufferGeometry): GeometryStats {
  const pos = geo.getAttribute('position');
  const vertices = pos ? pos.count : 0;
  const triangles = geo.index ? Math.floor(geo.index.count / 3) : Math.floor(vertices / 3);

  let estimatedBytes = 0;
  for (const attr of Object.values(geo.attributes)) {
    if (attr && 'array' in attr && attr.array) {
      estimatedBytes += (attr.array as ArrayBufferView).byteLength;
    }
  }
  if (geo.index?.array) {
    estimatedBytes += (geo.index.array as ArrayBufferView).byteLength;
  }

  if (!geo.boundingSphere) geo.computeBoundingSphere();

  return {
    triangles,
    vertices,
    estimatedBytes,
    hasNormals: Boolean(geo.getAttribute('normal')),
    hasUvs: Boolean(geo.getAttribute('uv')),
    hasColors: Boolean(geo.getAttribute('color')),
    boundingRadius: geo.boundingSphere ? Number(geo.boundingSphere.radius.toFixed(3)) : 0,
  };
}

/**
 * Asset-aware spatial vertex clustering simplifier.
 * - Preserves UVs, vertex colors, normals, UV seams, hard architectural creases,
 *   outer silhouette extremes, or locked terrain chunk borders.
 * - Strips collapsed degenerate triangles automatically.
 * - Never mutates the input source BufferGeometry.
 */
export function simplifyGeometryVertexCluster(
  source: THREE.BufferGeometry,
  options: VertexClusterOptions,
): THREE.BufferGeometry {
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 3 || options.cellRatio <= 0) {
    return source.clone();
  }

  if (!source.boundingBox) source.computeBoundingBox();
  const bb = source.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  const diag = Math.max(1e-4, size.length());
  const cell = Math.max(1e-4, diag * options.cellRatio);
  const invCell = 1 / cell;

  const normAttr = source.getAttribute('normal');
  const uvAttr = source.getAttribute('uv');
  const colAttr = source.getAttribute('color');
  const srcIndex = source.index;
  const triCount = srcIndex ? Math.floor(srcIndex.count / 3) : Math.floor(posAttr.count / 3);

  const minX = bb.min.x;
  const minY = bb.min.y;
  const minZ = bb.min.z;
  const epsX = Math.max(1e-4, size.x * 0.008);
  const epsY = Math.max(1e-4, size.y * 0.008);
  const epsZ = Math.max(1e-4, size.z * 0.008);

  interface Bucket {
    id: number;
    count: number;
    px: number;
    py: number;
    pz: number;
    nx: number;
    ny: number;
    nz: number;
    u: number;
    v: number;
    cr: number;
    cg: number;
    cb: number;
    locked: boolean;
  }

  const buckets = new Map<string, Bucket>();
  const vertToBucket = new Int32Array(posAttr.count);
  let nextBucketId = 0;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);

    const onPerimeterXZ =
      Boolean(options.lockPerimeterXZ) &&
      (Math.abs(x - bb.min.x) <= epsX ||
        Math.abs(x - bb.max.x) <= epsX ||
        Math.abs(z - bb.min.z) <= epsZ ||
        Math.abs(z - bb.max.z) <= epsZ);

    const onSilhouette =
      Boolean(options.preserveSilhouette) &&
      (Math.abs(y - bb.min.y) <= epsY || Math.abs(y - bb.max.y) <= epsY);

    let key: string;
    if (onPerimeterXZ) {
      // Finer cell on chunk edges prevents T-junction cracks between neighbors
      const qx = Math.round((x - minX) * invCell * 2.5);
      const qz = Math.round((z - minZ) * invCell * 2.5);
      key = `B:${qx},${qz}`;
    } else {
      const gx = Math.floor((x - minX) * invCell);
      const gy = Math.floor((y - minY) * invCell);
      const gz = Math.floor((z - minZ) * invCell);
      key = `${gx},${gy},${gz}`;
      if (onSilhouette) key += ':S';
      if (options.preserveHardEdges && normAttr) {
        // 3x3x3 quantized normal hemisphere keeps crisp 90-degree building corners separate
        const qnx = Math.round(normAttr.getX(i) * 1.4);
        const qny = Math.round(normAttr.getY(i) * 1.4);
        const qnz = Math.round(normAttr.getZ(i) * 1.4);
        key += `|N:${qnx},${qny},${qnz}`;
      }
      if (options.preserveUvSeams && uvAttr) {
        const qu = Math.floor(uvAttr.getX(i) * 4);
        const qv = Math.floor(uvAttr.getY(i) * 4);
        key += `|U:${qu},${qv}`;
      }
    }

    let b = buckets.get(key);
    if (!b) {
      b = {
        id: nextBucketId++,
        count: 0,
        px: 0,
        py: 0,
        pz: 0,
        nx: 0,
        ny: 0,
        nz: 0,
        u: 0,
        v: 0,
        cr: 0,
        cg: 0,
        cb: 0,
        locked: onPerimeterXZ || onSilhouette,
      };
      buckets.set(key, b);
    }

    b.count++;
    b.px += x;
    b.py += y;
    b.pz += z;
    if (normAttr) {
      b.nx += normAttr.getX(i);
      b.ny += normAttr.getY(i);
      b.nz += normAttr.getZ(i);
    }
    if (uvAttr) {
      b.u += uvAttr.getX(i);
      b.v += uvAttr.getY(i);
    }
    if (colAttr) {
      b.cr += colAttr.getX(i);
      b.cg += colAttr.getY(i);
      b.cb += colAttr.getZ(i);
    }
    vertToBucket[i] = b.id;
  }

  // Emit non-degenerate unique triangles
  const indices: number[] = [];
  const seenTri = new Set<string>();
  for (let t = 0; t < triCount; t++) {
    const i0 = srcIndex ? srcIndex.getX(t * 3) : t * 3;
    const i1 = srcIndex ? srcIndex.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = srcIndex ? srcIndex.getX(t * 3 + 2) : t * 3 + 2;
    const b0 = vertToBucket[i0];
    const b1 = vertToBucket[i1];
    const b2 = vertToBucket[i2];
    if (b0 === b1 || b1 === b2 || b2 === b0) continue;

    // Deduplicate identical oriented triangles created by clustering
    const tk = `${b0},${b1},${b2}`;
    if (seenTri.has(tk)) continue;
    seenTri.add(tk);
    indices.push(b0, b1, b2);
  }

  // Safety guard: never collapse an entire asset down to zero polygons!
  if (indices.length < 3) {
    return source.clone();
  }

  const outVertCount = buckets.size;
  const outPos = new Float32Array(outVertCount * 3);
  const outNorm = normAttr ? new Float32Array(outVertCount * 3) : null;
  const outUv = uvAttr ? new Float32Array(outVertCount * 2) : null;
  const outCol = colAttr ? new Float32Array(outVertCount * 3) : null;

  for (const b of buckets.values()) {
    const inv = 1 / b.count;
    const id = b.id;
    outPos[id * 3] = b.px * inv;
    outPos[id * 3 + 1] = b.py * inv;
    outPos[id * 3 + 2] = b.pz * inv;
    if (outNorm) {
      const len = Math.hypot(b.nx, b.ny, b.nz);
      const nInv = len > 1e-6 ? 1 / len : 0;
      outNorm[id * 3] = len > 1e-6 ? b.nx * nInv : 0;
      outNorm[id * 3 + 1] = len > 1e-6 ? b.ny * nInv : 1;
      outNorm[id * 3 + 2] = len > 1e-6 ? b.nz * nInv : 0;
    }
    if (outUv) {
      outUv[id * 2] = b.u * inv;
      outUv[id * 2 + 1] = b.v * inv;
    }
    if (outCol) {
      outCol[id * 3] = b.cr * inv;
      outCol[id * 3 + 1] = b.cg * inv;
      outCol[id * 3 + 2] = b.cb * inv;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  if (outUv) out.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  if (outCol) out.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  out.setIndex(indices);

  if (options.flatNormals) {
    const flat = out.toNonIndexed();
    out.dispose();
    flat.computeVertexNormals();
    flat.computeBoundingBox();
    flat.computeBoundingSphere();
    return flat;
  }

  if (outNorm) {
    out.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  } else {
    out.computeVertexNormals();
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Decimates a regular rectangular terrain heightfield grid geometry cleanly
 * using integer stride steps while strictly preserving outer chunk perimeter edges.
 */
export function buildTerrainGridLod(
  width: number,
  depth: number,
  baseSegments: number,
  sampleHeight: (x: number, z: number) => number,
  preset: GraphicsPresetId,
): THREE.BufferGeometry {
  const strideMap: Record<GraphicsPresetId, number> = {
    SD: 4,
    HD: 2,
    FHD: 1.5,
    QHD: 1,
    UHD: 1,
  };
  const segs = Math.max(2, Math.round(baseSegments / strideMap[preset]));
  const geo = new THREE.PlaneGeometry(width, depth, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleHeight(x, z));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface AssetLodStrategy {
  category: AssetCategory;
  description: string;
  buildLodGeometry: (source: THREE.BufferGeometry, preset: GraphicsPresetId) => THREE.BufferGeometry;
}

/**
 * Per-category visual-quality-based simplification options for SD, HD, and FHD.
 * QHD and UHD ALWAYS preserve the untouched original source geometry.
 */
const CATEGORY_CLUSTER_PARAMS: Record<
  AssetCategory,
  { description: string; tiers: Record<'SD' | 'HD' | 'FHD', VertexClusterOptions> }
> = {
  tree: {
    description: 'Preserves trunk axis, major branch skeleton, and conical crown silhouette',
    tiers: {
      SD: { cellRatio: 0.11, preserveSilhouette: true, flatNormals: true, preserveUvSeams: true },
      HD: { cellRatio: 0.068, preserveSilhouette: true, preserveUvSeams: true },
      FHD: { cellRatio: 0.036, preserveSilhouette: true, preserveUvSeams: true },
    },
  },
  vegetation: {
    description: 'Clusters small foliage elements (coconut palms, bushes, shrubs, grass) into broader fronds',
    tiers: {
      SD: { cellRatio: 0.14, preserveSilhouette: true, flatNormals: true, preserveUvSeams: false },
      HD: { cellRatio: 0.085, preserveSilhouette: true, preserveUvSeams: true },
      FHD: { cellRatio: 0.042, preserveSilhouette: true, preserveUvSeams: true },
    },
  },
  rock: {
    description: 'Preserves iconic rock silhouette and major ridges with crisp faceted SD/HD shading',
    tiers: {
      SD: { cellRatio: 0.16, preserveSilhouette: true, flatNormals: true },
      HD: { cellRatio: 0.095, preserveSilhouette: true, flatNormals: true },
      FHD: { cellRatio: 0.048, preserveSilhouette: true, preserveUvSeams: true },
    },
  },
  building: {
    description: 'Preserves sharp architectural corners, roof lines, and planar structural creases',
    tiers: {
      SD: { cellRatio: 0.085, preserveSilhouette: true, preserveHardEdges: true, preserveUvSeams: true },
      HD: { cellRatio: 0.050, preserveSilhouette: true, preserveHardEdges: true, preserveUvSeams: true },
      FHD: { cellRatio: 0.025, preserveSilhouette: true, preserveHardEdges: true, preserveUvSeams: true },
    },
  },
  vehicle: {
    description: 'Preserves chassis silhouette, wheel arches, and cabin proportions while trimming micro-bevels',
    tiers: {
      SD: { cellRatio: 0.095, preserveSilhouette: true, preserveHardEdges: true, flatNormals: false },
      HD: { cellRatio: 0.056, preserveSilhouette: true, preserveHardEdges: true, preserveUvSeams: true },
      FHD: { cellRatio: 0.028, preserveSilhouette: true, preserveHardEdges: true, preserveUvSeams: true },
    },
  },
  terrain: {
    description: 'Chunk-safe landscape simplification with locked outer X/Z perimeter vertices',
    tiers: {
      SD: { cellRatio: 0.15, lockPerimeterXZ: true, flatNormals: false },
      HD: { cellRatio: 0.085, lockPerimeterXZ: true },
      FHD: { cellRatio: 0.042, lockPerimeterXZ: true },
    },
  },
  prop: {
    description: 'Balanced UV- and silhouette-preserving simplification for roads, bridges, and world props',
    tiers: {
      SD: { cellRatio: 0.12, preserveSilhouette: true, flatNormals: true, preserveUvSeams: true },
      HD: { cellRatio: 0.072, preserveSilhouette: true, preserveUvSeams: true },
      FHD: { cellRatio: 0.036, preserveSilhouette: true, preserveUvSeams: true },
    },
  },
};

export const ASSET_LOD_STRATEGIES: Record<AssetCategory, AssetLodStrategy> = (
  Object.keys(CATEGORY_CLUSTER_PARAMS) as AssetCategory[]
).reduce(
  (acc, category) => {
    const def = CATEGORY_CLUSTER_PARAMS[category];
    acc[category] = {
      category,
      description: def.description,
      buildLodGeometry: (source, preset) => {
        // Mandatory rule: QHD & UHD preserve the exact original source geometry verbatim
        if (preset === 'QHD' || preset === 'UHD') {
          return source;
        }
        return simplifyGeometryVertexCluster(source, def.tiers[preset]);
      },
    };
    return acc;
  },
  {} as Record<AssetCategory, AssetLodStrategy>,
);

export type LodGeometrySet = Record<GraphicsPresetId, THREE.BufferGeometry>;

/**
 * Generates or retrieves cached 5-tier geometry LOD sets shared across repeated world assets
 * to avoid duplicated GPU buffers. Tracks total estimated GPU memory footprint.
 */
export class GeometryLodCache {
  private readonly entries = new Map<
    string,
    { category: AssetCategory; source: THREE.BufferGeometry; lods: LodGeometrySet; owned: THREE.BufferGeometry[] }
  >();

  getOrBuild(
    assetKey: string,
    category: AssetCategory,
    source: THREE.BufferGeometry,
  ): LodGeometrySet {
    const existing = this.entries.get(assetKey);
    if (existing) return existing.lods;

    const strategy = ASSET_LOD_STRATEGIES[category];
    const owned: THREE.BufferGeometry[] = [];

    const sd = strategy.buildLodGeometry(source, 'SD');
    const hd = strategy.buildLodGeometry(source, 'HD');
    const fhd = strategy.buildLodGeometry(source, 'FHD');
    if (sd !== source) owned.push(sd);
    if (hd !== source) owned.push(hd);
    if (fhd !== source) owned.push(fhd);

    const lods: LodGeometrySet = {
      SD: sd,
      HD: hd,
      FHD: fhd,
      // QHD & UHD share the exact same untouched source BufferGeometry reference (zero duplication!)
      QHD: source,
      UHD: source,
    };

    this.entries.set(assetKey, { category, source, lods, owned });
    return lods;
  }

  getStatsReport(): Record<string, Record<GraphicsPresetId, GeometryStats>> {
    const out: Record<string, Record<GraphicsPresetId, GeometryStats>> = {};
    for (const [key, entry] of this.entries.entries()) {
      const perTier = {} as Record<GraphicsPresetId, GeometryStats>;
      for (const preset of GRAPHICS_PRESETS) {
        perTier[preset] = computeGeometryStats(entry.lods[preset]);
      }
      out[key] = perTier;
    }
    return out;
  }

  estimateOwnedBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) {
      for (const geo of entry.owned) {
        total += computeGeometryStats(geo).estimatedBytes;
      }
    }
    return total;
  }

  evict(assetKey: string): void {
    const entry = this.entries.get(assetKey);
    if (!entry) return;
    for (const geo of entry.owned) geo.dispose();
    this.entries.delete(assetKey);
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      for (const geo of entry.owned) geo.dispose();
    }
    this.entries.clear();
  }
}
