import { describe, expect, it } from "vitest";
import { evaluateGuidance } from "../src/gnc/guidance";
import { compassPoint, humanInstruction } from "../src/gnc/humanGuidance";
import { stoppedGncOutput } from "../src/gnc/types";
import { makeGncInput } from "./gncFixtures";

describe("human guidance", () => {
  it("uses logical demand despite inverted/swapped PWM channels", () => {
    const input = makeGncInput();
    const forward = evaluateGuidance(input);
    expect(forward.command.rightPwm).toBeLessThan(0);
    expect(humanInstruction(forward)).toMatchObject({ action: "forward", travelBearingDeg: 0 });
    input.tuning.buttonAssignments.forward = "back";
    input.tuning.buttonAssignments.back = "forward";
    const remapped = evaluateGuidance(input);
    expect(remapped.command.leftPwm).toBeLessThan(0);
    expect(humanInstruction(remapped).action).toBe("forward");
  });

  it.each([[90, "turn_right"], [270, "turn_left"]] as const)("turns in place toward %s without a walking bearing", (target, action) => {
    const input = makeGncInput();
    input.settings.mode = "heading_hold";
    input.settings.targetHeadingDeg = target;
    expect(humanInstruction(evaluateGuidance(input))).toMatchObject({ action, travelBearingDeg: null });
  });

  it.each([[10, "bear_right"], [350, "bear_left"]] as const)("indicates a forward curve toward %s", (target, action) => {
    const input = makeGncInput();
    input.settings.mode = "heading_hold";
    input.settings.targetHeadingDeg = target;
    const result = humanInstruction(evaluateGuidance(input));
    expect(result.action).toBe(action);
    expect(result.travelBearingDeg).not.toBeNull();
  });

  it("does not offer walking instructions for zero PWM, arrival, stale or idle output", () => {
    expect(humanInstruction(stoppedGncOutput).action).toBe("waiting");
    expect(humanInstruction({ ...stoppedGncOutput, status: "goal" }).action).toBe("goal");
    expect(humanInstruction({ ...stoppedGncOutput, status: "safe_stop" }).travelBearingDeg).toBeNull();
    const output = evaluateGuidance(makeGncInput());
    expect(humanInstruction({ ...output, command: { leftPwm: 0, rightPwm: 0, brake: true } }).action).toBe("stop");
    expect(humanInstruction({ ...output, demand: { forward: NaN, clockwiseTurn: 0 } }).action).toBe("stop");
  });

  it("keeps navigation and sensor checks in human mode without requiring a rover", () => {
    const input = makeGncInput();
    input.executionTarget = "human";
    input.connected = false;
    input.estop = "latched";
    input.heartbeat = "timeout";
    input.autonomyTtlSupported = false;
    input.telemetryAtMs = null;
    expect(evaluateGuidance(input).status).toBe("running");
    input.sensors.position!.accuracyM = 100;
    expect(evaluateGuidance(input).reason).toBe("position_accuracy_exceeded");
    input.sensors.position!.accuracyM = 1;
    input.sensors.heading!.timestampMs = -1000;
    expect(evaluateGuidance(input).reason).toBe("heading_unavailable_or_stale");
  });

  it("wraps cardinal directions at north", () => {
    expect(compassPoint(359)).toBe("N");
    expect(compassPoint(90)).toBe("E");
    expect(compassPoint(-90)).toBe("W");
  });
});
