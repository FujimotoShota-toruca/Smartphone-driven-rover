# Web Control / Phone GNC

## Local checks

From the repository root (Windows PowerShell):

```powershell
npm.cmd install
npm.cmd test --workspace apps/web
npm.cmd run typecheck
npm.cmd run dev --workspace apps/web -- --port 5188
```

Phone sensors require HTTPS (localhost is for development). Static deployment
instructions are in [web_deploy.md](../../docs/deployment/web_deploy.md).

## Lv1 / Lv2

- **Lv1 Manual**: existing manual PWM controls, Stop, Neutral, E-stop, reset,
  saved tuning and command assignments.
- **Lv2 GNC**: phone GNSS single-target guidance or heading hold. The default
  output target on every page load is **Human guidance**, not Rover BLE drive.
- Switching levels stops running GNC and brakes an active Lv1 drive. Returning
  to a level never resumes a command automatically. Targets and tuning survive
  the view switch. Connection and rover telemetry are shared between views.

## Human-carried algorithm check (no rover required)

1. Open the app in Android Chrome over HTTPS. Leave BLE disconnected and select
   **Lv2 GNC**, then **Human guidance**.
2. Select **Enable phone sensors** and allow location/motion/orientation access.
   Work in a clear, safe outdoor space, away from roads and moving vehicles.
3. Hold the phone with its **back facing the intended forward direction** and
   its screen facing you. The screen top need not point upward; gravity resolves
   the mounting roll. Do not lay the phone flat: the forward elevation check
   remains active. Verify corrected heading and phone-up diagnostics first.
4. For a stationary check, select **Heading hold** and set a target heading.
   For walking, select **GNSS target**, enter latitude/longitude and press
   **Set target**. Check the confirmed coordinates, fix accuracy and goal radius.
5. Press **Start guidance**. The north-up compass shows the target bearing in
   green and the phone-back heading in black. **Walk forward**, **Bear left/right**,
   or **Turn left/right in place** comes from the same GNC forward/clockwise
   demand used by the PWM mixer. A pure rotation does not have a travel bearing.
6. Rotate/walk slowly and compare heading error, distance, logical demand and
   calculated PWM. Walk only where safe; this is an algorithm diagnostic, not
   obstacle-aware pedestrian navigation. Stop/arrival cues never imply a clear
   path. Do not walk while staring continuously at the screen.
7. **Stop guidance**, a stale/invalid sensor, hiding the page, changing settings,
   output target or level stops the diagnostic. A new explicit Start is required.

Human guidance evaluates navigation and control without calling either the drive
or brake sender, even if a rover happens to be connected. It does not require
rover telemetry/heartbeat, E-stop-clear or `autonomy_ttl` capability. All phone
sensor quality, age, visibility and forward-elevation checks remain in force.
An explicitly pressed E-stop still stops a connected rover; an existing BLE
connection also keeps its normal heartbeat. Switching *from* running Rover BLE
drive first sends its normal safety brake, then disables drive transmission.

### PWM interpretation

The diagnostic displays the **logical GNC intent before wiring compensation**
and the final, limited electrical left/right PWM side by side. It does not infer
turn direction from `(right_pwm - left_pwm)`: the existing wiring transform and
per-wheel tuning can exchange or reverse motor channels. The displayed command
direction uses `heading + atan2(clockwiseTurn, forward)` for a mixed forward
command. This is a normalized-control visualization, not a predicted physical
velocity/trajectory. Zero/braked PWM suppresses walking cues. A successful human
check validates phone navigation/control intent, not motor wiring or vehicle
dynamics; check those separately with the rover raised.

## Rover BLE drive

Select **Rover BLE drive** explicitly and connect through the shared Connection /
Rover telemetry section. Updated firmware with `autonomy_ttl=true`, fresh safety
telemetry, heartbeat OK and E-stop clear are still required for **Start GNC**.
Human guidance cannot silently enable this path. Switching targets stops the
previous run; reconnect/reset never restarts it.

Automated tests use mocked sensors/transports. Human-carried GNSS/compass checks
and actual rover checks have not been performed in the Codex environment.
