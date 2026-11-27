import { GravityEstimator, type AccelerationReading } from "./GravityEstimator";
import { roverFrameFromPhone } from "./phoneFrame";
import { GNC_GRAVITY_MAX_AGE_MS, type SensorSnapshot } from "./types";

interface OrientationEventLike extends Event {
  alpha: number | null;
  beta: number | null;
  gamma: number | null;
  absolute: boolean;
}

interface MotionEventLike extends Event {
  accelerationIncludingGravity?: AccelerationReading | null;
  acceleration?: AccelerationReading | null;
}

export interface PhoneSensorEnvironment {
  secureContext: boolean;
  target: EventTarget;
  geolocation?: Pick<Geolocation, "watchPosition" | "clearWatch">;
  requestOrientationPermission?: () => Promise<string>;
  requestMotionPermission?: () => Promise<string>;
  now(): number;
}

export class PhoneSensors {
  #snapshot: SensorSnapshot = { position: null, heading: null, gravity: null, error: null };
  #watch: number | null = null;
  #generation = 0;
  #running = false;
  readonly #gravityEstimator = new GravityEstimator();
  #orientation: { alpha: number; beta: number; gamma: number; timestampMs: number } | null = null;

  constructor(
    private readonly onChange: (snapshot: SensorSnapshot) => void,
    private readonly environment: PhoneSensorEnvironment = browserEnvironment(),
  ) {}

  async start(): Promise<void> {
    this.stop();
    if (!this.environment.secureContext) throw new Error("sensors_require_https");
    const generation = this.#generation;
    // Start both permission requests inside the same user activation.
    const [orientationPermission, motionPermission] = await Promise.all([
      this.environment.requestOrientationPermission?.() ?? "granted",
      this.environment.requestMotionPermission?.() ?? "granted",
    ]);
    if (orientationPermission !== "granted") throw new Error("orientation_permission_denied");
    if (motionPermission !== "granted") throw new Error("motion_permission_denied");
    if (generation !== this.#generation) return;
    this.#running = true;
    this.environment.target.addEventListener("deviceorientationabsolute", this.#handleOrientation);
    this.environment.target.addEventListener("deviceorientation", this.#handleOrientation);
    this.environment.target.addEventListener("devicemotion", this.#handleMotion);
    if (this.environment.geolocation) {
      this.#watch = this.environment.geolocation.watchPosition(
        (position) => {
          if (!this.#running || generation !== this.#generation) return;
          this.#snapshot = {
            ...this.#snapshot,
            position: {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              accuracyM: position.coords.accuracy,
              timestampMs: position.timestamp,
            },
            positionError: null,
          };
          this.onChange(this.#snapshot);
        },
        (error) => {
          if (!this.#running || generation !== this.#generation) return;
          this.#snapshot = { ...this.#snapshot, position: null, positionError: `geolocation_error_${error.code}` };
          this.onChange(this.#snapshot);
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      );
    } else {
      this.#snapshot = { ...this.#snapshot, positionError: "geolocation_unavailable" };
      this.onChange(this.#snapshot);
    }
  }

  stop(): void {
    this.#running = false;
    this.#generation++;
    if (this.#watch !== null) this.environment.geolocation?.clearWatch(this.#watch);
    this.#watch = null;
    this.environment.target.removeEventListener("deviceorientationabsolute", this.#handleOrientation);
    this.environment.target.removeEventListener("deviceorientation", this.#handleOrientation);
    this.environment.target.removeEventListener("devicemotion", this.#handleMotion);
    this.#orientation = null;
    this.#gravityEstimator.reset();
    this.#snapshot = { position: null, heading: null, gravity: null, error: null };
    this.onChange(this.#snapshot);
  }

  readonly #handleOrientation = (raw: Event): void => {
    const event = raw as OrientationEventLike;
    // Relative/game orientation cannot supply a north-referenced vehicle yaw.
    if (!this.#running || event.absolute !== true) return;
    if (event.alpha === null || event.beta === null || event.gamma === null ||
        ![event.alpha, event.beta, event.gamma].every(Number.isFinite)) {
      this.#orientation = null;
      this.#updateHeading("invalid_orientation");
    } else {
      this.#orientation = { alpha: event.alpha, beta: event.beta, gamma: event.gamma, timestampMs: this.environment.now() };
      this.#updateHeading();
    }
  };

  readonly #handleMotion = (raw: Event): void => {
    if (!this.#running) return;
    const event = raw as MotionEventLike;
    const gravity = this.#gravityEstimator.update(
      event.accelerationIncludingGravity ?? null, event.acceleration ?? null, this.environment.now(),
    );
    this.#snapshot = { ...this.#snapshot, gravity };
    this.#updateHeading(gravity ? undefined : "invalid_gravity");
  };

  #updateHeading(error?: string): void {
    const orientation = this.#orientation;
    const gravity = this.#snapshot.gravity;
    if (!error && !orientation) error = "absolute_orientation_unavailable";
    if (!error && (!gravity || this.environment.now() < gravity.timestampMs ||
        this.environment.now() - gravity.timestampMs > GNC_GRAVITY_MAX_AGE_MS)) error = "gravity_unavailable_or_stale";
    if (!error && orientation && gravity && Math.abs(orientation.timestampMs - gravity.timestampMs) > GNC_GRAVITY_MAX_AGE_MS) {
      error = "orientation_motion_unsynchronized";
    }
    if (!error && orientation && gravity) {
      const result = roverFrameFromPhone(orientation.alpha, orientation.beta, orientation.gamma, gravity.up);
      if (result.valid) {
        this.#snapshot = {
          ...this.#snapshot,
          heading: {
            headingDeg: result.frame.headingDeg,
            betaDeg: orientation.beta,
            gammaDeg: orientation.gamma,
            timestampMs: orientation.timestampMs,
            gravityTimestampMs: gravity.timestampMs,
            forwardElevationDeg: result.frame.forwardElevationDeg,
            phoneUpAxis: result.frame.phoneUpAxis,
          },
          headingError: null,
        };
      } else error = result.reason;
    }
    if (error) this.#snapshot = { ...this.#snapshot, heading: null, headingError: error };
    this.onChange(this.#snapshot);
  }
}

function browserEnvironment(): PhoneSensorEnvironment {
  const orientation = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
    requestPermission?: (absolute?: boolean) => Promise<string>;
  };
  const motion = window.DeviceMotionEvent as typeof DeviceMotionEvent & {
    requestPermission?: () => Promise<string>;
  };
  return {
    secureContext: window.isSecureContext,
    target: window,
    geolocation: navigator.geolocation,
    requestOrientationPermission: orientation?.requestPermission
      ? () => orientation.requestPermission!(true)
      : undefined,
    requestMotionPermission: motion?.requestPermission ? () => motion.requestPermission!() : undefined,
    now: Date.now,
  };
}
