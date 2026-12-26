import { DayReplayScreen } from '@/screens/day-replay';
import type { Ctx, VM } from '@/vm';

export function InsightsScreen({ vm, c }: { vm: VM; c: Ctx }) {
  return <DayReplayScreen vm={vm} c={c} />;
}

export default InsightsScreen;
