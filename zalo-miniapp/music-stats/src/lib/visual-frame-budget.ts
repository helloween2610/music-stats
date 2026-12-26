// Bound DOM/SVG writes independently of the display refresh rate. Playback and
// capture clocks remain authoritative; callers interpolate using real time.
export class VisualFrameBudget {
  private nextAt: number | undefined;
  constructor(private readonly fps = 30) {}
  take(now: number) {
    const interval = 1000 / this.fps;
    if (this.nextAt === undefined) { this.nextAt = now + interval; return true; }
    if (now + 0.1 < this.nextAt) return false;
    this.nextAt += (Math.floor((now - this.nextAt + 0.1) / interval) + 1) * interval;
    return true;
  }
  reset() { this.nextAt = undefined; }
}
