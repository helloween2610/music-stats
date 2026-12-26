export type PlaybackCompletionSample = {
  identity: string;
  persistentId?: string;
  title?: string;
  artist?: string;
  album?: string;
  duration: number;
  elapsed: number;
  playing: boolean;
};

export type PlaybackCompletionTracker = PlaybackCompletionSample & {
  observedAt: number;
};

export function trackPlaybackCompletion(
  previous: PlaybackCompletionTracker | null,
  sample: PlaybackCompletionSample | null,
  observedAt = Date.now(),
): { tracker: PlaybackCompletionTracker | null; completed?: PlaybackCompletionSample } {
  const elapsedSinceObservation = previous?.playing
    ? Math.max(0, (observedAt - previous.observedAt) / 1000)
    : 0;
  const estimatedElapsed = (previous?.elapsed || 0) + elapsedSinceObservation;
  const reachedNaturalEnd = !!previous?.playing
    && previous.duration > 0
    && estimatedElapsed >= previous.duration - 2.5;

  if (!sample?.identity) return reachedNaturalEnd && previous
    ? { tracker: null, completed: previous }
    : { tracker: null };

  const tracker = { ...sample, observedAt };
  if (!previous) return { tracker };

  const identityChanged = previous.identity !== sample.identity;
  const repeatedSameSong = !identityChanged && reachedNaturalEnd
    && sample.playing
    && sample.elapsed <= 5
    && sample.elapsed + Math.max(5, previous.duration * .5) < previous.elapsed;
  const stoppedAtEnd = !identityChanged && previous.playing && !sample.playing
    && sample.duration > 0 && sample.elapsed >= sample.duration - 2.5;

  return reachedNaturalEnd && (identityChanged || repeatedSameSong || stoppedAtEnd)
    ? { tracker, completed: previous }
    : { tracker };
}
