/**
 * Self-contained procedural low-poly 3D Rock implementation (Rock10).
 * Variant 10: ~2.00 m human-height rough irregular mountain boulder.
 * Compatible with WILD RISE's rendering pipeline and centralized 'rock' LOD strategy.
 */
import * as THREE from 'three';

// ============================================================================
// TYPES & SPECIFICATION
// ============================================================================

export interface RockSpec {
  seed: number;
  targetHeight: number;
  widthRatio: number;
  depthRatio: number;
  subdivisions: number;
  smoothness: number;
  baseY: number;
}

export const DEFAULT_ROCK_SPEC: RockSpec = {
  seed: 40111010,
  targetHeight: 2.00,
  widthRatio: 1.15,
  depthRatio: 0.96,
  subdivisions: 6,
  smoothness: 0.25,
  baseY: 0.0,
};

export interface RockCutPlane {
  normal: THREE.Vector3;
  offset: number;
  softness: number;
}

export interface RockSkeleton {
  spec: RockSpec;
  cutPlanes: RockCutPlane[];
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  triangleCount: number;
  actualBounds: {
    minY: number;
    maxY: number;
    height: number;
    widthX: number;
    widthZ: number;
    maxRadius: number;
  };
}

export interface RockMetrics {
  minY: number;
  maxY: number;
  height: number;
  widthX: number;
  widthZ: number;
  maxRadius: number;
  triangleCount: number;
  vertexCount: number;
}

// ============================================================================
// DETERMINISTIC PRNG & 3D PROCEDURAL NOISE
// ============================================================================

export interface Rng {
  next: () => number;
  range: (min: number, max: number) => number;
  signed: () => number;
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
    signed: () => next() * 2 - 1,
  };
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

