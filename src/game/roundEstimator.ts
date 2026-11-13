export function estimateRoundLength(lengths: number[]) {
  const usable = lengths.filter(length => length >= 2).slice(-6);
  if (usable.length === 0) return null;
  return usable.reduce((estimate, length, index) => {
    if (index < 2) return (estimate + length) / 2;
    const sample = Math.min(estimate * 2, Math.max(estimate / 2, length));
    return estimate * 0.65 + sample * 0.35;
  });
}
