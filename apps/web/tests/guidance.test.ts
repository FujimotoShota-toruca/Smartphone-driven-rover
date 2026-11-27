import { describe, expect, it } from "vitest";
import { evaluateGuidance, headingError, mixPwm, navigationToTarget } from "../src/gnc/guidance";
import { makeGncInput } from "./gncFixtures";

describe("phone guidance", () => {
  it("uses WGS84 distance/bearing and wraps the shortest heading error", () => {
    const result = navigationToTarget(0, 0, 0, 0.001);
    expect(result.distanceM).toBeCloseTo(111.31949, 4);
    expect(result.bearingDeg).toBe(90);
    expect(headingError(1, 359)).toBe(2);
    expect(headingError(359, 1)).toBe(-2);
  });

  it("calculates bounded PWM for a fresh fix and valid vehicle state", () => {
    const result = evaluateGuidance(makeGncInput());
    expect(result.status).toBe("running");
    expect(result.headingErrorDeg).toBeCloseTo(0);
    expect(result.distanceM).toBeGreaterThan(100);
    expect(result.command.leftPwm).toBeCloseTo(0.225);
    expect(result.command.rightPwm).toBeCloseTo(-0.15);
    expect(Math.abs(result.command.leftPwm)).toBeLessThanOrEqual(0.3);
  });

  it("turns both ways using clockwise-positive heading error", () => {
    const right = makeGncInput();
    right.settings.mode = "heading_hold";
    right.settings.targetHeadingDeg = 90;
    const left = structuredClone(right);
    left.settings.targetHeadingDeg = 270;
    const rightResult = evaluateGuidance(right);
    const leftResult = evaluateGuidance(left);
    expect(rightResult.reason).toBe("aligning_heading");
    expect(rightResult.command.leftPwm).toBeLessThan(0);
    expect(leftResult.command.leftPwm).toBeGreaterThan(0);
    expect(rightResult.headingErrorDeg).toBe(90);
    expect(leftResult.headingErrorDeg).toBe(-90);
  });

  it("supports heading hold without GNSS and applies the mount/north offset", () => {
    const input = makeGncInput();
    input.settings.mode = "heading_hold";
    input.sensors.position = null;
    input.settings.headingOffsetDeg = 30;
    input.settings.targetHeadingDeg = 30;
    expect(evaluateGuidance(input)).toMatchObject({ status: "running", headingErrorDeg: 0 });
  });

  it("stops at the target and does not claim arrival with inadequate accuracy", () => {
    const input = makeGncInput();
    input.settings.targetLatitude = 0;
    input.settings.targetLongitude = 0;
    expect(evaluateGuidance(input)).toMatchObject({ status: "goal", command: { brake: true, leftPwm: 0 } });
    input.sensors.position!.accuracyM = 7;
    expect(evaluateGuidance(input).reason).toBe("goal_accuracy_insufficient");
  });

  it.each([
    ["disconnected", (v: ReturnType<typeof makeGncInput>) => { v.connected = false; }],
    ["page_hidden", (v: ReturnType<typeof makeGncInput>) => { v.visible = false; }],
    ["estop_not_clear", (v: ReturnType<typeof makeGncInput>) => { v.estop = "latched"; }],
    ["heartbeat_not_ok", (v: ReturnType<typeof makeGncInput>) => { v.heartbeat = "timeout"; }],
    ["firmware_autonomy_ttl_required", (v: ReturnType<typeof makeGncInput>) => { v.autonomyTtlSupported = false; }],
    ["telemetry_stale", (v: ReturnType<typeof makeGncInput>) => { v.telemetryAtMs = null; }],
    ["heading_unavailable_or_stale", (v: ReturnType<typeof makeGncInput>) => { v.sensors.heading!.timestampMs = -1000; }],
    ["position_unavailable_or_stale", (v: ReturnType<typeof makeGncInput>) => { v.sensors.position!.timestampMs = -5000; }],
    ["position_accuracy_exceeded", (v: ReturnType<typeof makeGncInput>) => { v.sensors.position!.accuracyM = 100; }],
    ["forward_tilt_exceeded", (v: ReturnType<typeof makeGncInput>) => { v.sensors.heading!.forwardElevationDeg = 60; }],
    ["gravity_unavailable_or_stale", (v: ReturnType<typeof makeGncInput>) => { v.sensors.heading!.gravityTimestampMs = 0; }],
    ["invalid_headingGain", (v: ReturnType<typeof makeGncInput>) => { v.settings.headingGain = NaN; }],
    ["invalid_pwm_tuning", (v: ReturnType<typeof makeGncInput>) => { v.tuning.buttonAssignments.back = "forward"; }],
  ])("fails closed: %s", (reason, modify) => {
    const input = makeGncInput();
    modify(input);
    expect(evaluateGuidance(input)).toMatchObject({ status: "safe_stop", reason, command: { brake: true, leftPwm: 0, rightPwm: 0 } });
  });

  it("uses the selected calibration and uniformly limits mixed outputs", () => {
    const input = makeGncInput();
    const zero = { ...input.tuning, leftPwmPercent: 0, rightPwmPercent: 0 };
    expect(mixPwm(1, 1, zero, 30)).toEqual({ leftPwm: 0, rightPwm: 0, brake: true });
    const command = mixPwm(1, 1, input.tuning, 10);
    expect(Math.max(Math.abs(command.leftPwm), Math.abs(command.rightPwm))).toBeCloseTo(0.1);
    const remapped = structuredClone(input.tuning);
    remapped.buttonAssignments.forward = "back";
    expect(mixPwm(1, 0, remapped, 100).leftPwm).toBeLessThan(0);
  });
});
