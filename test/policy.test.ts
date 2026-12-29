import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/policy.ts";

test("permission gate: clinical chart", () => {
  assert.equal(decide("nurse", "read_chart").allowed, true);
  assert.equal(decide("physician", "read_chart").allowed, true);
  assert.equal(decide("pharmacist", "read_chart").allowed, false);
  assert.equal(decide("billing", "read_chart").allowed, false);
});

test("promotion rules: only physician", () => {
  assert.equal(decide("physician", "promote").allowed, true);
  assert.equal(decide("nurse", "promote").allowed, false);
  assert.equal(decide("pharmacist", "promote").allowed, false);
  assert.equal(decide("billing", "promote").allowed, false);
});

test("collective learning excludes billing", () => {
  assert.equal(decide("pharmacist", "read_collective").allowed, true);
  assert.equal(decide("billing", "read_collective").allowed, false);
});

test("billing record is billing only", () => {
  assert.equal(decide("billing", "read_billing").allowed, true);
  assert.equal(decide("physician", "read_billing").allowed, false);
});
