import { unit, vectorLength } from "./phoneFrame";
import type { GravitySample, Vector3 } from "./types";

export type AccelerationReading = { x: number | null; y: number | null; z: number | null };

export class GravityEstimator {
  #filtered: Vector3 | null = null;
  #lastAtMs: number | null = null;

  reset(): void { this.#filtered = null; this.#lastAtMs = null; }

  update(
    includingGravity: AccelerationReading | null,
    linearAcceleration: AccelerationReading | null,
    timestampMs: number,
  ): GravitySample | null {
    const invalid = () => { this.reset(); return null; };
    if (!finiteVector(includingGravity) || !Number.isFinite(timestampMs)) return invalid();
    const rawMagnitude = vectorLength(includingGravity);
    if (rawMagnitude < 7 || rawMagnitude > 13) return invalid();
    const compensated = finiteVector(linearAcceleration);
    let gravity: Vector3;
    if (compensated) {
      gravity = {
        x: includingGravity.x - linearAcceleration.x,
        y: includingGravity.y - linearAcceleration.y,
        z: includingGravity.z - linearAcceleration.z,
      };
    } else {
      const elapsedMs = this.#lastAtMs === null ? Infinity : timestampMs - this.#lastAtMs;
      // Raw specific force includes vehicle acceleration: smooth it, but never
      // bridge a sensor outage or a clock discontinuity with an old estimate.
      const weight = elapsedMs <= 0 || elapsedMs > 500 ? 1 : 1 - Math.exp(-elapsedMs / 250);
      const previous = this.#filtered ?? includingGravity;
      gravity = {
        x: previous.x + weight * (includingGravity.x - previous.x),
        y: previous.y + weight * (includingGravity.y - previous.y),
        z: previous.z + weight * (includingGravity.z - previous.z),
      };
    }
    const magnitude = vectorLength(gravity);
    const up = unit(gravity);
    if (!up || magnitude < 7 || magnitude > 13) return invalid();
    this.#filtered = gravity;
    this.#lastAtMs = timestampMs;
    // W3C accelerationIncludingGravity points UP for a stationary device.
    return { up, magnitude, timestampMs, source: compensated ? "compensated" : "low_pass" };
  }
}

function finiteVector(value: AccelerationReading | null): value is Vector3 {
  return value !== null && [value.x, value.y, value.z].every((v) => typeof v === "number" && Number.isFinite(v));
}
