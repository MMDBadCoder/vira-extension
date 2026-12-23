const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const emoji = /\p{Emoji_Presentation}|\p{Regional_Indicator}|\u20e3|\p{Emoji}\ufe0f/u;

export function lostEmoji(original: string, result: string): boolean {
  const counts = new Map<string, number>();
  for (const { segment } of graphemes.segment(result)) {
    if (emoji.test(segment)) counts.set(segment, (counts.get(segment) ?? 0) + 1);
  }
  for (const { segment } of graphemes.segment(original)) {
    if (!emoji.test(segment)) continue;
    const available = counts.get(segment) ?? 0;
    if (!available) return true;
    counts.set(segment, available - 1);
  }
  return false;
}
