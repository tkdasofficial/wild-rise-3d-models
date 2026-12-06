/**
 * WILD RISE — Open-World Performance Optimization Engine.
 *
 * Provides:
 *   1. DistanceLodController — distance-based LOD selection scaled by active preset,
 *      with ±12% hysteresis bands and smooth cross-fade blend weights (zero popping).
 *   2. ChunkWorldManager — 2D spatial chunk loading/unloading, background streaming queue
 *      with per-frame activation budget, Three.js Frustum culling, conservative screen-size
 *      & occluder-box occlusion culling, and LRU memory-budget management.
 */
import * as THREE from 'three';
import {
  GRAPHICS_PRESETS,
  GRAPHICS_PRESET_PROFILES,
  type GraphicsPresetId,
} from './qualityConfig';

export interface DistanceLodThresholds {
  /** Distances (meters) at lodDistanceMultiplier = 1.0 (FHD baseline). */
  uhdMax: number;
  qhdMax: number;
  fhdMax: number;
  hdMax: number;
  cullDistance: number;
}

export const DEFAULT_WORLD_LOD_THRESHOLDS: DistanceLodThresholds = {
  uhdMax: 42,
  qhdMax: 85,
  fhdMax: 145,
  hdMax: 240,
  cullDistance: 420,
};

export interface LodTransitionState {
  currentTier: GraphicsPresetId;
  previousTier: GraphicsPresetId | null;
  /** Blend factor [0..1] where 1 = fully settled on currentTier (for smooth dither/alpha fade). */
  blend: number;
  visible: boolean;
  lastDistance: number;
}

/**
 * Hysteresis-stabilized distance LOD selector with smooth transition tracking.
 * Selected tier is ALWAYS clamped at or below the user's active quality preset so
 * distant objects never render at higher geometry complexity than the chosen tier.
 */
export class DistanceLodController {
  private readonly states = new Map<string, LodTransitionState>();
  private readonly hysteresisFraction: number;
  private readonly transitionDurationMs: number;
  private readonly thresholds: DistanceLodThresholds;

  constructor(
    thresholds: DistanceLodThresholds = DEFAULT_WORLD_LOD_THRESHOLDS,
    hysteresisFraction = 0.12,
    transitionDurationMs = 180,
  ) {
    this.thresholds = thresholds;
    this.hysteresisFraction = Math.max(0, Math.min(0.35, hysteresisFraction));
    this.transitionDurationMs = Math.max(0, transitionDurationMs);
  }

  /**
   * Computes raw desired LOD tier for a given camera distance and active user preset.
   */
  computeTierForDistance(
    distanceMeters: number,
    activePreset: GraphicsPresetId,
    previousTier?: GraphicsPresetId,
  ): { tier: GraphicsPresetId; visible: boolean } {
    const profile = GRAPHICS_PRESET_PROFILES[activePreset];
    const mult = profile.geometry.lodDistanceMultiplier;
    const maxRank = profile.qualityRank;
    const h = this.hysteresisFraction;

    const cullDist = Math.min(this.thresholds.cullDistance * mult, profile.geometry.viewDistanceMeters);
    if (distanceMeters > cullDist) {
      return { tier: 'SD', visible: false };
    }

    // Apply ±hysteresis band around thresholds relative to current tier to eliminate popping jitter
    const prevRank = previousTier ? GRAPHICS_PRESET_PROFILES[previousTier].qualityRank : -1;
    const bias = (thresholdRank: number): number => {
      if (prevRank < 0) return 1;
      // If currently at higher detail, require stepping slightly farther away to drop down;
      // if currently at lower detail, require stepping slightly closer to upgrade.
      return prevRank >= thresholdRank ? 1 + h : 1 - h;
    };

    let rank = 0; // SD
    if (distanceMeters <= this.thresholds.uhdMax * mult * bias(4)) rank = 4;
    else if (distanceMeters <= this.thresholds.qhdMax * mult * bias(3)) rank = 3;
    else if (distanceMeters <= this.thresholds.fhdMax * mult * bias(2)) rank = 2;
    else if (distanceMeters <= this.thresholds.hdMax * mult * bias(1)) rank = 1;
    else rank = 0;

    const clampedRank = Math.min(rank, maxRank);
    return { tier: GRAPHICS_PRESETS[clampedRank], visible: true };
  }

