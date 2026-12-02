/** Exact percent <-> fraction string math for money inputs (no floats). */

export function isPercentageInRange(raw: string): boolean {
  const s = raw.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return false;
  const [intRaw, fracRaw = ""] = s.split(".");
  const intClean = intRaw.replace(/^0+/, "") || "0";
  if (intClean.length > 3) return false;
  if (intClean.length < 3) return true;
  if (intClean !== "100") return false;
  return /^0*$/.test(fracRaw);
}

/**
 * Convert a percentage string (e.g. "5", "12.5", "100") to a decimal fraction
 * string (e.g. "0.05", "0.125", "1.00") via exact decimal-point shifting.
 */
export function percentToDecimalFraction(raw: string): string {
  const s = raw.trim();
  if (!s) return "0";
  const [intRaw, fracRaw = ""] = s.split(".");
  const intPart = intRaw === "" ? "0" : intRaw;
  const padded = intPart.length < 3 ? intPart.padStart(3, "0") : intPart;
  const shiftedInt = padded.slice(0, -2).replace(/^0+(?=\d)/, "") || "0";
  const shiftedFrac = `${padded.slice(-2)}${fracRaw}`;
  return `${shiftedInt}.${shiftedFrac}`;
}
