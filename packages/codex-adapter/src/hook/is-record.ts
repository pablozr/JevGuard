/**
 * A parsed JSON object, as opposed to an array, `null` or a primitive.
 *
 * The Codex adapter does not depend on `@jevguard/core` yet (that is the M5 work), so
 * it keeps this one copy instead of importing the shared predicate.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
