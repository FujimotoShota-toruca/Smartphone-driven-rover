import geodesic from "geographiclib-geodesic";

import { createManualDriveCommand } from "../manual/manualDriveCommands";
import { validCoordinate, validTuning, validateGncSettings } from "./gncSettings";
import {
  GNC_TELEMETRY_MAX_AGE_MS,
  GNC_GRAVITY_MAX_AGE_MS,
  GNC_MAX_FORWARD_ELEVATION_DEG,
  stoppedGncOutput,
  type GncInput,
  type GncOutput,
  type PwmTuning,
} from "./types";

export function wrapHeading(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

export function headingError(targetDeg: number, headingDeg: number): number {
  return wrapHeading(targetDeg - headingDeg + 180) - 180;
}

export function navigationToTarget(lat: number, lon: number, targetLat: number, targetLon: number) {
  const inverse = geodesic.Geodesic.WGS84.Inverse(lat, lon, targetLat, targetLon);
  return { distanceM: inverse.s12!, bearingDeg: wrapHeading(inverse.azi1!) };
}

export function evaluateGuidance(input: GncInput): GncOutput {
  const { settings, sensors, nowMs } = input;
  const deny = (reason: string): GncOutput => ({ ...stoppedGncOutput, status: "safe_stop", reason });
  if (!input.visible) return deny("page_hidden");
  if (input.executionTarget !== "human") {
    if (!input.connected) return deny("disconnected");
    if (!input.autonomyTtlSupported) return deny("firmware_autonomy_ttl_required");
    if (input.estop !== "clear") return deny("estop_not_clear");
    if (input.heartbeat !== "ok") return deny("heartbeat_not_ok");
    if (!fresh(input.telemetryAtMs, nowMs, GNC_TELEMETRY_MAX_AGE_MS)) return deny("telemetry_stale");
  }
  const invalidSettings = validateGncSettings(settings);
  if (invalidSettings) return deny(invalidSettings);
  if (!validTuning(input.tuning)) return deny("invalid_pwm_tuning");
  if (sensors.error) return deny(sensors.error);
  const heading = sensors.heading;
  if (!heading) return deny(sensors.headingError ?? "heading_unavailable_or_stale");
  if (!Number.isFinite(heading.headingDeg) || !fresh(heading.timestampMs, nowMs, settings.headingMaxAgeMs)) {
    return deny("heading_unavailable_or_stale");
  }
  if (!fresh(heading.gravityTimestampMs, nowMs, GNC_GRAVITY_MAX_AGE_MS)) return deny("gravity_unavailable_or_stale");
  // Mount orientation in the screen plane is arbitrary; limit vehicle forward
  // elevation instead of Euler beta/gamma (an upright phone has beta=90 deg).
  if (![heading.betaDeg, heading.gammaDeg, heading.forwardElevationDeg].every(Number.isFinite) ||
      Math.abs(heading.forwardElevationDeg) > GNC_MAX_FORWARD_ELEVATION_DEG) return deny("forward_tilt_exceeded");

  const headingDeg = wrapHeading(heading.headingDeg + settings.headingOffsetDeg);
  let distanceM: number | null = null;
  let bearingDeg = settings.targetHeadingDeg;
  if (settings.mode === "gnss_guidance") {
    const position = sensors.position;
    if (!position || !validCoordinate(position.latitude, 90) || !validCoordinate(position.longitude, 180) ||
        !fresh(position.timestampMs, nowMs, settings.positionMaxAgeMs)) return deny("position_unavailable_or_stale");
    if (!Number.isFinite(position.accuracyM) || position.accuracyM < 0 || position.accuracyM > settings.maxPositionAccuracyM) {
      return deny("position_accuracy_exceeded");
    }
    ({ distanceM, bearingDeg } = navigationToTarget(
      position.latitude, position.longitude, settings.targetLatitude!, settings.targetLongitude!,
    ));
    if (!Number.isFinite(distanceM) || !Number.isFinite(bearingDeg)) return deny("invalid_navigation");
    if (distanceM <= settings.goalRadiusM) {
      if (position.accuracyM > settings.goalRadiusM) return deny("goal_accuracy_insufficient");
      return { ...stoppedGncOutput, status: "goal", reason: "goal_reached", distanceM, bearingDeg, headingDeg };
    }
  }

  const errorDeg = headingError(bearingDeg, headingDeg);
  const turnLimit = settings.maxTurnPercent / 100;
  const turn = clamp(settings.headingGain * errorDeg, -turnLimit, turnLimit);
  let forward = settings.cruisePercent / 100;
  if (Math.abs(errorDeg) >= settings.turnInPlaceDeg) forward = 0;
  else forward *= Math.cos(errorDeg * Math.PI / 180);
  if (distanceM !== null) forward *= Math.min(1, distanceM / settings.slowRadiusM);

  return {
    status: "running",
    reason: forward === 0 ? "aligning_heading" : "guidance_active",
    distanceM,
    bearingDeg,
    headingDeg,
    headingErrorDeg: errorDeg,
    demand: { forward, clockwiseTurn: turn },
    command: mixPwm(forward, turn, input.tuning, settings.maxOutputPercent),
  };
}

export function mixPwm(forward: number, clockwiseTurn: number, tuning: PwmTuning, maxPercent: number) {
  const { leftPwmPercent, rightPwmPercent, buttonAssignments } = tuning;
  const drive = createManualDriveCommand(
    buttonAssignments[forward >= 0 ? "forward" : "back"], leftPwmPercent, rightPwmPercent,
  );
  const turn = createManualDriveCommand(
    buttonAssignments[clockwiseTurn >= 0 ? "right" : "left"], leftPwmPercent, rightPwmPercent,
  );
  const left = Math.abs(forward) * drive.leftPwm + Math.abs(clockwiseTurn) * turn.leftPwm;
  const right = Math.abs(forward) * drive.rightPwm + Math.abs(clockwiseTurn) * turn.rightPwm;
  if (left === 0 && right === 0) return { leftPwm: 0, rightPwm: 0, brake: true };
  const limit = maxPercent / 100;
  // Uniform scaling preserves the requested differential-drive curvature.
  const scale = Math.max(1, Math.abs(left) / limit, Math.abs(right) / limit);
  const leftPwm = Number((left / scale).toFixed(4));
  const rightPwm = Number((right / scale).toFixed(4));
  return { leftPwm, rightPwm, brake: leftPwm === 0 && rightPwm === 0 };
}

function fresh(timestamp: number | null, now: number, maxAge: number): boolean {
  return timestamp !== null && Number.isFinite(timestamp) && Number.isFinite(now) && now >= timestamp && now - timestamp <= maxAge;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
