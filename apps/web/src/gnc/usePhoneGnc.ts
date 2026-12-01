import { useEffect, useRef, useState } from "react";

import type { SafetyStateTelemetry } from "../telemetry/TelemetryMessage";
import { GncController } from "./GncController";
import { evaluateGuidance } from "./guidance";
import { loadGncSettings, saveGncSettings } from "./gncSettings";
import { PhoneSensors } from "./PhoneSensors";
import { stoppedGncOutput, type GncExecutionTarget, type GncInput, type GncOutput, type GncSettings, type PwmTuning, type SensorSnapshot } from "./types";

interface Options {
  manualTuning: PwmTuning;
  isConnected(): boolean;
  safety: SafetyStateTelemetry | null;
  telemetryAtMs: number | null;
  sendDrive(output: GncOutput): Promise<void>;
  sendStop(reason: string): Promise<void>;
  onLog(message: string): void;
}

export function usePhoneGnc(options: Options) {
  const [settings, setSettings] = useState(loadGncSettings);
  const [executionTarget, setExecutionTarget] = useState<GncExecutionTarget>("human");
  const [sensors, setSensors] = useState<SensorSnapshot>({ position: null, heading: null, error: null });
  const [sensorsActive, setSensorsActive] = useState(false);
  const [output, setOutput] = useState<GncOutput>(stoppedGncOutput);
  const liveRef = useRef({ options, settings, sensors, executionTarget });
  liveRef.current = { options, settings, sensors, executionTarget };
  const controllerRef = useRef<GncController | null>(null);
  const sensorsRef = useRef<PhoneSensors | null>(null);
  const sensorsGenerationRef = useRef(0);
  const outputStatusRef = useRef("idle");

  function getInput(): GncInput {
    const live = liveRef.current;
    return {
      executionTarget: live.executionTarget,
      settings: live.settings,
      tuning: live.settings.shareManualPwm ? live.options.manualTuning : live.settings.independentPwm,
      sensors: live.sensors,
      nowMs: Date.now(),
      connected: live.options.isConnected(),
      visible: document.visibilityState === "visible",
      estop: live.options.safety?.estop ?? "unknown",
      heartbeat: live.options.safety?.heartbeat ?? "unknown",
      telemetryAtMs: live.options.telemetryAtMs,
      autonomyTtlSupported: live.options.safety?.autonomy_ttl === true,
    };
  }

  controllerRef.current ??= new GncController({
    getInput,
    sendDrive: (command) => liveRef.current.options.sendDrive(command),
    sendStop: (reason) => liveRef.current.options.sendStop(reason),
    onUpdate: (next) => {
      setOutput(next);
      if (next.status !== outputStatusRef.current) {
        outputStatusRef.current = next.status;
        liveRef.current.options.onLog(`GNC ${next.status} reason=${next.reason}`);
      }
    },
  });

  function cancel(reason: string, sendBrake = true) {
    if (controllerRef.current?.isRunning()) controllerRef.current.stop(reason, sendBrake);
  }

  useEffect(() => {
    const hidden = () => { if (document.visibilityState !== "visible") cancel("page_hidden"); };
    const pageHide = () => cancel("page_hidden");
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", pageHide);
    return () => {
      controllerRef.current?.stop("unmounted");
      sensorsGenerationRef.current++;
      sensorsRef.current?.stop();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", pageHide);
    };
  }, []);

  const manualSignature = JSON.stringify(options.manualTuning);
  useEffect(() => {
    if (liveRef.current.settings.shareManualPwm) cancel("shared_pwm_changed");
  }, [manualSignature]);

  async function toggleSensors() {
    const generation = ++sensorsGenerationRef.current;
    if (sensorsRef.current) {
      cancel("sensors_disabled");
      sensorsRef.current.stop();
      sensorsRef.current = null;
      setSensorsActive(false);
      return;
    }
    const provider = new PhoneSensors((next) => {
      liveRef.current.sensors = next;
      setSensors(next);
    });
    sensorsRef.current = provider;
    try {
      await provider.start();
      if (generation === sensorsGenerationRef.current) setSensorsActive(true);
    } catch (error) {
      provider.stop();
      if (generation !== sensorsGenerationRef.current) return;
      sensorsRef.current = null;
      const errorText = error instanceof Error ? error.message : String(error);
      setSensors({ position: null, heading: null, error: errorText });
      options.onLog(`GNC sensors: ${errorText}`);
    }
  }

  function updateSettings(next: GncSettings) {
    cancel("settings_changed");
    liveRef.current.settings = next;
    setSettings(next);
    saveGncSettings(next);
  }

  function changeExecutionTarget(next: GncExecutionTarget) {
    if (next === liveRef.current.executionTarget) return;
    cancel("execution_target_changed");
    liveRef.current.executionTarget = next;
    setExecutionTarget(next);
    setOutput({ ...stoppedGncOutput, reason: "execution_target_changed" });
  }

  const preview = evaluateGuidance(getInput());
  return {
    cancel,
    isHumanGuidance: executionTarget === "human",
    panelProps: {
      executionTarget,
      onExecutionTarget: changeExecutionTarget,
      settings,
      sensors,
      output: controllerRef.current.isRunning() ? output : { ...preview, status: output.status, reason: output.reason, command: output.command, demand: output.demand },
      running: controllerRef.current.isRunning(),
      sensorsActive,
      startBlockReason: preview.status === "safe_stop" ? preview.reason : null,
      onSettings: updateSettings,
      onSensors: () => { void toggleSensors(); },
      onStart: () => controllerRef.current?.start(),
      onStop: () => cancel("operator_stop"),
    },
  };
}