  /**
   * Evaluates and advances smooth transition state for an entity.
   * When `presetLocked` is true (e.g., interactive asset showcase), returns `activePreset`
   * directly with no distance downgrade.
   */
  updateEntity(
    entityId: string,
    distanceMeters: number,
    activePreset: GraphicsPresetId,
    deltaMs: number,
    presetLocked = false,
  ): LodTransitionState {
    const prev = this.states.get(entityId);
    const desired = presetLocked
      ? { tier: activePreset, visible: true }
      : this.computeTierForDistance(distanceMeters, activePreset, prev?.currentTier);

    if (!prev) {
      const init: LodTransitionState = {
        currentTier: desired.tier,
        previousTier: null,
        blend: 1,
        visible: desired.visible,
        lastDistance: distanceMeters,
      };
      this.states.set(entityId, init);
      return init;
    }

    if (desired.tier !== prev.currentTier) {
      prev.previousTier = prev.currentTier;
      prev.currentTier = desired.tier;
      prev.blend = this.transitionDurationMs > 0 && !presetLocked ? 0 : 1;
    } else if (prev.blend < 1) {
      const step = this.transitionDurationMs > 0 ? deltaMs / this.transitionDurationMs : 1;
      prev.blend = Math.min(1, prev.blend + Math.max(0, step));
      if (prev.blend >= 1) prev.previousTier = null;
    }

    prev.visible = desired.visible;
    prev.lastDistance = distanceMeters;
    return prev;
  }

  clear(): void {
    this.states.clear();
  }
}

export interface WorldChunkRecord {
  key: string;
  cx: number;
  cz: number;
  state: 'unloaded' | 'queued' | 'loaded';
  estimatedBytes: number;
  lastTouchedTick: number;
  boundingSphere: THREE.Sphere;
  visible: boolean;
}

export interface OccluderBox {
  id: string;
  box: THREE.Box3;
}

export interface ChunkStepSummary {
  loadedCount: number;
  queuedCount: number;
  visibleCount: number;
  frustumCulledCount: number;
  occlusionCulledCount: number;
  evictedCount: number;
  totalMemoryBytes: number;
}

/**
 * Estimates vertical screen-space diameter (px) of a world bounding sphere
 * for tiny-object occlusion/sub-pixel culling.
 */
export function estimateScreenDiameterPx(
  radiusMeters: number,
  distanceMeters: number,
  fovDeg: number,
  viewportHeightPx: number,
): number {
  if (distanceMeters <= radiusMeters) return viewportHeightPx;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  return (radiusMeters / Math.max(0.01, distanceMeters * tanHalf)) * viewportHeightPx;
}

/**
 * Conservative ray-to-occluder-box check: returns true if an object's center lies
 * completely behind a solid opaque occluder (e.g., cliff, building wall) that
 * subtends a larger radius from the camera than the object itself.
 */
export function isSphereOccludedByBoxes(
  cameraPos: THREE.Vector3,
  sphere: THREE.Sphere,
  occluders: readonly OccluderBox[],
): boolean {
  if (occluders.length === 0) return false;
  const toTarget = new THREE.Vector3().subVectors(sphere.center, cameraPos);
  const targetDist = toTarget.length();
  if (targetDist <= sphere.radius + 1) return false;
  const ray = new THREE.Ray(cameraPos, toTarget.multiplyScalar(1 / targetDist));
  const hit = new THREE.Vector3();
  const occSize = new THREE.Vector3();

  for (const occ of occluders) {
    if (occ.box.containsPoint(cameraPos) || occ.box.containsPoint(sphere.center)) continue;
    if (!ray.intersectBox(occ.box, hit)) continue;
    const hitDist = cameraPos.distanceTo(hit);
    if (hitDist >= targetDist - sphere.radius) continue;
    occ.box.getSize(occSize);
    const minExtent = Math.min(occSize.x, occSize.y);
    const projectedMin = (minExtent * 0.5) * (targetDist / Math.max(0.5, hitDist));
    if (projectedMin > sphere.radius * 1.15) {
      return true;
    }
  }
  return false;
}