export function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function valueNoise3D(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

function fbm3D(x: number, y: number, z: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function tileableNoise2D(x: number, y: number, px: number, py: number, seed: number): number {
  const perX = Math.max(1, Math.round(px));
  const perY = Math.max(1, Math.round(py));
  const fx = ((x % perX) + perX) % perX;
  const fy = ((y % perY) + perY) % perY;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % perX;
  const y1 = (y0 + 1) % perY;
  const u = fade(fx - x0);
  const v = fade(fy - y0);
  return lerp(
    lerp(hash2(x0, y0, seed), hash2(x1, y0, seed), u),
    lerp(hash2(x0, y1, seed), hash2(x1, y1, seed), u),
    v,
  );
}

function tileableFbm2D(u: number, v: number, fx: number, fy: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freqX = fx;
  let freqY = fy;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableNoise2D(u * freqX, v * freqY, freqX, freqY, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freqX *= 2;
    freqY *= 2;
  }
  return sum / norm;
}

// ============================================================================
// WATERTIGHT ICOSAHEDRON SUBDIVISION & HUMAN-HEIGHT BOULDER SCULPTING
// ============================================================================

interface IndexedMeshData {
  verts: THREE.Vector3[];
  tris: [number, number, number][];
}

function buildSubdividedIcosahedron(subdivisions: number): IndexedMeshData {
  const n = Math.max(1, Math.round(subdivisions));
  const phi = (1 + Math.sqrt(5)) * 0.5;
  const basePts: THREE.Vector3[] = [
    new THREE.Vector3(-1, phi, 0),
    new THREE.Vector3(1, phi, 0),
    new THREE.Vector3(-1, -phi, 0),
    new THREE.Vector3(1, -phi, 0),
    new THREE.Vector3(0, -1, phi),
    new THREE.Vector3(0, 1, phi),
    new THREE.Vector3(0, -1, -phi),
    new THREE.Vector3(0, 1, -phi),
    new THREE.Vector3(phi, 0, -1),
    new THREE.Vector3(phi, 0, 1),
    new THREE.Vector3(-phi, 0, -1),
    new THREE.Vector3(-phi, 0, 1),
  ].map((v) => v.normalize());

  const baseTris: [number, number, number][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const verts: THREE.Vector3[] = basePts.map((v) => v.clone());
  const edgeCache = new Map<string, number>();
  const tris: [number, number, number][] = [];

  const getEdgePoint = (iA: number, iB: number, t: number): number => {
    if (t === 0) return iA;
    if (t === n) return iB;
    const forward = iA < iB;
    const lo = forward ? iA : iB;
    const hi = forward ? iB : iA;
    const step = forward ? t : n - t;
    const key = `${lo}:${hi}:${step}`;
    const cached = edgeCache.get(key);
    if (cached !== undefined) return cached;
    const p = new THREE.Vector3().lerpVectors(verts[iA], verts[iB], t / n).normalize();
    const idx = verts.length;
    verts.push(p);
    edgeCache.set(key, idx);
    return idx;
  };

  for (const [a, b, c] of baseTris) {
    const grid: number[][] = [];
    for (let r = 0; r <= n; r++) {
      const row: number[] = [];
      for (let col = 0; col <= n - r; col++) {
        if (r === 0) {
          row.push(getEdgePoint(a, b, col));
        } else if (col === 0) {
          row.push(getEdgePoint(a, c, r));
        } else if (r + col === n) {
          row.push(getEdgePoint(b, c, r));
        } else {
          const u = col / n;
          const v = r / n;
          const w = 1 - u - v;
          const p = new THREE.Vector3()
            .addScaledVector(verts[a], w)
            .addScaledVector(verts[b], u)
            .addScaledVector(verts[c], v)
            .normalize();
          const idx = verts.length;
          verts.push(p);
          row.push(idx);
        }
      }
      grid.push(row);
    }

    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n - r; col++) {
        const v0 = grid[r][col];
        const v1 = grid[r][col + 1];
        const v2 = grid[r + 1][col];
        tris.push([v0, v1, v2]);
        if (col + 1 < n - r) {
          const v3 = grid[r + 1][col + 1];
          tris.push([v1, v3, v2]);
        }
      }
    }
  }

  return { verts, tris };
}

export function generateRockSkeleton(customSpec?: Partial<RockSpec>): RockSkeleton {
  const spec: RockSpec = { ...DEFAULT_ROCK_SPEC, ...customSpec };
  const rng = createRng(spec.seed);
  const mesh = buildSubdividedIcosahedron(spec.subdivisions);

  // Bold mountain-boulder fracture cleavage planes
  const cutPlanes: RockCutPlane[] = [
    { normal: new THREE.Vector3(0.82, 0.44, 0.36).normalize(), offset: 0.78, softness: 0.04 },
    { normal: new THREE.Vector3(-0.76, 0.38, 0.52).normalize(), offset: 0.80, softness: 0.04 },
    { normal: new THREE.Vector3(-0.22, 0.88, -0.42).normalize(), offset: 0.76, softness: 0.04 },
    { normal: new THREE.Vector3(0.32, 0.24, -0.92).normalize(), offset: 0.78, softness: 0.04 },
    { normal: new THREE.Vector3(0.06, -0.99, -0.06).normalize(), offset: 0.68, softness: 0.03 },
  ];

  const offsetVec = new THREE.Vector3(rng.range(10, 40), rng.range(10, 40), rng.range(10, 40));
  const vertexAO = new Float32Array(mesh.verts.length);
  const sculpted = mesh.verts.map((dir, idx) => {
    const p = dir.clone();

    // Heavy grounded mountain boulder silhouette with slight asymmetric peak
    const baseBroad = 1 + smoothstep(0.15, -0.75, dir.y) * 0.22;
    p.x = p.x * 1.12 * baseBroad + Math.max(0, dir.y) * 0.08;
    p.z = p.z * 0.96 * baseBroad;
    p.y *= 1.06;

    const ridge = 1 - Math.abs(fbm3D(dir.x * 1.9 + offsetVec.x, dir.y * 1.9 + offsetVec.y, dir.z * 1.9 + offsetVec.z, 3, spec.seed) * 2 - 1);
    const fracture = 1 - Math.abs(fbm3D(dir.x * 3.5 + offsetVec.y, dir.y * 3.5 + offsetVec.z, dir.z * 3.5 + offsetVec.x, 2, spec.seed + 91) * 2 - 1);
    p.multiplyScalar(0.88 + ridge * 0.24 + fracture * 0.08);

    // Subtle weathered fissure notch across mid flank
    const fissure = Math.exp(-Math.pow((dir.y + dir.x * 0.35 - 0.12) / 0.10, 2)) * smoothstep(-0.2, 0.6, dir.z);
    p.multiplyScalar(1 - fissure * 0.09);

    for (const plane of cutPlanes) {
      const d = p.dot(plane.normal) - plane.offset;
      if (d > 0) {
        p.addScaledVector(plane.normal, -d * 0.88);
      }
    }

    vertexAO[idx] = clamp(0.76 + ridge * 0.28 - fissure * 0.18, 0.56, 1.06);
    return p;
  });

  const rawBox = new THREE.Box3();
  for (const v of sculpted) rawBox.expandByPoint(v);
  const rawCenter = new THREE.Vector3();
  const rawSize = new THREE.Vector3();
  rawBox.getCenter(rawCenter);
  rawBox.getSize(rawSize);

  const scaleY = spec.targetHeight / Math.max(1e-4, rawSize.y);
  const scaleX = (spec.targetHeight * spec.widthRatio) / Math.max(1e-4, rawSize.x);
  const scaleZ = (spec.targetHeight * spec.depthRatio) / Math.max(1e-4, rawSize.z);

  for (const v of sculpted) {
    v.x = (v.x - rawCenter.x) * scaleX;
    v.y = (v.y - rawBox.min.y) * scaleY + spec.baseY;
    v.z = (v.z - rawCenter.z) * scaleZ;
  }

  const smoothNormals: THREE.Vector3[] = sculpted.map(() => new THREE.Vector3());
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();

  for (const [ia, ib, ic] of mesh.tris) {
    const va = sculpted[ia];
    const vb = sculpted[ib];
    const vc = sculpted[ic];
    e1.subVectors(vb, va);
    e2.subVectors(vc, va);
    fNorm.crossVectors(e1, e2);
    smoothNormals[ia].add(fNorm);
    smoothNormals[ib].add(fNorm);
    smoothNormals[ic].add(fNorm);
  }
  for (const n of smoothNormals) {
    if (n.lengthSq() > 1e-8) n.normalize();
    else n.set(0, 1, 0);
  }

  const triCount = mesh.tris.length;
  const vertCount = triCount * 3;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  const uvScale = 1 / Math.max(0.85, spec.targetHeight * 0.58);
  const baseCol = new THREE.Color('#777671');
  const shadowCol = new THREE.Color('#4b4b48');
  const lichenTopCol = new THREE.Color('#9f9a8d');
  const tmpCol = new THREE.Color();
  const blendedN = new THREE.Vector3();

  let wv = 0;
  for (const [ia, ib, ic] of mesh.tris) {
    const idxs = [ia, ib, ic];
    const va = sculpted[ia];
    const vb = sculpted[ib];
    const vc = sculpted[ic];
    e1.subVectors(vb, va);
    e2.subVectors(vc, va);
    fNorm.crossVectors(e1, e2).normalize();

    const ax = Math.abs(fNorm.x);
    const ay = Math.abs(fNorm.y);
    const az = Math.abs(fNorm.z);

    for (let k = 0; k < 3; k++) {
      const vi = idxs[k];
      const p = sculpted[vi];
      positions[wv * 3] = p.x;
      positions[wv * 3 + 1] = p.y;
      positions[wv * 3 + 2] = p.z;

      blendedN.copy(fNorm).lerp(smoothNormals[vi], spec.smoothness).normalize();
      normals[wv * 3] = blendedN.x;
      normals[wv * 3 + 1] = blendedN.y;
      normals[wv * 3 + 2] = blendedN.z;

      if (ay >= ax && ay >= az) {
        uvs[wv * 2] = p.x * uvScale;
        uvs[wv * 2 + 1] = p.z * uvScale;
      } else if (ax >= az) {
        uvs[wv * 2] = p.z * uvScale;
        uvs[wv * 2 + 1] = p.y * uvScale;
      } else {
        uvs[wv * 2] = p.x * uvScale;
        uvs[wv * 2 + 1] = p.y * uvScale;
      }

      const hFrac = clamp((p.y - spec.baseY) / spec.targetHeight, 0, 1);
      const groundOcc = lerp(0.70, 1.0, smoothstep(0.0, 0.24, hFrac));
      const upSun = clamp(blendedN.y * 0.5 + 0.5, 0, 1);

      tmpCol.copy(shadowCol).lerp(baseCol, clamp(vertexAO[vi] * groundOcc, 0, 1));
      tmpCol.lerp(lichenTopCol, upSun * 0.36 * smoothstep(0.35, 1.0, hFrac));
      colors[wv * 3] = tmpCol.r;
      colors[wv * 3 + 1] = tmpCol.g;
      colors[wv * 3 + 2] = tmpCol.b;
      wv++;
    }
  }

  const finalBox = new THREE.Box3();
  for (const v of sculpted) finalBox.expandByPoint(v);
  const fSize = new THREE.Vector3();
  finalBox.getSize(fSize);
  const maxRadius = Math.max(
    Math.abs(finalBox.min.x),
    Math.abs(finalBox.max.x),
    Math.abs(finalBox.min.z),
    Math.abs(finalBox.max.z),
  );

  return {
    spec,
    cutPlanes,
    positions,
    normals,
    uvs,
    colors,
    triangleCount: triCount,
    actualBounds: {
      minY: Number(finalBox.min.y.toFixed(3)),
      maxY: Number(finalBox.max.y.toFixed(3)),
      height: Number(fSize.y.toFixed(3)),
      widthX: Number(fSize.x.toFixed(3)),
      widthZ: Number(fSize.z.toFixed(3)),
      maxRadius: Number(maxRadius.toFixed(3)),
    },
  };
}

export function computeRockMetrics(skeleton: RockSkeleton): RockMetrics {
  return {
    ...skeleton.actualBounds,
    triangleCount: skeleton.triangleCount,
    vertexCount: skeleton.positions.length / 3,
  };
}

// ============================================================================
// PROCEDURAL GEOMETRY & PBR STONE TEXTURES
// ============================================================================

export function buildRockGeometry(skeleton: RockSkeleton): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(skeleton.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(skeleton.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(skeleton.uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(skeleton.colors, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface RockTextureSet {
  stoneMap: THREE.CanvasTexture;
  stoneNormal: THREE.CanvasTexture;
  stoneRoughness: THREE.CanvasTexture;
  dispose: () => void;
}

function heightToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  anisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x: number, y: number): number => {
    const sx = ((x % size) + size) % size;
    const sy = ((y % size) + size) % size;
    return height[sy * size + sx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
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

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createRockTextureSet(maxAnisotropy: number, seed = 40111010): RockTextureSet {
  const aniso = Math.max(1, Math.min(maxAnisotropy, 4));
  const size = 256;

  const aCanvas = document.createElement('canvas');
  aCanvas.width = size;
  aCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);
  const aData = aImg.data;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  const heightBuf = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const broad = tileableFbm2D(u, v, 6, 6, 3, seed);
      const grain = tileableFbm2D(u, v, 22, 22, 3, seed + 83);
      const fissure = 1 - Math.abs(tileableNoise2D(u * 9, v * 9, 9, 9, seed + 157) * 2 - 1);

      const hVal = clamp(0.48 + (broad - 0.5) * 0.36 + (grain - 0.5) * 0.24 - (1 - fissure) * 0.18, 0, 1);
      heightBuf[py * size + px] = hVal;

      const lum = clamp(210 + (broad - 0.5) * 34 + (grain - 0.5) * 24 - (1 - fissure) * 18, 120, 248);
      const idx = (py * size + px) * 4;
      aData[idx] = Math.round(lum);
      aData[idx + 1] = Math.round(lum * 0.99);
      aData[idx + 2] = Math.round(lum * 0.97);
      aData[idx + 3] = 255;

      const rough = clamp(0.84 - (broad - 0.5) * 0.10 + (grain - 0.5) * 0.12, 0.66, 0.96);
      const rb = Math.round(rough * 255);
      rData[idx] = rb;
      rData[idx + 1] = rb;
      rData[idx + 2] = rb;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const stoneMap = new THREE.CanvasTexture(aCanvas);
  stoneMap.colorSpace = THREE.SRGBColorSpace;
  stoneMap.wrapS = THREE.RepeatWrapping;
  stoneMap.wrapT = THREE.RepeatWrapping;
  stoneMap.anisotropy = aniso;
  stoneMap.needsUpdate = true;

  const stoneRoughness = new THREE.CanvasTexture(rCanvas);
  stoneRoughness.wrapS = THREE.RepeatWrapping;
  stoneRoughness.wrapT = THREE.RepeatWrapping;
  stoneRoughness.anisotropy = aniso;
  stoneRoughness.needsUpdate = true;

  const stoneNormal = heightToNormalTexture(heightBuf, size, 2.3, aniso);

  return {
    stoneMap,
    stoneNormal,
    stoneRoughness,
    dispose: () => {
      stoneMap.dispose();
      stoneNormal.dispose();
      stoneRoughness.dispose();
    },
  };
}

export interface RockMaterialSet {
  stone: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createRockMaterials(textures: RockTextureSet): RockMaterialSet {
  const stone = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.stoneMap,
    normalMap: textures.stoneNormal,
    normalScale: new THREE.Vector2(0.88, 0.88),
    roughnessMap: textures.stoneRoughness,
    roughness: 1.0,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.28,
  });

  return {
    stone,
    dispose: () => {
      stone.dispose();
    },
  };
}

// ============================================================================
// COMPLETE ROCK ASSET ASSEMBLY
// ============================================================================

export interface BuiltRock {
  group: THREE.Group;
  materials: RockMaterialSet;
  textures: RockTextureSet;
  meshes: {
    rock: THREE.Mesh;
  };
  geometryUuids: string[];
  metrics: RockMetrics;
  actualBounds: RockSkeleton['actualBounds'];
  triangleCount: number;
  drawCalls: number;
  lodCategory: 'rock';
  dispose: () => void;
}

export function createRock(
  maxAnisotropy: number,
  customSpec?: Partial<RockSpec>,
): BuiltRock {
  const skeleton = generateRockSkeleton(customSpec);
  const metrics = computeRockMetrics(skeleton);
  const textures = createRockTextureSet(maxAnisotropy, skeleton.spec.seed);
  const materials = createRockMaterials(textures);

  const geo = buildRockGeometry(skeleton);
  const mesh = new THREE.Mesh(geo, materials.stone);
  mesh.name = 'Rock10_Mesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.name = 'Rock10_MountainBoulder';
  group.add(mesh);

  return {
    group,
    materials,
    textures,
    meshes: { rock: mesh },
    geometryUuids: [geo.uuid],
    metrics,
    actualBounds: skeleton.actualBounds,
    triangleCount: skeleton.triangleCount,
    drawCalls: 1,
    lodCategory: 'rock',
    dispose: () => {
      geo.dispose();
      materials.dispose();
      textures.dispose();
    },
  };
}

export const createRock10 = createRock;
