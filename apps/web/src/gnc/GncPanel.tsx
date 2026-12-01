import { useState } from "react";

import { manualDriveCommandCodes, manualDriveDirections } from "../manual/manualDriveCommands";
import { validCoordinate } from "./gncSettings";
import { wrapHeading } from "./guidance";
import { dominantUpAxis } from "./phoneFrame";
import { HumanGuidanceDisplay } from "./HumanGuidanceDisplay";
import type { GncExecutionTarget, GncOutput, GncSettings, SensorSnapshot } from "./types";

interface Props {
  executionTarget: GncExecutionTarget;
  onExecutionTarget(target: GncExecutionTarget): void;
  roverConnected: boolean;
  settings: GncSettings;
  sensors: SensorSnapshot;
  output: GncOutput;
  sensorsActive: boolean;
  running: boolean;
  startBlockReason: string | null;
  onSettings(settings: GncSettings): void;
  onSensors(): void;
  onStart(): void;
  onStop(): void;
  onEmergencyStop(): void;
}

export function GncPanel(props: Props) {
  const { settings, sensors, output } = props;
  const [draftLatitude, setDraftLatitude] = useState(() => String(settings.targetLatitude ?? ""));
  const [draftLongitude, setDraftLongitude] = useState(() => String(settings.targetLongitude ?? ""));
  const latitude = draftLatitude.trim() === "" ? null : Number(draftLatitude);
  const longitude = draftLongitude.trim() === "" ? null : Number(draftLongitude);
  const draftValid = validCoordinate(latitude, 90) && validCoordinate(longitude, 180);
  const targetSet = validCoordinate(settings.targetLatitude, 90) && validCoordinate(settings.targetLongitude, 180);
  const targetPending = latitude !== settings.targetLatitude || longitude !== settings.targetLongitude;
  const startBlockReason = settings.mode === "gnss_guidance" && (!targetSet || targetPending)
    ? (targetSet ? "target_changes_not_applied" : "target_not_set")
    : props.startBlockReason;
  const position = sensors.position;
  function currentPositionAvailable() {
    const nowMs = Date.now();
    return position !== null && validCoordinate(position.latitude, 90) &&
      validCoordinate(position.longitude, 180) && Number.isFinite(position.timestampMs) &&
      nowMs >= position.timestampMs && nowMs - position.timestampMs <= settings.positionMaxAgeMs &&
      Number.isFinite(position.accuracyM) && position.accuracyM >= 0 && position.accuracyM <= settings.maxPositionAccuracyM;
  }

  function confirmTarget() {
    if (props.running || !draftValid) return;
    props.onSettings({ ...settings, targetLatitude: latitude, targetLongitude: longitude });
  }

  function copyCurrentPosition() {
    if (props.running || !currentPositionAvailable() || !position) return;
    setDraftLatitude(String(position.latitude));
    setDraftLongitude(String(position.longitude));
  }

  const set = <K extends keyof GncSettings>(key: K, value: GncSettings[K]) => {
    props.onSettings({ ...settings, [key]: value });
  };
  const numberField = (
    key: "targetHeadingDeg" | "headingOffsetDeg" | "headingGain" | "cruisePercent" |
      "maxTurnPercent" | "maxOutputPercent" | "turnInPlaceDeg" | "goalRadiusM" |
      "slowRadiusM" | "maxPositionAccuracyM" | "positionMaxAgeMs" | "headingMaxAgeMs",
    label: string, min: number, max: number, step = 1,
  ) => (
    <label key={key}>{label}
      <input type="number" min={min} max={max} step={step}
        value={Number.isFinite(settings[key]) ? settings[key] : ""}
        onChange={(event) => set(key, event.target.value === "" ? NaN : Number(event.target.value))} />
    </label>
  );

  return (
    <section className="gncSection" aria-label="Phone GNC">
      <header className="gncHeader">
        <h2>Phone GNC</h2>
        <output className={`gncState ${output.status}`} aria-live="polite">{output.status}</output>
        <button type="button" onClick={props.onSensors}>
          {props.sensorsActive ? "Disable sensors" : "Enable phone sensors"}
        </button>
        <button type="button" className="gncEstop" disabled={!props.roverConnected}
          onClick={props.onEmergencyStop} aria-label="GNC emergency stop">E-stop</button>
      </header>

      <fieldset className="gncMode executionTarget">
        <legend>Output target</legend>
        <label><input type="radio" name="execution-target" checked={props.executionTarget === "human"}
          onChange={() => props.onExecutionTarget("human")} />Human guidance</label>
        <label><input type="radio" name="execution-target" checked={props.executionTarget === "rover"}
          onChange={() => props.onExecutionTarget("rover")} />Rover BLE drive</label>
      </fieldset>
      {props.executionTarget === "human" && <HumanGuidanceDisplay output={output} />}

      <div className="gncActions">
        <button type="button" onClick={props.onStart} disabled={props.running || startBlockReason !== null}>
          {props.executionTarget === "human" ? "Start guidance" : "Start GNC"}
        </button>
        <button type="button" onClick={props.onStop} disabled={!props.running}>
          {props.executionTarget === "human" ? "Stop guidance" : "Stop GNC / Brake"}
        </button>
      </div>

      <fieldset className="gncMode" disabled={props.running}>
        <legend>Mode</legend>
        <label><input type="radio" name="gnc-mode" checked={settings.mode === "gnss_guidance"}
          onChange={() => set("mode", "gnss_guidance")} />GNSS target</label>
        <label><input type="radio" name="gnc-mode" checked={settings.mode === "heading_hold"}
          onChange={() => set("mode", "heading_hold")} />Heading hold</label>
      </fieldset>

      {settings.mode === "gnss_guidance" && <fieldset className="gncTarget" disabled={props.running}>
        <legend>Target point</legend>
        <div className="gncTargetCoordinates">
          <label>Target latitude [deg]
            <input type="number" min="-90" max="90" step="any" value={draftLatitude}
              onChange={(event) => setDraftLatitude(event.target.value)} />
          </label>
          <label>Target longitude [deg]
            <input type="number" min="-180" max="180" step="any" value={draftLongitude}
              onChange={(event) => setDraftLongitude(event.target.value)} />
          </label>
        </div>
        <div className="gncTargetActions">
          <button type="button" onClick={confirmTarget} disabled={!draftValid || !targetPending}>Set target</button>
          <button type="button" onClick={copyCurrentPosition} disabled={!currentPositionAvailable()}>Use current position</button>
        </div>
        <output className="gncTargetSummary" aria-label="Confirmed target" aria-live="polite">
          {targetSet
            ? `Confirmed target: ${settings.targetLatitude}, ${settings.targetLongitude}`
            : "Target not set"}
          {targetPending && <span>Unapplied changes</span>}
        </output>
      </fieldset>}

      <fieldset className="gncFields" disabled={props.running}>
        <legend>Guidance</legend>
        {settings.mode === "gnss_guidance" ? <>
          {numberField("goalRadiusM", "Goal radius [m]", 1, 100)}
          {numberField("slowRadiusM", "Slowdown radius [m]", 2, 200)}
        </> : numberField("targetHeadingDeg", "Target heading [deg]", 0, 359.999, 0.1)}
        {numberField("headingOffsetDeg", "Heading offset [deg]", -180, 180, 0.1)}
        {numberField("headingGain", "Heading Kp [duty/deg]", 0.0001, 0.1, 0.001)}
        {numberField("cruisePercent", "Forward demand [%]", 0, 100)}
        {numberField("maxTurnPercent", "Turn limit [%]", 0, 100)}
        {numberField("maxOutputPercent", "Final PWM limit [%]", 1, 100)}
        {numberField("turnInPlaceDeg", "Turn-in-place threshold [deg]", 5, 90)}
      </fieldset>

      <fieldset className="gncTuning" disabled={props.running}>
        <legend>PWM tuning</legend>
        <label className="checkboxLabel">
          <input type="checkbox" checked={settings.shareManualPwm}
            onChange={(event) => set("shareManualPwm", event.target.checked)} />Use Lv1 PWM tuning and button assignments
        </label>
        {!settings.shareManualPwm && <>
          <div className="pwmPanel">
            {(["leftPwmPercent", "rightPwmPercent"] as const).map((key) => (
              <label key={key}>GNC {key === "leftPwmPercent" ? "Left" : "Right"} output {settings.independentPwm[key]}%
                <input type="range" min="0" max="100" step="1" value={settings.independentPwm[key]}
                  onChange={(event) => set("independentPwm", {
                    ...settings.independentPwm, [key]: Number(event.target.value),
                  })} />
              </label>
            ))}
          </div>
          <details>
            <summary>GNC command assignment</summary>
            <div className="assignmentGrid">
              {manualDriveDirections.map((button) => (
                <label key={button}>GNC {button}
                  <select value={settings.independentPwm.buttonAssignments[button]}
                    onChange={(event) => set("independentPwm", {
                      ...settings.independentPwm,
                      buttonAssignments: { ...settings.independentPwm.buttonAssignments, [button]: event.target.value },
                    })}>
                    {manualDriveDirections.map((direction) => (
                      <option key={direction} value={direction}>{manualDriveCommandCodes[direction]}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>
        </>}
      </fieldset>

      <details className="gncLimits">
        <summary>Sensor limits</summary>
        <fieldset className="gncFields" disabled={props.running}>
          {numberField("maxPositionAccuracyM", "Position accuracy limit [m]", 1, 100)}
          {numberField("positionMaxAgeMs", "Position max age [ms]", 1000, 15000, 100)}
          {numberField("headingMaxAgeMs", "Heading max age [ms]", 250, 3000, 50)}
        </fieldset>
      </details>

      <dl className="gncReadouts">
        <div><dt>Position</dt><dd>{sensors.position
          ? `${sensors.position.latitude.toFixed(6)}, ${sensors.position.longitude.toFixed(6)}` : "unavailable"}</dd></div>
        <div><dt>Accuracy</dt><dd>{format(sensors.position?.accuracyM, "m")}</dd></div>
        <div><dt>Heading (corrected)</dt><dd>{format(sensors.heading ? wrapHeading(sensors.heading.headingDeg + settings.headingOffsetDeg) : null, "deg")}</dd></div>
        <div><dt title="Phone hardware axes: +X right edge, +Y top edge, +Z screen front">Phone up axis</dt><dd>{sensors.gravity ? dominantUpAxis(sensors.gravity.up) : "unavailable"}</dd></div>
        <div><dt>Forward elevation</dt><dd>{format(sensors.gravity ? Math.asin(Math.max(-1, Math.min(1, -sensors.gravity.up.z))) * 180 / Math.PI : null, "deg")}</dd></div>
        <div><dt>Gravity estimate</dt><dd>{sensors.gravity ? `${sensors.gravity.magnitude.toFixed(2)} m/s2 (${sensors.gravity.source})` : "unavailable"}</dd></div>
        <div><dt>Target bearing</dt><dd>{format(output.bearingDeg, "deg")}</dd></div>
        <div><dt>Distance</dt><dd>{format(output.distanceM, "m")}</dd></div>
        <div><dt>Heading error</dt><dd>{format(output.headingErrorDeg, "deg")}</dd></div>
        <div><dt>GNC PWM left / right</dt><dd>{output.command.leftPwm.toFixed(3)} / {output.command.rightPwm.toFixed(3)}</dd></div>
        <div><dt>Reason</dt><dd>{props.running ? output.reason : (startBlockReason ?? output.reason)}</dd></div>
      </dl>
      {(sensors.error || sensors.positionError || sensors.headingError) && (
        <p className="gncNotice" role="status">{sensors.error ?? sensors.headingError ?? sensors.positionError}</p>
      )}
    </section>
  );
}

function format(value: number | null | undefined, unit: string): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)} ${unit}` : "unavailable";
}