/**
 * Spatial chunk manager for WILD RISE open-world streaming, frustum culling,
 * conservative occlusion culling, and memory-aware LRU unloading.
 */
export class ChunkWorldManager {
  readonly chunkSize: number;
  private readonly chunks = new Map<string, WorldChunkRecord>();
  private readonly streamQueue: { cx: number; cz: number; distSq: number }[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private tick = 0;

  private readonly onLoadChunk?: (cx: number, cz: number) => number;
  private readonly onUnloadChunk?: (cx: number, cz: number) => void;

  constructor(
    chunkSizeMeters = 64,
    callbacks?: {
      /** Called when streaming a chunk in; returns estimated GPU memory footprint in bytes. */
      onLoadChunk?: (cx: number, cz: number) => number;
      onUnloadChunk?: (cx: number, cz: number) => void;
    },
  ) {
    this.chunkSize = Math.max(8, chunkSizeMeters);
    this.onLoadChunk = callbacks?.onLoadChunk;
    this.onUnloadChunk = callbacks?.onUnloadChunk;
  }

  static keyOf(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  /**
   * Advances chunk streaming, frustum/occlusion culling, and memory-budget eviction
   * for one frame according to the active GraphicsPresetId.
   */
  step(
    camera: THREE.PerspectiveCamera,
    activePreset: GraphicsPresetId,
    viewportHeightPx: number,
    options?: {
      maxActivationsPerFrame?: number;
      occluders?: readonly OccluderBox[];
      minScreenPx?: number;
      defaultChunkBytes?: number;
    },
  ): ChunkStepSummary {
    this.tick++;
    const profile = GRAPHICS_PRESET_PROFILES[activePreset];
    const radius = profile.geometry.chunkLoadRadius;
    const maxBytes = profile.geometry.maxTextureMemoryMB * 1024 * 1024;
    const maxActivations = options?.maxActivationsPerFrame ?? 2;
    const minScreenPx = options?.minScreenPx ?? 3.5;
    const occluders = options?.occluders ?? [];
    const defaultBytes = options?.defaultChunkBytes ?? 2 * 1024 * 1024;

    const camCx = Math.floor(camera.position.x / this.chunkSize);
    const camCz = Math.floor(camera.position.z / this.chunkSize);
    const wantedKeys = new Set<string>();

    // 1. Identify wanted chunks inside radius ring and queue unloaded ones closest-first
    this.streamQueue.length = 0;
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dz * dz > radius * radius + 1) continue;
        const cx = camCx + dx;
        const cz = camCz + dz;
        const key = ChunkWorldManager.keyOf(cx, cz);
        wantedKeys.add(key);

        let rec = this.chunks.get(key);
        if (!rec) {
          const centerX = (cx + 0.5) * this.chunkSize;
          const centerZ = (cz + 0.5) * this.chunkSize;
          const half = this.chunkSize * 0.5;
          rec = {
            key,
            cx,
            cz,
            state: 'queued',
            estimatedBytes: 0,
            lastTouchedTick: this.tick,
            boundingSphere: new THREE.Sphere(
              new THREE.Vector3(centerX, 18, centerZ),
              Math.hypot(half, half, 26),
            ),
            visible: false,
          };
          this.chunks.set(key, rec);
        } else {
          rec.lastTouchedTick = this.tick;
        }

        if (rec.state !== 'loaded') {
          rec.state = 'queued';
          this.streamQueue.push({ cx, cz, distSq: dx * dx + dz * dz });
        }
      }
    }

