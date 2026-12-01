import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GncController } from "../src/gnc/GncController";
import { makeGncInput } from "./gncFixtures";

describe("GncController", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1000); });
  afterEach(() => vi.useRealTimers());

  function fixture(sendDrive = vi.fn<() => Promise<void>>(async () => {})) {
    let connected = true;
    const sendStop = vi.fn(async () => undefined);
    const onUpdate = vi.fn();
    const controller = new GncController({
      getInput: () => ({ ...makeGncInput(Date.now()), connected }),
      sendDrive, sendStop, onUpdate,
    });
    return { controller, sendDrive, sendStop, onUpdate, disconnect: () => { connected = false; } };
  }

  it("starts only explicitly, repeats at 150ms and stops without rearming", async () => {
    const f = fixture();
    expect(f.sendDrive).not.toHaveBeenCalled();
    f.controller.start();
    await vi.advanceTimersByTimeAsync(600);
    expect(f.sendDrive).toHaveBeenCalledTimes(5);
    f.controller.stop("operator_stop");
    expect(f.sendStop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.sendDrive).toHaveBeenCalledTimes(5);
  });

  it("disconnect stops and reconnection does not resume control", async () => {
    const f = fixture();
    f.controller.start();
    await vi.advanceTimersByTimeAsync(150);
    f.disconnect();
    await vi.advanceTimersByTimeAsync(150);
    expect(f.controller.isRunning()).toBe(false);
    expect(f.onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ reason: "disconnected" }));
    expect(f.sendStop).toHaveBeenCalledTimes(1);
  });

  it("never accumulates pending PWM writes and fails closed on a slow write", async () => {
    let resolveWrite!: () => void;
    const f = fixture(vi.fn(() => new Promise<void>((resolve) => { resolveWrite = resolve; })));
    f.controller.start();
    await vi.advanceTimersByTimeAsync(600);
    expect(f.sendDrive).toHaveBeenCalledTimes(1);
    expect(f.controller.isRunning()).toBe(false);
    expect(f.sendStop).toHaveBeenCalledWith("command_send_timeout");
    resolveWrite();
    await vi.advanceTimersByTimeAsync(600);
    expect(f.sendDrive).toHaveBeenCalledTimes(1);
  });

  it("rejects a delayed control loop even with fresh sensors and heartbeat", async () => {
    const f = fixture();
    f.controller.start();
    await Promise.resolve();
    vi.setSystemTime(2000);
    await f.controller.tick();
    expect(f.sendStop).toHaveBeenCalledWith("control_loop_late");
    expect(f.controller.isRunning()).toBe(false);
  });

  it.each(["emergency_stop", "reset_estop", "manual_override", "page_hidden"])("cancels for %s without resending motion", async (reason) => {
    const f = fixture();
    f.controller.start();
    await vi.advanceTimersByTimeAsync(150);
    const sends = f.sendDrive.mock.calls.length;
    f.controller.stop(reason, false);
    await vi.advanceTimersByTimeAsync(600);
    expect(f.sendDrive).toHaveBeenCalledTimes(sends);
    expect(f.sendStop).not.toHaveBeenCalled();
  });

  it("runs the same guidance in human mode with no drive or brake side effects", async () => {
    const sendDrive = vi.fn();
    const sendStop = vi.fn();
    const onUpdate = vi.fn();
    const controller = new GncController({
      getInput: () => ({ ...makeGncInput(Date.now()), executionTarget: "human", connected: false,
        estop: "unknown", heartbeat: "unknown", telemetryAtMs: null, autonomyTtlSupported: false }),
      sendDrive, sendStop, onUpdate,
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(onUpdate).toHaveBeenCalledTimes(11);
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ status: "running" }));
    controller.stop("operator_stop");
    expect(sendDrive).not.toHaveBeenCalled();
    expect(sendStop).not.toHaveBeenCalled();
  });
});
