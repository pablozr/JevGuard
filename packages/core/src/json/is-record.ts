/**
 * A parsed JSON object, as opposed to an array, `null` or a primitive.
 *
 * Every package used to carry its own copy of this predicate — twelve of them, all
 * identical — so a change to what counts as a record had to be found in twelve places.
 * Parsed external JSON is the one shape every layer has to agree on, so the predicate
 * lives here once.
 */
export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
