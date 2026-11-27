import {
  defaultManualButtonAssignments,
  manualDriveDirections,
} from "../manual/manualDriveCommands";
import type { GncSettings, PwmTuning } from "./types";

export const GNC_SETTINGS_KEY = "rover_gnc_settings_v1";

export function defaultGncSettings(): GncSettings {
  return {
    mode: "gnss_guidance",
    targetLatitude: null,
    targetLongitude: null,
    targetHeadingDeg: 0,
    headingOffsetDeg: 0,
    headingGain: 0.015,
    cruisePercent: 30,
    maxTurnPercent: 25,
    maxOutputPercent: 30,
    turnInPlaceDeg: 45,
    goalRadiusM: 5,
    slowRadiusM: 15,
    maxPositionAccuracyM: 10,
    positionMaxAgeMs: 5000,
    headingMaxAgeMs: 1500,
    shareManualPwm: true,
    independentPwm: {
      leftPwmPercent: 50,
      rightPwmPercent: 50,
      buttonAssignments: { ...defaultManualButtonAssignments },
    },
  };
}

const ranges = {
  targetHeadingDeg: [0, 359.999],
  headingOffsetDeg: [-180, 180],
  headingGain: [0.0001, 0.1],
  cruisePercent: [0, 100],
  maxTurnPercent: [0, 100],
  maxOutputPercent: [1, 100],
  turnInPlaceDeg: [5, 90],
  goalRadiusM: [1, 100],
  slowRadiusM: [2, 200],
  maxPositionAccuracyM: [1, 100],
  positionMaxAgeMs: [1000, 15000],
  headingMaxAgeMs: [250, 3000],
} as const;

export function validateGncSettings(settings: GncSettings): string | null {
  if (settings.mode !== "gnss_guidance" && settings.mode !== "heading_hold") return "invalid_mode";
  for (const key of Object.keys(ranges) as Array<keyof typeof ranges>) {
    const [min, max] = ranges[key];
    const value = settings[key];
    if (!Number.isFinite(value) || value < min || value > max) return `invalid_${key}`;
  }
  if (settings.slowRadiusM <= settings.goalRadiusM) return "slow_radius_must_exceed_goal_radius";
  if (!settings.shareManualPwm && !validTuning(settings.independentPwm)) return "invalid_pwm_tuning";
  if (settings.mode === "gnss_guidance") {
    if (!validCoordinate(settings.targetLatitude, 90)) return "invalid_target_latitude";
    if (!validCoordinate(settings.targetLongitude, 180)) return "invalid_target_longitude";
  }
  return null;
}

export function validTuning(value: PwmTuning): boolean {
  const valuesValid = [value.leftPwmPercent, value.rightPwmPercent].every(
    (v) => Number.isFinite(v) && v >= 0 && v <= 100,
  ) && manualDriveDirections.every(
    (button) => manualDriveDirections.includes(value.buttonAssignments[button]),
  );
  if (!valuesValid) return false;
  const assignment = value.buttonAssignments;
  const opposite = { forward: "back", back: "forward", left: "right", right: "left" };
  return new Set(Object.values(assignment)).size === 4 &&
    assignment.back === opposite[assignment.forward] && assignment.right === opposite[assignment.left];
}

export function validCoordinate(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}

export function loadGncSettings(): GncSettings {
  const defaults = defaultGncSettings();
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(GNC_SETTINGS_KEY) ?? "null");
    if (!isRecord(value)) return defaults;
    const candidate = { ...defaults };
    if (value.mode === "gnss_guidance" || value.mode === "heading_hold") candidate.mode = value.mode;
    for (const key of Object.keys(ranges) as Array<keyof typeof ranges>) {
      const raw = value[key];
      const [min, max] = ranges[key];
      if (typeof raw === "number" && Number.isFinite(raw) && raw >= min && raw <= max) candidate[key] = raw;
    }
    if (validCoordinate(value.targetLatitude, 90)) candidate.targetLatitude = value.targetLatitude;
    if (validCoordinate(value.targetLongitude, 180)) candidate.targetLongitude = value.targetLongitude;
    if (typeof value.shareManualPwm === "boolean") candidate.shareManualPwm = value.shareManualPwm;
    const tuning = value.independentPwm;
    if (isRecord(tuning) && isRecord(tuning.buttonAssignments)) {
      const parsed = tuning as unknown as PwmTuning;
      if (validTuning(parsed)) candidate.independentPwm = structuredClone(parsed);
    }
    if (candidate.slowRadiusM <= candidate.goalRadiusM) {
      candidate.slowRadiusM = Math.max(defaults.slowRadiusM, candidate.goalRadiusM + 1);
    }
    return candidate;
  } catch {
    return defaults;
  }
}

export function saveGncSettings(settings: GncSettings): void {
  try {
    window.localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing or denied storage must not prevent an operator stop.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
