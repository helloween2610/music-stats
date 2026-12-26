/** Fixed per-session denominator & position credit. Keep integer milli-plays across transports. */
export type SleepListeningModeKind = 'sleep' | 'read' | 'work';
export type SleepListeningContext = {
  sessionId: string;
  queueCount: number;
  activatedAt: number;
  mode?: SleepListeningModeKind;
  sessionPosition?: number;
};

export const READ_POSITION_CREDITS = [700, 600, 500] as const;
export const WORK_POSITION_CREDITS = [500, 400, 300] as const;

export function sleepCreditMilli(
  queueCount: number,
  mode: SleepListeningModeKind = 'sleep',
  sessionPosition?: number,
): number {
  const pos = Number.isSafeInteger(sessionPosition) && (sessionPosition as number) >= 1
    ? (sessionPosition as number)
    : undefined;
  if (mode === 'read') {
    if (pos !== undefined) {
      if (pos === 1) return READ_POSITION_CREDITS[0];
      if (pos === 2) return READ_POSITION_CREDITS[1];
      return READ_POSITION_CREDITS[2];
    }
    return 600;
  }
  if (mode === 'work') {
    if (pos !== undefined) {
      if (pos === 1) return WORK_POSITION_CREDITS[0];
      if (pos === 2) return WORK_POSITION_CREDITS[1];
      return WORK_POSITION_CREDITS[2];
    }
    return 400;
  }
  if (!Number.isSafeInteger(queueCount) || queueCount < 1) throw new Error('invalid_sleep_queue_count');
  if (pos !== undefined) {
    if (queueCount === 3) return pos === 1 ? 500 : pos === 2 ? 300 : 100;
    if (queueCount === 5) return pos === 1 ? 400 : pos === 2 ? 300 : 100;
  }
  return Math.max(100, Math.round(10 / queueCount) * 100);
}

export function normalizeSleepContext(input: unknown): SleepListeningContext | null {
  const row = input as Partial<SleepListeningContext> | null;
  if (!row || typeof row.sessionId !== 'string' || !/^sleep:[A-Za-z0-9-]{8,80}$/.test(row.sessionId)
    || !Number.isSafeInteger(row.queueCount) || row.queueCount! < 1 || row.queueCount! > 100000
    || !Number.isSafeInteger(row.activatedAt) || row.activatedAt! < 1) return null;
  const mode = row.mode === 'read' ? 'read' : row.mode === 'work' ? 'work' : undefined;
  const sessionPosition = Number.isSafeInteger(row.sessionPosition) && row.sessionPosition! >= 1 && row.sessionPosition! <= 100000
    ? row.sessionPosition! : undefined;
  return {
    sessionId: row.sessionId,
    queueCount: row.queueCount!,
    activatedAt: row.activatedAt!,
    ...(mode ? { mode } : {}),
    ...(sessionPosition !== undefined ? { sessionPosition } : {}),
  };
}
