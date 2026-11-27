// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { defaultGncSettings, GNC_SETTINGS_KEY } from "../src/gnc/gncSettings";
import { MockRoverTransport } from "../src/transport/MockRoverTransport";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("App phone GNC integration", () => {
  let root: Root;
  let container: HTMLDivElement;
  let telemetry: ((message: string) => void) | null;
  let positionCallback: PositionCallback;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    localStorage.clear();
    telemetry = null;
    const settings = defaultGncSettings();
    settings.mode = "heading_hold";
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(settings));
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
      watchPosition: vi.fn((success: PositionCallback) => { positionCallback = success; return 1; }),
      clearWatch: vi.fn(),
    } });
    vi.spyOn(MockRoverTransport.prototype, "setTelemetryHandler").mockImplementation((...args: unknown[]) => {
      telemetry = args[0] as typeof telemetry;
    });
    vi.spyOn(MockRoverTransport.prototype, "send");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function button(label: string): HTMLButtonElement {
    const result = [...container.querySelectorAll("button")].find((node) => node.textContent === label);
    if (!result) throw new Error(`Missing button ${label}`);
    return result;
  }

  async function click(label: string) { await act(async () => button(label).click()); }
  function numberInput(label: string): HTMLInputElement {
    const node = [...container.querySelectorAll("label")].find((entry) => entry.textContent === label);
    const input = node?.querySelector("input");
    if (!input) throw new Error(`Missing input ${label}`);
    return input;
  }
  async function fillNumber(label: string, value: string) {
    await act(async () => {
      const input = numberInput(label);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  function sent() { return vi.mocked(MockRoverTransport.prototype.send).mock.calls.map(([packet]) => packet); }
  function drivePackets() { return sent().filter((packet) => packet.msg_type === "cmd_vel"); }
  async function state(estop = "clear", autonomyTtl = true) {
    await act(async () => telemetry?.(JSON.stringify({
      msg_type: "safety_state", estop, heartbeat: "ok", cmd: "inactive", safety_stop: true,
      now_ms: Date.now(), autonomy_ttl: autonomyTtl,
    })));
  }
  async function ready() {
    await act(async () => root.render(<App />));
    await click("Connect");
    await state();
    await click("Enable phone sensors");
    await act(async () => {
      positionCallback({ coords: { latitude: 30, longitude: 130, accuracy: 1 }, timestamp: Date.now() } as GeolocationPosition);
      window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), { alpha: 0, beta: 90, gamma: 0, absolute: true }));
      window.dispatchEvent(Object.assign(new Event("devicemotion"), {
        accelerationIncludingGravity: { x: 0, y: 9.81, z: 0 }, acceleration: { x: 0, y: 0, z: 0 },
      }));
    });
  }

  it("requires explicit start and updated firmware, then sends periodic auto_pwm", async () => {
    await ready();
    expect(drivePackets()).toHaveLength(0);
    await state("clear", false);
    expect(button("Start GNC").disabled).toBe(true);
    await state();
    expect(button("Start GNC").disabled).toBe(false);
    await click("Start GNC");
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(drivePackets()).toHaveLength(3);
    expect(drivePackets()[0]).toMatchObject({
      msg_type: "cmd_vel", ttl_ms: 300,
      payload: { mode: "auto_pwm", right_pwm: -0.15 },
    });
    expect(drivePackets()[0].payload.left_pwm).toBeCloseTo(0.225);
    expect(new TextEncoder().encode(JSON.stringify(drivePackets()[0])).length).toBeLessThanOrEqual(511);
  });

  it("sets and restores a target before connecting without sending drive commands", async () => {
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(defaultGncSettings()));
    await act(async () => root.render(<App />));
    expect(button("Set target").disabled).toBe(true);
    await fillNumber("Target latitude [deg]", "30.001");
    await fillNumber("Target longitude [deg]", "130");
    await fillNumber("Heading Kp [duty/deg]", "0.02");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!).targetLatitude).toBeNull();
    expect(container.textContent).toContain("Target not set");
    await click("Set target");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!)).toMatchObject({ targetLatitude: 30.001, targetLongitude: 130 });
    expect(container.textContent).toContain("Confirmed target: 30.001, 130");
    await act(async () => root.render(<App key="reload" />));
    expect(numberInput("Target latitude [deg]").value).toBe("30.001");
    expect(numberInput("Target longitude [deg]").value).toBe("130");
    expect(drivePackets()).toHaveLength(0);
  });

  it("requires target confirmation, rejects invalid coordinates and blocks unapplied edits", async () => {
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(defaultGncSettings()));
    await ready();
    expect(button("Start GNC").disabled).toBe(true);
    await fillNumber("Target latitude [deg]", "91");
    await fillNumber("Target longitude [deg]", "130");
    expect(button("Set target").disabled).toBe(true);
    await fillNumber("Target latitude [deg]", "30.001");
    expect(button("Start GNC").disabled).toBe(true);
    await click("Set target");
    expect(button("Start GNC").disabled).toBe(false);
    expect(drivePackets()).toHaveLength(0);
    await fillNumber("Target latitude [deg]", "30.002");
    expect(button("Start GNC").disabled).toBe(true);
    expect(container.textContent).toContain("target_changes_not_applied");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!).targetLatitude).toBe(30.001);
    await click("Set target");
    await click("Start GNC");
    expect(drivePackets()).toHaveLength(1);
    expect(button("Set target").matches(":disabled")).toBe(true);
  });

  it("copies a fresh current position into the target draft before explicit confirmation", async () => {
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(defaultGncSettings()));
    await ready();
    await act(async () => vi.advanceTimersByTimeAsync(5100));
    await click("Use current position");
    expect(numberInput("Target latitude [deg]").value).toBe("");
    await act(async () => positionCallback({
      coords: { latitude: 30, longitude: 130, accuracy: 1 }, timestamp: Date.now(),
    } as GeolocationPosition));
    await click("Use current position");
    expect(numberInput("Target latitude [deg]").value).toBe("30");
    expect(numberInput("Target longitude [deg]").value).toBe("130");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!).targetLatitude).toBeNull();
    await click("Set target");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!)).toMatchObject({ targetLatitude: 30, targetLongitude: 130 });
    expect(drivePackets()).toHaveLength(0);
  });

  it("stops for E-stop and neither reset nor reconnect resends drive", async () => {
    await ready();
    await click("Start GNC");
    await click("E-stop");
    const count = drivePackets().length;
    await state("latched");
    await click("Reset E-stop");
    expect(sent().at(-1)?.msg_type).toBe("reset_estop");
    await state("clear");
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(drivePackets()).toHaveLength(count);
    await click("Disconnect");
    await click("Connect");
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(drivePackets()).toHaveLength(count);
  });

  it("has independent PWM tuning when Lv1 sharing is disabled", async () => {
    const settings = defaultGncSettings();
    settings.mode = "heading_hold";
    settings.shareManualPwm = false;
    settings.independentPwm.leftPwmPercent = 10;
    settings.independentPwm.rightPwmPercent = 20;
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem("left_pwm_percent", "100");
    localStorage.setItem("right_pwm_percent", "100");
    await ready();
    expect(container.textContent).toContain("GNC Left output 10%");
    await click("Start GNC");
    expect(drivePackets()[0].payload.left_pwm).toBeCloseTo(0.18);
    expect(drivePackets()[0].payload.right_pwm).toBeCloseTo(-0.03);
    expect(localStorage.getItem("left_pwm_percent")).toBe("100");
  });

  it("keeps rover heading and PWM direction when the phone bottom edge is up", async () => {
    await ready();
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event("deviceorientationabsolute"), {
        alpha: 180, beta: -90, gamma: 0, absolute: true,
      }));
      window.dispatchEvent(Object.assign(new Event("devicemotion"), {
        accelerationIncludingGravity: { x: 0, y: -9.81, z: 0 }, acceleration: { x: 0, y: 0, z: 0 },
      }));
    });
    expect(container.textContent).toContain("Phone up axis-Y");
    expect(button("Start GNC").disabled).toBe(false);
    await click("Start GNC");
    expect(drivePackets()[0].payload.left_pwm).toBeCloseTo(0.225);
    expect(drivePackets()[0].payload.right_pwm).toBeCloseTo(-0.15);
  });

  it("manual direction takes over without subsequent autonomous writes", async () => {
    await ready();
    await click("Start GNC");
    await click("Forward");
    expect(drivePackets().at(-1)?.payload.mode).toBe("manual_pwm");
    const count = drivePackets().length;
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(drivePackets()).toHaveLength(count);
  });

  it("brakes on backgrounding and stays stopped when the page becomes visible", async () => {
    await ready();
    await click("Start GNC");
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(drivePackets().at(-1)?.payload.brake).toBe(true);
    const count = drivePackets().length;
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(drivePackets()).toHaveLength(count);
  });
});
