export type MultiswipeDirection = 'north' | 'south' | 'east' | 'west';

const TURN_SLOP = 4;
const SEGMENT_DISTANCE = 30;

function directionFor(dx: number, dy: number, minimum: number): MultiswipeDirection | null {
  const x = Math.abs(dx), y = Math.abs(dy);
  if (Math.max(x, y) < minimum) return null;
  if (x > y * 1.8) return dx > 0 ? 'east' : 'west';
  if (y > x * 1.8) return dy > 0 ? 'south' : 'north';
  return null;
}

export class MultiswipeTracker {
  private anchorX: number;
  private anchorY: number;
  private candidate: MultiswipeDirection | null = null;
  private readonly directions: MultiswipeDirection[] = [];

  constructor(x: number, y: number) {
    this.anchorX = x;
    this.anchorY = y;
  }

  move(x: number, y: number): MultiswipeDirection[] | null {
    const previous = this.directions[this.directions.length - 1];
    if (!previous) {
      const first = directionFor(x - this.anchorX, y - this.anchorY, SEGMENT_DISTANCE);
      if (!first) return null;
      this.directions.push(first);
      this.anchorX = x;
      this.anchorY = y;
      return [...this.directions];
    }

    const drift = directionFor(x - this.anchorX, y - this.anchorY, TURN_SLOP);
    if (!drift) return null;
    if (drift === previous) {
      this.candidate = null;
      this.anchorX = x;
      this.anchorY = y;
      return null;
    }

    if (!this.candidate) this.candidate = drift;
    const confirmed = directionFor(x - this.anchorX, y - this.anchorY, SEGMENT_DISTANCE);
    if (confirmed !== this.candidate) return null;
    this.directions.push(confirmed);
    this.candidate = null;
    this.anchorX = x;
    this.anchorY = y;
    return [...this.directions];
  }
}
