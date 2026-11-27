import { describe, expect, it, vi } from "vitest";
import { PhoneSensors, type PhoneSensorEnvironment } from "../src/gnc/PhoneSensors";
import type { SensorSnapshot } from "../src/gnc/types";

describe("PhoneSensors", () => {
  function fixture() {
    let success!: PositionCallback;
    let error!: PositionErrorCallback;
    const target = new EventTarget();
    let nowMs = 1000;
    const watchPosition = vi.fn((onSuccess: PositionCallback, onError?: PositionErrorCallback | null) => {
      success = onSuccess;
      error = onError!;
      return 7;
    });
    const clearWatch = vi.fn();
    const environment: PhoneSensorEnvironment = {
      secureContext: true, target,
      geolocation: { watchPosition, clearWatch },
      now: () => nowMs,
    };
    const samples: SensorSnapshot[] = [];
    const provider = new PhoneSensors((sample) => samples.push(sample), environment);
    return { provider, target, environment, samples, watchPosition, clearWatch,
      time: (value: number) => { nowMs = value; },
      orientation: (alpha = 0, beta = 90) => target.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha, beta, gamma: 0, absolute: true })),
      motion: (x = 0, y = 9.81, z = 0) => target.dispatchEvent(Object.assign(new Event("devicemotion"), {
        accelerationIncludingGravity: { x, y, z }, acceleration: { x: 0, y: 0, z: 0 },
      })),
      fix: (value: GeolocationPosition) => success(value), fail: () => error({ code: 1 } as GeolocationPositionError) };
  }

  it("subscribes only after an explicit start and preserves fix timestamp/accuracy", async () => {
    const f = fixture();
    expect(f.watchPosition).not.toHaveBeenCalled();
    await f.provider.start();
    f.fix({ coords: { latitude: 30, longitude: 130, accuracy: 3 }, timestamp: 900 } as GeolocationPosition);
    expect(f.samples.at(-1)?.position).toEqual({ latitude: 30, longitude: 130, accuracyM: 3, timestampMs: 900 });
    f.provider.stop();
    expect(f.clearWatch).toHaveBeenCalledWith(7);
    expect(f.samples.at(-1)?.position).toBeNull();
    f.fail();
    expect(f.samples.at(-1)?.positionError).toBeUndefined();
  });

  it("uses absolute compass orientation, never relative yaw or GPS course", async () => {
    const f = fixture();
    await f.provider.start();
    f.target.dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: 90, beta: 90, gamma: 0, absolute: false }));
    expect(f.samples.at(-1)?.heading).toBeNull();
    f.orientation(90);
    expect(f.samples.at(-1)?.heading).toBeNull();
    f.motion();
    expect(f.samples.at(-1)?.heading).toEqual({ headingDeg: 270, betaDeg: 90, gammaDeg: 0, timestampMs: 1000,
      gravityTimestampMs: 1000, forwardElevationDeg: 0, phoneUpAxis: "+Y" });
    f.provider.stop();
  });

  it("does not subscribe when permissions are denied or start is cancelled", async () => {
    const f = fixture();
    f.environment.requestOrientationPermission = async () => "denied";
    await expect(f.provider.start()).rejects.toThrow("orientation_permission_denied");
    expect(f.watchPosition).not.toHaveBeenCalled();
    let grant!: (value: string) => void;
    f.environment.requestOrientationPermission = () => new Promise((resolve) => { grant = resolve; });
    const pending = f.provider.start();
    f.provider.stop();
    grant("granted");
    await pending;
    expect(f.watchPosition).not.toHaveBeenCalled();
  });

  it("invalidates a position after permission loss", async () => {
    const f = fixture();
    await f.provider.start();
    f.fix({ coords: { latitude: 30, longitude: 130, accuracy: 3 }, timestamp: 900 } as GeolocationPosition);
    f.fail();
    expect(f.samples.at(-1)).toMatchObject({ position: null, positionError: "geolocation_error_1" });
    f.provider.stop();
  });

  it("obtains the same rear-facing heading with either phone end up", async () => {
    const f = fixture();
    await f.provider.start();
    f.orientation();
    f.motion();
    expect(f.samples.at(-1)?.heading?.headingDeg).toBeCloseTo(0);
    f.orientation(180, -90);
    f.motion(0, -9.81, 0);
    expect(f.samples.at(-1)?.heading).toMatchObject({ headingDeg: 0, phoneUpAxis: "-Y" });
    f.provider.stop();
  });

  it("invalidates stale gravity and does not renew orientation timestamps using motion only", async () => {
    const f = fixture();
    await f.provider.start();
    f.orientation();
    f.motion();
    f.time(1600);
    f.orientation();
    expect(f.samples.at(-1)).toMatchObject({ heading: null, headingError: "gravity_unavailable_or_stale" });
    f.motion();
    expect(f.samples.at(-1)?.heading?.timestampMs).toBe(1600);
    f.time(1800);
    f.motion();
    expect(f.samples.at(-1)?.heading).toMatchObject({ timestampMs: 1600, gravityTimestampMs: 1800 });
    f.time(2200);
    f.motion();
    expect(f.samples.at(-1)).toMatchObject({ heading: null, headingError: "orientation_motion_unsynchronized" });
    f.provider.stop();
  });

  it("rejects motion permission denial and unsubscribes motion on stop", async () => {
    const f = fixture();
    f.environment.requestMotionPermission = async () => "denied";
    await expect(f.provider.start()).rejects.toThrow("motion_permission_denied");
    expect(f.watchPosition).not.toHaveBeenCalled();
    f.environment.requestMotionPermission = async () => "granted";
    await f.provider.start();
    f.orientation();
    f.motion();
    f.provider.stop();
    const count = f.samples.length;
    f.motion();
    expect(f.samples).toHaveLength(count);
    expect(f.samples.at(-1)?.gravity).toBeNull();
  });

  it("invalidates gravity on a missing or implausible accelerometer sample", async () => {
    const f = fixture();
    await f.provider.start();
    f.orientation();
    f.motion();
    f.motion(0, 0, 0);
    expect(f.samples.at(-1)).toMatchObject({ gravity: null, heading: null, headingError: "invalid_gravity" });
    f.provider.stop();
  });
});
