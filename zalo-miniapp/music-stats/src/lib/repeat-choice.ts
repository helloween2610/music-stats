/** Choosing a mode never starts playback. A separate hold toggles it. */
export type RepeatChoice = 'all' | 'one' | 'stop-after-current';
export function nextRepeatChoice(current: RepeatChoice, supportsStop: boolean): RepeatChoice {
  const choices: RepeatChoice[] = supportsStop ? ['all', 'one', 'stop-after-current'] : ['all', 'one'];
  return choices[(choices.indexOf(current) + 1) % choices.length];
}
export function repeatChoiceLabel(choice: RepeatChoice): string {
  return choice === 'all' ? 'Lặp tất cả' : choice === 'one' ? 'Lặp một bài' : 'Hết bài thì dừng';
}
