import { wrapHeading } from "./guidance";
import type { GncOutput } from "./types";

export interface HumanInstruction {
  action: "waiting" | "stop" | "goal" | "forward" | "bear_left" | "bear_right" | "turn_left" | "turn_right";
  label: string;
  relativeDeg: number | null;
  travelBearingDeg: number | null;
}

export function humanInstruction(output: GncOutput): HumanInstruction {
  const still = (action: HumanInstruction["action"], label: string): HumanInstruction => ({
    action, label, relativeDeg: null, travelBearingDeg: null,
  });
  if (output.status === "goal") return still("goal", "Goal reached / Stop");
  if (output.status === "idle") return still("waiting", "Waiting");
  if (output.status !== "running") return still("stop", "Stop / Guidance unavailable");
  const { forward, clockwiseTurn } = output.demand;
  if (![forward, clockwiseTurn, output.headingDeg, output.command.leftPwm, output.command.rightPwm]
    .every((value) => typeof value === "number" && Number.isFinite(value)) || forward < 0) {
    return still("stop", "Stop / Invalid guidance");
  }
  if (output.command.brake || (output.command.leftPwm === 0 && output.command.rightPwm === 0)) {
    return still("stop", "Stop / No PWM output");
  }
  // Use the mixer's logical inputs, not electrical PWM signs: wiring and
  // per-wheel calibration can reverse or exchange the final motor channels.
  if (forward === 0) {
    if (clockwiseTurn === 0) return still("stop", "Stop");
    return {
      action: clockwiseTurn > 0 ? "turn_right" : "turn_left",
      label: clockwiseTurn > 0 ? "Turn right in place" : "Turn left in place",
      relativeDeg: clockwiseTurn > 0 ? 90 : -90,
      travelBearingDeg: null,
    };
  }
  const relativeDeg = Math.atan2(clockwiseTurn, forward) * 180 / Math.PI;
  const action = Math.abs(relativeDeg) <= 5 ? "forward" : relativeDeg > 0 ? "bear_right" : "bear_left";
  return {
    action,
    label: action === "forward" ? "Walk forward" : action === "bear_right" ? "Bear right" : "Bear left",
    relativeDeg,
    travelBearingDeg: wrapHeading(output.headingDeg! + relativeDeg),
  };
}

export function compassPoint(bearing: number): string {
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(wrapHeading(bearing) / 45) % 8];
}
