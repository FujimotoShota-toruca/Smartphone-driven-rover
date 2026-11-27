import { describe, expect, it } from "vitest";
import { headingError, wrapHeading } from "../src/gnc/guidance";
import { roverFrameFromPhone } from "../src/gnc/phoneFrame";

const mounts = [
  { name: "top edge up", alpha: 0, beta: 90, gamma: 0, up: { x: 0, y: 1, z: 0 }, axis: "+Y", right: { x: 1, y: 0, z: 0 } },
  { name: "bottom edge up", alpha: 180, beta: -90, gamma: 0, up: { x: 0, y: -1, z: 0 }, axis: "-Y", right: { x: -1, y: 0, z: 0 } },
  { name: "right edge up", alpha: 90, beta: 0, gamma: -90, up: { x: 1, y: 0, z: 0 }, axis: "+X", right: { x: 0, y: -1, z: 0 } },
  { name: "left edge up", alpha: 90, beta: -180, gamma: -90, up: { x: -1, y: 0, z: 0 }, axis: "-X", right: { x: 0, y: 1, z: 0 } },
];

describe("rear-facing rover phone frame", () => {
  for (const mount of mounts) {
    it.each([0, 90, 180, 270])(`${mount.name}: heading %d`, (heading) => {
      const result = roverFrameFromPhone(wrapHeading(mount.alpha - heading), mount.beta, mount.gamma, mount.up);
      expect(result.valid).toBe(true);
      if (!result.valid) return;
      expect(headingError(result.frame.headingDeg, heading)).toBeCloseTo(0, 8);
      expect(result.frame.forwardElevationDeg).toBeCloseTo(0);
      expect(result.frame.phoneUpAxis).toBe(mount.axis);
      expect(result.frame.forwardInPhone).toEqual({ x: 0, y: 0, z: -1 });
      expect(result.frame.rightInPhone.x).toBeCloseTo(mount.right.x);
      expect(result.frame.rightInPhone.y).toBeCloseTo(mount.right.y);
      expect(result.frame.rightInPhone.z).toBeCloseTo(mount.right.z);
    });
  }

  it("uses all three orientation angles and horizontal projection on a slope", () => {
    const result = roverFrameFromPhone(0, 30, 60, { x: -0.75, y: 0.5, z: Math.sqrt(3) / 4 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.frame.headingDeg).toBeCloseTo(286.10211375);
    expect(result.frame.forwardElevationDeg).toBeCloseTo(-25.65890627);
    const { forwardInPhone: x, rightInPhone: y, downInPhone: z } = result.frame;
    expect(x.x * y.x + x.y * y.y + x.z * y.z).toBeCloseTo(0);
    expect(y.x * z.x + y.y * z.y + y.z * z.z).toBeCloseTo(0);
    expect(Math.hypot(z.x, z.y, z.z)).toBeCloseTo(1);
  });

  it("rejects a vertical rear normal, invalid data and gravity disagreement", () => {
    expect(roverFrameFromPhone(0, 0, 0, { x: 0, y: 0, z: 1 })).toMatchObject({ valid: false, reason: "forward_tilt_exceeded" });
    expect(roverFrameFromPhone(0, 90, 0, { x: 0, y: -1, z: 0 })).toMatchObject({ valid: false, reason: "orientation_gravity_disagreement" });
    expect(roverFrameFromPhone(NaN, 90, 0, { x: 0, y: 1, z: 0 }).valid).toBe(false);
    expect(roverFrameFromPhone(0, 90, 0, { x: 0, y: 0, z: 0 }).valid).toBe(false);
  });
});
