// Leaf numeric helpers -- import nothing, so anything may import from here
// without creating a cycle.

export function round2(n) {
  if (!Number.isFinite(n)) throw new RangeError("Quantity must be finite.");
  // Avoid overflowing an otherwise finite value by multiplying it by 100.
  return Number((n + Number.EPSILON).toFixed(2));
}

/** JSON turns NaN and infinity into null. Reject them before persistence or export. */
export function assertFiniteNumbers(value, path = "value", seen = new WeakSet()) {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new RangeError(`${path} must be finite.`);
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) assertFiniteNumbers(child, `${path}.${key}`, seen);
}

/** Guarded display formatter: a missing/non-numeric value renders "0". */
export const num = (v, d = 1) =>
  (Number(v) || 0).toLocaleString("en-US", { maximumFractionDigits: d });

/** True for a value that is a real, finite number (0 included). */
export const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Coerce a stored field to a number, or `null` when the field is ABSENT.
 * `null`, `undefined` and `""` are absence; everything else is coerced and
 * returned only when it lands on a finite number.
 */
export function numOrNull(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
