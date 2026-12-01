import { useEffect, useMemo, useRef, useState } from "react";
import { BLE_GATT_CONTRACT, type RoverPacket } from "@smartphone-rover/protocol";
import {
  CommandAuthorizationPipeline,
} from "@smartphone-rover/mission-db/CommandAuthorizationPipeline";
import {
  CommandRegistry,
} from "@smartphone-rover/mission-db/CommandRegistry";
import type {
  MissionProfileDefinition,
  BoardProfileDefinition,
  SafetyDefinition,
  MissionDbHashes,
} from "@smartphone-rover/mission-db/types";

import { sendHeartbeatIfIdle } from "./heartbeat/HeartbeatScheduler";
import { GncPanel } from "./gnc/GncPanel";
import { usePhoneGnc } from "./gnc/usePhoneGnc";
import { GNC_TTL_MS, type GncOutput } from "./gnc/types";
import {
  createManualDriveCommand,
  manualDriveCommands,
  manualDriveCommandCodes,
  manualDriveDirections,
  manualPwmToCompatCmdVel,
  type ManualDriveDirection,
  type ManualPwmCommand,
} from "./manual/manualDriveCommands";
import {
  loadManualDriveSettings,
  manualDriveSettingsKeys,
  saveButtonAssignments,
  savePwmPercent,
} from "./manual/ManualDriveSettingsStorage";
import { createCmdVelPacket } from "./packet/createCmdVelPacket";
import { createEmergencyStopPacket } from "./packet/createEmergencyStopPacket";
import { createHeartbeatPacket } from "./packet/createHeartbeatPacket";
import { createResetEstopPacket } from "./packet/createResetEstopPacket";
import { parseTelemetryMessage, type AckRejectTelemetry, type SafetyStateTelemetry } from "./telemetry/TelemetryMessage";
import { MockRoverTransport } from "./transport/MockRoverTransport";
import type { RoverTransport } from "./transport/RoverTransport";
import { isWebBluetoothAvailable } from "./transport/BluetoothAvailability";
import { WebBluetoothTransport } from "./transport/WebBluetoothTransport";

interface LogEntry {
  id: number;
  status: "sent" | "rejected" | "system";
  message: string;
}

type TransportMode = "mock" | "web_bluetooth";
type ControlLevel = "lv1" | "lv2";

const schema: MissionDbHashes = {
  core_protocol_hash: "mock-core-v1",
  mission_db_hash: "mock-mission-v1",
  board_profile_hash: "mock-board-v1",
};

const missionProfile: MissionProfileDefinition = {
  schema_version: 1,
  mission_profile: {
    name: "engineering_rover_demo",
    enabled_capabilities: ["ble_control", "manual_control", "telemetry"],
    policy: {
      manual_override_allowed: true,
      remote_manual_cmd_allowed: true,
      remote_uplink_allowed: true,
    },
  },
};

const boardProfile: BoardProfileDefinition = {
  schema_version: 1,
  board_profile: {
    name: "minimal_2wheel_pico_board",
    capabilities: {
      drive_control: true,
      safety_supervisor: true,
      ble_link: true,
      local_telemetry: true,
    },
  },
};

const safetyPolicy: SafetyDefinition = {
  schema_version: 1,
  fixed_safety_kernel: {
    estop: { enabled: true, latch: true },
  },
  policy_defaults: {
    max_vx: 1.0,
    max_wz: 1.0,
    cmd_vel_default_ttl_ms: 300,
    release_allowed_modes: ["MANUAL"],
  },
};

