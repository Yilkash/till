/** Only explicit monetary values are candidates. Bare invoice IDs and quantities are never money. */
export function explicitAmounts(text: string): string[] {
  const amounts = new Set<string>();
  const number = "(\\d{1,6}(?:\\.\\d{1,2})?)";
  const patterns = [new RegExp(`(?:\\$|\\b(?:t?usd8?|dollars?)\\s+)${number}(?!\\d|[.,]\\d)`, "gi"), new RegExp(`(?<![\\d.,])${number}\\s*(?:t?usd8?|dollars?)\\b`, "gi")];
  for (const pattern of patterns) for (const m of text.matchAll(pattern)) {
    const cents = Math.round(Number(m[1]) * 100);
    if (cents > 0) amounts.add((cents / 100).toFixed(2));
  }
  return [...amounts];
}
export function unambiguousAmount(text: string): string | undefined {
  const amounts = explicitAmounts(text);
  return amounts.length === 1 ? amounts[0] : undefined;
}
