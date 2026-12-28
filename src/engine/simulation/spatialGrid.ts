import { MAX_SIM_ENTITIES } from './types';

/**
 * Zero-GC Spatial Hash Grid backed by flat Int32Array linked lists.
 * Enables O(1) neighbor insertion and fast bounded neighborhood queries
 * for separation steering and target acquisition across 10,000+ units.
 */
export class SpatialHashGrid {
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;
  private readonly minX: number;
  private readonly minZ: number;
  private readonly head: Int32Array;
  private readonly next: Int32Array;

  constructor(worldW: number, worldD: number, cellSize = 64, maxEntities = MAX_SIM_ENTITIES) {
    this.cellSize = cellSize;
    this.cols = Math.ceil(worldW / cellSize);
    this.rows = Math.ceil(worldD / cellSize);
    this.minX = -worldW * 0.5;
    this.minZ = -worldD * 0.5;
    this.head = new Int32Array(this.cols * this.rows);
    this.next = new Int32Array(maxEntities);
    this.clear();
  }

  public clear(): void {
    this.head.fill(-1);
  }

  public insert(entityId: number, x: number, z: number): void {
    let cx = Math.floor((x - this.minX) / this.cellSize);
    let cz = Math.floor((z - this.minZ) / this.cellSize);
    if (cx < 0) cx = 0;
    else if (cx >= this.cols) cx = this.cols - 1;
    if (cz < 0) cz = 0;
    else if (cz >= this.rows) cz = this.rows - 1;

    const bucket = cz * this.cols + cx;
    this.next[entityId] = this.head[bucket];
    this.head[bucket] = entityId;
  }

  public queryRadius(
    x: number,
    z: number,
    radius: number,
    callback: (otherId: number) => boolean | void
  ): number {
    let minCx = Math.floor((x - radius - this.minX) / this.cellSize);
    let maxCx = Math.floor((x + radius - this.minX) / this.cellSize);
    let minCz = Math.floor((z - radius - this.minZ) / this.cellSize);
    let maxCz = Math.floor((z + radius - this.minZ) / this.cellSize);

    if (minCx < 0) minCx = 0;
    if (maxCx >= this.cols) maxCx = this.cols - 1;
    if (minCz < 0) minCz = 0;
    if (maxCz >= this.rows) maxCz = this.rows - 1;

    let visited = 0;
    for (let cz = minCz; cz <= maxCz; cz++) {
      const rowOffset = cz * this.cols;
      for (let cx = minCx; cx <= maxCx; cx++) {
        let cur = this.head[rowOffset + cx];
        while (cur !== -1) {
          visited++;
          if (callback(cur) === false) return visited;
          cur = this.next[cur];
        }
      }
    }
    return visited;
  }
}
