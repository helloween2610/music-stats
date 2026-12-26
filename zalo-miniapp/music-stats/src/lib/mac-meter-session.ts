export type MacMeterMode = 'vu' | 'spectrum';
export class MacMeterSession {
  origin: 'outside' | 'expanded' | null = null;
  mode: MacMeterMode = 'vu';
  private attemptedTrack = '';
  enter(expanded: boolean, track: string) {
    if (!this.origin) this.origin = expanded ? 'expanded' : 'outside';
    this.mode = 'vu';
    this.attemptedTrack = track;
  }
  trackChanged() { this.attemptedTrack = ''; }
  stop() { this.origin = null; this.attemptedTrack = ''; }
  resolve(track: string, available: boolean): 'none' | 'outside' | 'wait' | MacMeterMode {
    if (!this.origin || this.attemptedTrack === track) return 'none';
    this.attemptedTrack = track;
    if (available) return this.mode;
    if (this.origin === 'expanded') return 'wait';
    this.stop();
    return 'outside';
  }
}
