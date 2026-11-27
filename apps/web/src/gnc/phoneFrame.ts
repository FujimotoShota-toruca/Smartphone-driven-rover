import { wrapHeading } from "./guidance";
import { GNC_MAX_FORWARD_ELEVATION_DEG, type PhoneUpAxis, type Vector3 } from "./types";

export interface RoverPhoneFrame {
  headingDeg: number;
  forwardElevationDeg: number;
  phoneUpAxis: PhoneUpAxis;
  // Rows of R_rover_from_phone: rover X forward, Y right, Z down (FRD).
  forwardInPhone: Vector3;
  rightInPhone: Vector3;
  downInPhone: Vector3;
}

export type PhoneFrameResult =
  | { valid: true; frame: RoverPhoneFrame }
  | { valid: false; reason: string };

export function roverFrameFromPhone(
  alphaDeg: number, betaDeg: number, gammaDeg: number, measuredUp: Vector3,
): PhoneFrameResult {
  if (![alphaDeg, betaDeg, gammaDeg, ...Object.values(measuredUp)].every(Number.isFinite)) {
    return { valid: false, reason: "invalid_orientation" };
  }
  const up = unit(measuredUp);
  if (!up) return { valid: false, reason: "invalid_gravity" };
  const alpha = alphaDeg * Math.PI / 180;
  const beta = betaDeg * Math.PI / 180;
  const gamma = gammaDeg * Math.PI / 180;
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const cg = Math.cos(gamma), sg = Math.sin(gamma);

  // W3C R_earth_from_phone = Rz(alpha) Rx(beta) Ry(gamma).
  // R's north/up rows express those world axes in phone coordinates.
  const north = { x: cg * sa + ca * sb * sg, y: ca * cb, z: sa * sg - ca * sb * cg };
  const orientationUp = { x: -cb * sg, y: sb, z: cb * cg };
  if (dot(up, orientationUp) < Math.cos(30 * Math.PI / 180)) {
    return { valid: false, reason: "orientation_gravity_disagreement" };
  }

  // The phone's rear normal is fixed; portrait/landscape is not a mount setting.
  const forward = { x: 0, y: 0, z: -1 };
  const vertical = dot(forward, up);
  const forwardElevationDeg = Math.asin(Math.max(-1, Math.min(1, vertical))) * 180 / Math.PI;
  if (Math.abs(forwardElevationDeg) > GNC_MAX_FORWARD_ELEVATION_DEG) {
    return { valid: false, reason: "forward_tilt_exceeded" };
  }
  const horizontalForward = unit(projectHorizontal(forward, up));
  const horizontalNorth = unit(projectHorizontal(north, up));
  if (!horizontalForward || !horizontalNorth) return { valid: false, reason: "heading_projection_unavailable" };
  const east = cross(horizontalNorth, up);
  const headingDeg = wrapHeading(Math.atan2(dot(horizontalForward, east), dot(horizontalForward, horizontalNorth)) * 180 / Math.PI);
  const right = unit(cross(forward, up));
  if (!right) return { valid: false, reason: "invalid_gravity" };

  return { valid: true, frame: {
    headingDeg,
    forwardElevationDeg,
    phoneUpAxis: dominantUpAxis(up),
    forwardInPhone: forward,
    rightInPhone: right,
    downInPhone: cross(forward, right),
  } };
}

export function vectorLength(value: Vector3): number {
  return Math.hypot(value.x, value.y, value.z);
}

export function unit(value: Vector3): Vector3 | null {
  const magnitude = vectorLength(value);
  if (!Number.isFinite(magnitude) || magnitude < 1e-6) return null;
  return { x: value.x / magnitude, y: value.y / magnitude, z: value.z / magnitude };
}

export function dominantUpAxis(up: Vector3): PhoneUpAxis {
  const axis = (Object.keys(up) as Array<keyof Vector3>).reduce((best, key) => Math.abs(up[key]) > Math.abs(up[best]) ? key : best, "x");
  return `${up[axis] >= 0 ? "+" : "-"}${axis.toUpperCase()}` as PhoneUpAxis;
}

function dot(a: Vector3, b: Vector3): number { return a.x * b.x + a.y * b.y + a.z * b.z; }

function cross(a: Vector3, b: Vector3): Vector3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function projectHorizontal(value: Vector3, up: Vector3): Vector3 {
  const vertical = dot(value, up);
  return { x: value.x - vertical * up.x, y: value.y - vertical * up.y, z: value.z - vertical * up.z };
}
