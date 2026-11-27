import { describe, expect, it } from "vitest";
import { GravityEstimator } from "../src/gnc/GravityEstimator";

describe("accelerometer gravity estimate", () => {
  it("subtracts available linear acceleration from specific force", () => {
    const estimator = new GravityEstimator();
    expect(estimator.update({ x: 2, y: 9.81, z: 1 }, { x: 2, y: 0, z: 1 }, 1000))
      .toMatchObject({ up: { x: 0, y: 1, z: 0 }, magnitude: 9.81, source: "compensated" });
  });

  it("low-pass filters raw acceleration when no linear estimate is supplied", () => {
    const estimator = new GravityEstimator();
    estimator.update({ x: 0, y: 9.81, z: 0 }, null, 1000);
    const sample = estimator.update({ x: 2, y: 9.81, z: 0 }, null, 1100)!;
    expect(sample.source).toBe("low_pass");
    expect(sample.up.x).toBeGreaterThan(0);
    expect(sample.up.x).toBeLessThan(2 / Math.hypot(2, 9.81));
  });

  it("does not carry an old mount estimate across a sensor outage", () => {
    const estimator = new GravityEstimator();
    estimator.update({ x: 0, y: 9.81, z: 0 }, null, 1000);
    expect(estimator.update({ x: 0, y: -9.81, z: 0 }, null, 2000)?.up).toEqual({ x: 0, y: -1, z: 0 });
  });

  it("rejects missing, nonfinite, free-fall and excessive-acceleration readings", () => {
    const estimator = new GravityEstimator();
    expect(estimator.update(null, null, 1000)).toBeNull();
    expect(estimator.update({ x: NaN, y: 9.81, z: 0 }, null, 1000)).toBeNull();
    expect(estimator.update({ x: 0, y: 0, z: 0 }, null, 1000)).toBeNull();
    expect(estimator.update({ x: 0, y: 30, z: 0 }, null, 1000)).toBeNull();
  });
});
