// Arrow decimals store a scaled integer. Format exactly, without rounding
// through JavaScript Number or serializing Arrow's quoted toJSON output.
export function decimalText(integer: string, scale: number): string {
  const negative = integer.startsWith('-');
  const digits = integer.replace(/^-/, '').padStart(Math.max(1, scale + 1), '0');
  const text = scale > 0 ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits + '0'.repeat(-scale);
  return negative ? '-' + text : text;
}