    // 2. Unload chunks outside load radius + 1 hysteresis ring
    let evictedCount = 0;
    const unloadRadiusSq = (radius + 1) * (radius + 1) + 1;
    for (const [key, rec] of this.chunks.entries()) {
      const dSq = (rec.cx - camCx) ** 2 + (rec.cz - camCz) ** 2;
      if (!wantedKeys.has(key) && dSq > unloadRadiusSq) {
        if (rec.state === 'loaded') {
          this.onUnloadChunk?.(rec.cx, rec.cz);
          evictedCount++;
        }
        this.chunks.delete(key);
      }
    }

    // 3. Stream closest queued chunks within per-frame activation budget
    this.streamQueue.sort((a, b) => a.distSq - b.distSq);
    let activated = 0;
    for (const q of this.streamQueue) {
      if (activated >= maxActivations) break;
      const key = ChunkWorldManager.keyOf(q.cx, q.cz);
      const rec = this.chunks.get(key);
      if (!rec || rec.state === 'loaded') continue;
      rec.estimatedBytes = this.onLoadChunk ? this.onLoadChunk(q.cx, q.cz) : defaultBytes;
      rec.state = 'loaded';
      rec.lastTouchedTick = this.tick;
      activated++;
    }

    // 4. Enforce memory budget via farthest/LRU eviction
    let totalBytes = 0;
    const loaded: WorldChunkRecord[] = [];
    for (const rec of this.chunks.values()) {
      if (rec.state === 'loaded') {
        totalBytes += rec.estimatedBytes;
        loaded.push(rec);
      }
    }

    if (totalBytes > maxBytes && loaded.length > 1) {
      loaded.sort((a, b) => {
        if (a.lastTouchedTick !== b.lastTouchedTick) return a.lastTouchedTick - b.lastTouchedTick;
        const da = (a.cx - camCx) ** 2 + (a.cz - camCz) ** 2;
        const db = (b.cx - camCx) ** 2 + (b.cz - camCz) ** 2;
        return db - da;
      });
      for (const rec of loaded) {
        if (totalBytes <= maxBytes) break;
        if (rec.cx === camCx && rec.cz === camCz) continue; // never evict player's current chunk
        this.onUnloadChunk?.(rec.cx, rec.cz);
        totalBytes -= rec.estimatedBytes;
        rec.state = 'unloaded';
        rec.estimatedBytes = 0;
        rec.visible = false;
        this.chunks.delete(rec.key);
        evictedCount++;
      }
    }

    // 5. Frustum + screen-size + conservative occluder culling on loaded chunks
    camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    let loadedCount = 0;
    let queuedCount = 0;
    let visibleCount = 0;
    let frustumCulledCount = 0;
    let occlusionCulledCount = 0;

    for (const rec of this.chunks.values()) {
      if (rec.state === 'queued') {
        queuedCount++;
        continue;
      }
      if (rec.state !== 'loaded') continue;
      loadedCount++;

      if (!this.frustum.intersectsSphere(rec.boundingSphere)) {
        rec.visible = false;
        frustumCulledCount++;
        continue;
      }

      const dist = camera.position.distanceTo(rec.boundingSphere.center);
      const px = estimateScreenDiameterPx(
        rec.boundingSphere.radius,
        dist,
        camera.fov,
        viewportHeightPx,
      );
      if (px < minScreenPx || isSphereOccludedByBoxes(camera.position, rec.boundingSphere, occluders)) {
        rec.visible = false;
        occlusionCulledCount++;
        continue;
      }

      rec.visible = true;
      visibleCount++;
    }

    return {
      loadedCount,
      queuedCount,
      visibleCount,
      frustumCulledCount,
      occlusionCulledCount,
      evictedCount,
      totalMemoryBytes: totalBytes,
    };
  }

  getChunk(cx: number, cz: number): WorldChunkRecord | undefined {
    return this.chunks.get(ChunkWorldManager.keyOf(cx, cz));
  }

  dispose(): void {
    for (const rec of this.chunks.values()) {
      if (rec.state === 'loaded') {
        this.onUnloadChunk?.(rec.cx, rec.cz);
      }
    }
    this.chunks.clear();
    this.streamQueue.length = 0;
  }
}
