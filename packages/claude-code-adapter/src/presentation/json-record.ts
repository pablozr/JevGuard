import { isRecord } from "@jevguard/core";

export type JsonRecord = Readonly<Record<string, unknown>>;

export { isRecord };

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** True when `record` has every `required` key and no key outside `required` and `optional`. */
export function hasKeys(
  record: JsonRecord,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(record);

  return (
    required.every((key) => keys.includes(key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
}