const registry = new CommandRegistry({
  commands: ["cmd_vel"],
  telemetry: ["pico_hk"],
});
export function App() {
  const transportRef = useRef<RoverTransport>(new MockRoverTransport());
  const heartbeatInFlightRef = useRef(false);
  const seqRef = useRef(1);
  const gncSeqsRef = useRef(new Set<number>());
  const bluetoothAvailable = useMemo(() => isWebBluetoothAvailable(), []);
  const [transportMode, setTransportMode] = useState<TransportMode>("mock");
  const [controlLevel, setControlLevel] = useState<ControlLevel>("lv1");
  const [missionId, setMissionId] = useState("engineering_rover_demo");
  const [roverId, setRoverId] = useState("rover_01");
  const [connected, setConnected] = useState(false);
  const [connectedDeviceName, setConnectedDeviceName] = useState<string | null>(null);
  const [heartbeatRunning, setHeartbeatRunning] = useState(false);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number | null>(null);
  const [activeManualCommand, setActiveManualCommand] = useState("none");
  const [lastManualCommandAt, setLastManualCommandAt] = useState<number | null>(null);
  const [leftPwmPercent, setLeftPwmPercent] = useState(
    () => loadManualDriveSettings().leftPwmPercent,
  );
  const [rightPwmPercent, setRightPwmPercent] = useState(
    () => loadManualDriveSettings().rightPwmPercent,
  );
  const [buttonAssignments, setButtonAssignments] = useState(
    () => loadManualDriveSettings().buttonAssignments,
  );
  const [lastAckReject, setLastAckReject] = useState<AckRejectTelemetry | null>(null);
  const [safetyState, setSafetyState] = useState<SafetyStateTelemetry | null>(null);
  const [safetyReceivedAtMs, setSafetyReceivedAtMs] = useState<number | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [lastPacket, setLastPacket] = useState<RoverPacket | null>(null);

  const pipeline = useMemo(() => new CommandAuthorizationPipeline(), []);
  const gnc = usePhoneGnc({
    manualTuning: { leftPwmPercent, rightPwmPercent, buttonAssignments },
    isConnected: () => transportRef.current.isConnected(),
    safety: safetyState,
    telemetryAtMs: safetyReceivedAtMs,
    sendDrive: sendAutonomousCommand,
    sendStop: async (reason) => {
      const sent = await sendAutonomousCommand({
        command: manualDriveCommands.stop,
      }, true);
      appendLog("system", `GNC brake reason=${reason}`);
      return sent;
    },
    onLog: (message) => appendLog("system", message),
  });

  useEffect(() => {
    transportRef.current.setTelemetryHandler?.(handleTelemetryMessage);
    return () => {
      transportRef.current.setTelemetryHandler?.(null);
    };
  });

  useEffect(() => {
    if (!connected || transportMode !== "web_bluetooth") {
      setHeartbeatRunning(false);
      return;
    }

    let cancelled = false;

    async function sendHeartbeat() {
      const packet = createHeartbeatPacket({
        missionId,
        roverId,
        seq: nextSeq(),
        ttlMs: BLE_GATT_CONTRACT.heartbeatTimeoutMs,
        schema,
      });
      const result = pipeline.evaluate({
        packet,
        missionProfile,
        boardProfile,
        safetyPolicy,
        currentHashes: schema,
        registry,
        origin: "local_phone",
        mode: "MANUAL",
      });

      if (!result.authorized) {
        appendLog("rejected", `heartbeat rejected at ${result.stage}: ${result.reason}`);
        return;
      }

      try {
        const sent = await sendHeartbeatIfIdle({
          transport: transportRef.current,
          packet,
          inFlight: heartbeatInFlightRef,
        });
        if (sent && !cancelled) {
          setLastHeartbeatAt(packet.timestamp_ms);
        }
      } catch (error) {
        appendLog("rejected", error instanceof Error ? error.message : String(error));
      }
    }

    setHeartbeatRunning(true);
    void sendHeartbeat();
    const intervalId = window.setInterval(() => {
      void sendHeartbeat();
    }, BLE_GATT_CONTRACT.heartbeatPeriodMs);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      heartbeatInFlightRef.current = false;
      setHeartbeatRunning(false);
    };
  }, [connected, transportMode, missionId, roverId, pipeline]);

  function appendLog(status: LogEntry["status"], message: string) {
    setLogs((current) => [
      {
        id: Date.now() + Math.random(),
        status,
        message,
      },
      ...current,
    ].slice(0, 24));
  }

  async function connect() {
    gnc.cancel("connect");
    setActiveManualCommand("none");
    setSafetyState(null);
    setSafetyReceivedAtMs(null);
    await transportRef.current.connect();
    setConnected(true);
    setConnectedDeviceName(transportRef.current.getConnectedDeviceName?.() ?? null);
    appendLog("system", `${transportLabel(transportMode)} connected`);
  }

  async function disconnect() {
    gnc.cancel("disconnect");
    setActiveManualCommand("none");
    await transportRef.current.disconnect();
    setConnected(false);
    setConnectedDeviceName(null);
    setSafetyState(null);
    setSafetyReceivedAtMs(null);
    gncSeqsRef.current.clear();
    heartbeatInFlightRef.current = false;
    setHeartbeatRunning(false);
    appendLog("system", `${transportLabel(transportMode)} disconnected`);
  }

  async function changeTransportMode(mode: TransportMode) {
    if (mode === transportMode) {
      return;
    }

    gnc.cancel("transport_changed");
    if (connected) {
      await transportRef.current.disconnect();
      setConnected(false);
      setConnectedDeviceName(null);
      heartbeatInFlightRef.current = false;
    }

    setActiveManualCommand("none");
    setSafetyState(null);
    setSafetyReceivedAtMs(null);
    gncSeqsRef.current.clear();
    transportRef.current =
      mode === "web_bluetooth" ? new WebBluetoothTransport() : new MockRoverTransport();
    transportRef.current.setTelemetryHandler?.(handleTelemetryMessage);
    setTransportMode(mode);
    appendLog("system", `Transport mode: ${transportLabel(mode)}`);
  }

  function handleTelemetryMessage(messageText: string) {
    try {
      const message = parseTelemetryMessage(messageText);
      if (message.msg_type === "ack" || message.msg_type === "reject") {
        const autonomous = gncSeqsRef.current.delete(message.seq);
        setLastAckReject(message);
        if (!autonomous || !message.accepted) {
          appendLog(
            message.accepted ? "sent" : "rejected",
            `Pico ${message.msg_type} seq=${message.seq} reason=${message.reason}`,
          );
        }
        if (!message.accepted && autonomous && !gnc.isHumanGuidance) gnc.cancel(`pico_reject: ${message.reason}`);
        return;
      }

      if (message.msg_type === "safety_state") {
        setSafetyState(message);
        setSafetyReceivedAtMs(Date.now());
        if (!gnc.isHumanGuidance) {
          if (message.estop !== "clear") gnc.cancel("estop_latched");
          else if (message.heartbeat !== "ok") gnc.cancel("heartbeat_timeout");
        }
      }
    } catch (error) {
      appendLog(
        "rejected",
        `telemetry parse error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function authorizeAndSend(
    packet: RoverPacket,
    options: {
      logSent?: boolean;
      logLabel?: string;
      origin?: "local_phone" | "phone_autonomy";
      mode?: string;
    } = {},
  ): Promise<boolean> {
    const result = pipeline.evaluate({
      packet,
      missionProfile,
      boardProfile,
      safetyPolicy,
      currentHashes: schema,
      registry,
      origin: options.origin ?? "local_phone",
      mode: options.mode ?? "MANUAL",
    });

    if (!result.authorized) {
      appendLog("rejected", `${packet.msg_type} rejected at ${result.stage}: ${result.reason}`);
      return false;
    }

    try {
      await transportRef.current.send(packet);
      setLastPacket(packet);
      if (options.logSent ?? true) {
        appendLog("sent", options.logLabel ?? `${packet.msg_type} sent seq=${packet.seq}`);
      }
      return true;
    } catch (error) {
      appendLog("rejected", error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function nextSeq() {
    const seq = seqRef.current;
    seqRef.current += 1;
    return seq;
  }

  async function sendAutonomousCommand(
    output: Pick<GncOutput, "command">,
    stopping = false,
  ): Promise<void> {
    const command = output.command;
    const compat = manualPwmToCompatCmdVel(command);
    const packet = createCmdVelPacket({
      missionId,
      roverId,
      seq: nextSeq(),
      vx: compat.vx,
      wz: compat.wz,
      mode: "auto_pwm",
      leftPwm: command.leftPwm,
      rightPwm: command.rightPwm,
      brake: command.brake,
      ttlMs: GNC_TTL_MS,
      schema,
    });
    // Bounded correlation keeps periodic GNC ack out of the operator log.
    if (gncSeqsRef.current.size >= 128) gncSeqsRef.current.delete(gncSeqsRef.current.values().next().value!);
    gncSeqsRef.current.add(packet.seq);
    const sent = await authorizeAndSend(packet, {
      logSent: false,
      origin: "phone_autonomy",
      mode: stopping ? "SAFE_STOP" :
        (gnc.panelProps.settings.mode === "gnss_guidance" ? "GNSS_GUIDANCE" : "AUTO_ARMED"),
    });
    if (!sent) {
      gncSeqsRef.current.delete(packet.seq);
      throw new Error("autonomy_command_not_sent");
    }
  }

  async function sendManualPwmCommand(
    command: ManualPwmCommand,
    label: string,
  ): Promise<boolean> {
    setLastManualCommandAt(Date.now());
    setActiveManualCommand(label);
    const compat = manualPwmToCompatCmdVel(command);
    return authorizeAndSend(
      createCmdVelPacket({
        missionId,
        roverId,
        seq: nextSeq(),
        vx: compat.vx,
        wz: compat.wz,
        brake: command.brake,
        mode: "manual_pwm",
        leftPwm: command.leftPwm,
        rightPwm: command.rightPwm,
        coast: command.coast,
        ttlMs: 300,
        schema,
      }),
      {
        logLabel:
          command.coast
            ? "manual neutral coast"
            : command.brake
              ? "manual stop brake"
              : `manual pwm drive left=${command.leftPwm.toFixed(2)} right=${command.rightPwm.toFixed(2)}`,
      },
    );
  }

  function sendEmergencyStop() {
    gnc.cancel("emergency_stop", false);
    setActiveManualCommand("none");
    void authorizeAndSend(
      createEmergencyStopPacket({
        missionId,
        roverId,
        seq: nextSeq(),
        reason: "operator",
        schema,
      }),
    );
  }

  async function sendResetEstop() {
    gnc.cancel("reset_estop", false);
    setActiveManualCommand("none");
    const packet = createResetEstopPacket({
      missionId,
      roverId,
      seq: nextSeq(),
      reason: "operator_reset",
      schema,
    });

    try {
      await transportRef.current.send(packet);
      setLastPacket(packet);
      appendLog("sent", `reset_estop sent seq=${packet.seq}`);
    } catch (error) {
      appendLog("rejected", error instanceof Error ? error.message : String(error));
    }
  }

  function sendExplicitStop() {
    gnc.cancel("explicit_stop", false);
    void sendManualPwmCommand(manualDriveCommands.stop, "stop");
  }

  function sendNeutralCoast() {
    gnc.cancel("neutral", false);
    void sendManualPwmCommand(manualDriveCommands.neutral, "neutral");
  }

  function sendManualDirection(button: ManualDriveDirection) {
    gnc.cancel("manual_override", false);
    const direction = buttonAssignments[button];
    void sendManualPwmCommand(
      createManualDriveCommand(direction, leftPwmPercent, rightPwmPercent),
      button === direction ? direction : `${button}->${direction}`,
    );
  }

  function changeButtonAssignment(button: ManualDriveDirection, direction: ManualDriveDirection) {
    setButtonAssignments((current) => {
      const next = {
        ...current,
        [button]: direction,
      };
      saveButtonAssignments(undefined, next);
      return next;
    });
    appendLog("system", `${capitalizeDirection(button)} button sends ${capitalizeDirection(direction)}`);
  }

  function changeControlLevel(level: ControlLevel) {
    if (level === controlLevel) return;
    gnc.cancel("control_level_changed");
    if (transportRef.current.isConnected() && !["none", "stop", "neutral"].includes(activeManualCommand)) {
      void sendManualPwmCommand(manualDriveCommands.stop, "stop");
      appendLog("system", "manual stop brake reason=control_level_changed");
    }
    setActiveManualCommand("none");
    setControlLevel(level);
  }

  const estopLatched = safetyState?.estop === "latched";

  return (
    <main className="appShell">
      <section className="topBar" aria-label="Rover connection">
        <div>
          <h1>Smartphone Rover Control</h1>
        </div>
        <div className={`statusBadge ${connected ? "online" : "offline"}`}>
          {connected ? "Connected" : "Disconnected"}
        </div>
        <div className="connectionActions">
          <button type="button" onClick={connect} disabled={connected}>
            Connect
          </button>
          <button type="button" onClick={disconnect} disabled={!connected}>
            Disconnect
          </button>
        </div>
      </section>

      <nav className="levelTabs" role="tablist" aria-label="Control level">
        {(["lv1", "lv2"] as const).map((level) => (
          <button key={level} type="button" role="tab" id={`${level}-tab`}
            aria-selected={controlLevel === level} aria-controls={`${level}-panel`}
            tabIndex={controlLevel === level ? 0 : -1}
            onClick={() => changeControlLevel(level)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" ? "lv1" : event.key === "End" ? "lv2" : level === "lv1" ? "lv2" : "lv1";
              changeControlLevel(next);
              document.getElementById(`${next}-tab`)?.focus();
            }}>
            {level === "lv1" ? "Lv1 Manual" : "Lv2 GNC"}
          </button>
        ))}
      </nav>

      <details className="connectionDetails" open={controlLevel === "lv1"}>
        <summary>Connection / Rover telemetry</summary>
        <section className="transportPanel" aria-label="Transport mode">
        <label>
          Transport
          <select
            value={transportMode}
            onChange={(event) => {
              void changeTransportMode(event.target.value as TransportMode);
            }}
          >
            <option value="mock">Mock</option>
            <option value="web_bluetooth" disabled={!bluetoothAvailable}>
              Web Bluetooth
            </option>
          </select>
        </label>
        {!bluetoothAvailable && (
          <p className="transportNotice">
            Web Bluetooth is not available in this browser. Use Mock mode.
          </p>
        )}
        <p className="transportNotice">
          Connected device: {connectedDeviceName ?? "No device connected"}
        </p>
        <p className="transportNotice">
          Android Chrome: Connectを押して #xx-SDRover を選択してください
        </p>
        {transportMode === "web_bluetooth" && (
          <p className="transportNotice">
            Heartbeat {heartbeatRunning ? "running" : "stopped"}
            {lastHeartbeatAt === null
              ? ""
              : ` / last ${new Date(lastHeartbeatAt).toLocaleTimeString()}`}
          </p>
        )}
        <div className="telemetrySummary" aria-label="Rover telemetry summary">
          <p>estop={safetyState?.estop ?? "unknown"}</p>
          <p>heartbeat={safetyState?.heartbeat ?? "unknown"}</p>
          <p>safety_stop={safetyState ? String(safetyState.safety_stop) : "unknown"}</p>
          <p>active_mode={safetyState?.active_mode ?? "unknown"}</p>
          <p>
            pwm left={safetyState?.left_pwm?.toFixed(2) ?? "unknown"} right=
            {safetyState?.right_pwm?.toFixed(2) ?? "unknown"}
          </p>
          <p>
            last ack/reject=
            {lastAckReject
              ? `${lastAckReject.msg_type}:${lastAckReject.reason}`
              : "none"}
          </p>
          <p>last telemetry={safetyState ? `${safetyState.now_ms} ms` : "none"}</p>
          <p>
            active command={activeManualCommand}
            {lastManualCommandAt === null
              ? ""
              : ` @ ${new Date(lastManualCommandAt).toLocaleTimeString()}`}
          </p>
        </div>
      </section>

      <section className="identityPanel" aria-label="Rover identity">
        <label>
          Mission ID
          <input value={missionId} onChange={(event) => setMissionId(event.target.value)} />
        </label>
        <label>
          Rover ID
          <input value={roverId} onChange={(event) => setRoverId(event.target.value)} />
        </label>
      </section>
      </details>

      <div id="lv1-panel" role="tabpanel" aria-labelledby="lv1-tab" hidden={controlLevel !== "lv1"}>
      <section className="manualPanel" aria-label="Manual controls">
        <div className="pwmPanel" aria-label="Manual PWM controls">
          <label>
            Left output {leftPwmPercent}%
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={leftPwmPercent}
              onChange={(event) => {
                const value = Number(event.target.value);
                setLeftPwmPercent(value);
                savePwmPercent(
                  undefined,
                  manualDriveSettingsKeys.leftPwmPercent,
                  value,
                );
              }}
            />
          </label>
          <label>
            Right output {rightPwmPercent}%
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={rightPwmPercent}
              onChange={(event) => {
                const value = Number(event.target.value);
                setRightPwmPercent(value);
                savePwmPercent(
                  undefined,
                  manualDriveSettingsKeys.rightPwmPercent,
                  value,
                );
              }}
            />
          </label>
        </div>

        <div className="drivePad" aria-label="Drive pad">
          <button
            type="button"
            className="driveButton forward"
            onClick={() => sendManualDirection("forward")}
          >
            Forward
          </button>
          <button
            type="button"
            className="driveButton left"
            onClick={() => sendManualDirection("left")}
          >
            Left
          </button>
          <button
            type="button"
            className="driveButton stop"
            onClick={sendExplicitStop}
          >
            Stop
          </button>
          <button
            type="button"
            className="driveButton right"
            onClick={() => sendManualDirection("right")}
          >
            Right
          </button>
          <button
            type="button"
            className="driveButton back"
            onClick={() => sendManualDirection("back")}
          >
            Back
          </button>
        </div>

        <div className="safetyControls" aria-label="Safety controls">
          <button
            type="button"
            className="estopButton"
            onClick={sendEmergencyStop}
          >
            E-stop
          </button>
          <button
            type="button"
            className="resetEstopButton"
            onClick={() => void sendResetEstop()}
            disabled={!estopLatched}
          >
            Reset E-stop
          </button>
          <button
            type="button"
            className="neutralButton"
            onClick={sendNeutralCoast}
          >
            Neutral
          </button>
          <p className="commandHint">
            Stop=brake / Neutral=coast / E-stop=latch stop / Reset=clear only
          </p>
        </div>
      </section>
      </div>

      <div id="lv2-panel" role="tabpanel" aria-labelledby="lv2-tab" hidden={controlLevel !== "lv2"}>
      <GncPanel {...gnc.panelProps} roverConnected={connected} onEmergencyStop={sendEmergencyStop} onStart={() => {
        setActiveManualCommand("none");
        gnc.panelProps.onStart();
      }} />
      </div>

      <section className="detailsGrid">
        <div className="panel">
          <h2>Last Packet</h2>
          <pre>{lastPacket ? JSON.stringify(lastPacket, null, 2) : "No packet sent yet"}</pre>
        </div>
        <div className="panel">
          <h2>Send Log</h2>
          <ol className="logList">
            {logs.map((entry) => (
              <li key={entry.id} className={entry.status}>
                {entry.message}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <details className="assignmentPanel" hidden={controlLevel !== "lv1"}>
        <summary>Command assignment</summary>
        <div className="assignmentGrid" aria-label="Manual button assignments">
          {manualDriveDirections.map((button) => (
            <label key={button}>
              {capitalizeDirection(button)} button
              <select
                value={buttonAssignments[button]}
                onChange={(event) =>
                  changeButtonAssignment(button, event.target.value as ManualDriveDirection)
                }
              >
                {manualDriveDirections.map((direction) => (
                  <option key={direction} value={direction}>
                    {manualDriveCommandCodes[direction]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>
    </main>
  );
}

function transportLabel(mode: TransportMode): string {
  return mode === "web_bluetooth" ? "Web Bluetooth" : "MockTransport";
}

function capitalizeDirection(direction: ManualDriveDirection): string {
  return direction.charAt(0).toUpperCase() + direction.slice(1);
}
