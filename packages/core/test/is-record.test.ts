import { describe, expect, test } from "vitest";
import { isRecord } from "../src/json/is-record";

describe("isRecord", () => {
  test("accepts a plain object", () => {
    expect(isRecord({ a: 1 })).toBe(true);
  });

  test("refuses null, arrays and primitives", () => {
    for (const value of [null, undefined, [], [1], "text", 3, true]) {
      expect(isRecord(value)).toBe(false);
    }
  });

  test("accepts an object without a prototype", () => {
    expect(isRecord(Object.create(null))).toBe(true);
  });
});
