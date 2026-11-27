import { defaultGncSettings } from "../src/gnc/gncSettings";
import type { GncInput } from "../src/gnc/types";

export function makeGncInput(nowMs = 1000): GncInput {
  const settings = defaultGncSettings();
  return {
    settings: { ...settings, targetLatitude: 0.001, targetLongitude: 0 },
    tuning: structuredClone(settings.independentPwm),
    sensors: {
      position: { latitude: 0, longitude: 0, accuracyM: 1, timestampMs: nowMs },
      heading: { headingDeg: 0, betaDeg: 90, gammaDeg: 0, timestampMs: nowMs,
        gravityTimestampMs: nowMs, forwardElevationDeg: 0, phoneUpAxis: "+Y" },
      error: null,
    },
    nowMs,
    connected: true,
    visible: true,
    estop: "clear",
    heartbeat: "ok",
    telemetryAtMs: nowMs,
    autonomyTtlSupported: true,
  };
}
