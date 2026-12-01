import type { ManualButtonAssignments, ManualPwmCommand } from "../manual/manualDriveCommands";

export type GncMode = "gnss_guidance" | "heading_hold";
export type GncStatus = "idle" | "running" | "goal" | "safe_stop";
export type GncExecutionTarget = "human" | "rover";

export interface PwmTuning {
  leftPwmPercent: number;
  rightPwmPercent: number;
  buttonAssignments: ManualButtonAssignments;
}

export interface GncSettings {
  mode: GncMode;
  targetLatitude: number | null;
  targetLongitude: number | null;
  targetHeadingDeg: number;
  headingOffsetDeg: number;
  headingGain: number;
  cruisePercent: number;
  maxTurnPercent: number;
  maxOutputPercent: number;
  turnInPlaceDeg: number;
  goalRadiusM: number;
  slowRadiusM: number;
  maxPositionAccuracyM: number;
  positionMaxAgeMs: number;
  headingMaxAgeMs: number;
  shareManualPwm: boolean;
  independentPwm: PwmTuning;
}

export interface PositionSample {
  latitude: number;
  longitude: number;
  accuracyM: number;
  timestampMs: number;
}

export interface HeadingSample {
  headingDeg: number;
  betaDeg: number;
  gammaDeg: number;
  timestampMs: number;
  gravityTimestampMs: number;
  forwardElevationDeg: number;
  phoneUpAxis: PhoneUpAxis;
}

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export type PhoneUpAxis = "+X" | "-X" | "+Y" | "-Y" | "+Z" | "-Z";

export interface GravitySample {
  up: Vector3;
  magnitude: number;
  timestampMs: number;
  source: "compensated" | "low_pass";
}

export interface SensorSnapshot {
  position: PositionSample | null;
  heading: HeadingSample | null;
  error: string | null;
  positionError?: string | null;
  headingError?: string | null;
  gravity?: GravitySample | null;
}

export interface GncInput {
  executionTarget?: GncExecutionTarget;
  settings: GncSettings;
  tuning: PwmTuning;
  sensors: SensorSnapshot;
  nowMs: number;
  connected: boolean;
  visible: boolean;
  estop: string;
  heartbeat: string;
  telemetryAtMs: number | null;
  autonomyTtlSupported: boolean;
}

export interface GncOutput {
  status: GncStatus;
  reason: string;
  distanceM: number | null;
  bearingDeg: number | null;
  headingDeg: number | null;
  headingErrorDeg: number | null;
  demand: { forward: number; clockwiseTurn: number };
  command: ManualPwmCommand;
}

export const GNC_PERIOD_MS = 150;
export const GNC_TTL_MS = 300;
export const GNC_TELEMETRY_MAX_AGE_MS = 2500;
export const GNC_GRAVITY_MAX_AGE_MS = 500;
export const GNC_MAX_FORWARD_ELEVATION_DEG = 45;

export const stoppedGncOutput: GncOutput = {
  status: "idle",
  reason: "not_started",
  distanceM: null,
  bearingDeg: null,
  headingDeg: null,
  headingErrorDeg: null,
  demand: { forward: 0, clockwiseTurn: 0 },
  command: { leftPwm: 0, rightPwm: 0, brake: true },
};
