# Pico W Arduino Firmware Skeleton

This directory is the Arduino C++ firmware skeleton for the Pico W lower I/O
controller. The first target core is
[arduino-pico](https://github.com/earlephilhower/arduino-pico).

The Pico W is treated as a capability-based lower controller. It executes a
small fixed set of hardware capabilities, while mission profile authorization,
schema hash validation, and higher-level planning remain outside the firmware.

## Build Targets

## Development Policy

Arduino IDE is the primary debug path for Pico W firmware bring-up. Open
`arduino.ino`, select board and port, set Serial Monitor to `115200` baud with
line ending `Newline`, and use the Serial mock CUI to check lower I/O.

PlatformIO is the secondary path for reproducibility and CI-style build checks.
It remains useful, but it is not required for daily hardware debugging.

See [Arduino IDE Debug Workflow](docs/arduino_ide_debug_workflow.md) and
[Serial Mock CUI Lesson](docs/serial_mock_cui_lesson.md).

### PlatformIO

The included `platformio.ini` is intended for PlatformIO with the arduino-pico
core. The default environment builds the Serial mock firmware with BLE disabled:

```powershell
cd firmware/pico-w/arduino
pio run -e pico_w_serial_mock
```

The BLE GATT skeleton is separated into an experimental environment:

```powershell
cd firmware/pico-w/arduino
pio run -e pico_w_ble_experimental
```

If PlatformIO is not installed, firmware build verification cannot be completed
in that environment. The source layout can still be opened from Arduino IDE.

### Arduino IDE

Arduino IDE can also be used with the arduino-pico board package. Keep
`src/main.cpp` thin and add new logic under `src/` rather than moving firmware
logic into a large `.ino` file.

Open this directory as the sketch:

```text
firmware/pico-w/arduino
```

The primary sketch file is `arduino.ino` because Arduino requires the `.ino`
file name to match the sketch root folder name. It contains thin `setup()` and
`loop()` entry points that call `roverFirmwareSetup()` and
`roverFirmwareLoop()` in `src/main.cpp`. Arduino IDE compiles files under the
sketch `src/` folder recursively, so the implementation can stay split under
`src/`.

Expected Arduino IDE setup:

- Board package: arduino-pico by Earle F. Philhower.
- Board selection: Raspberry Pi Pico W.
- Sketch folder to open: `firmware/pico-w/arduino`.
- Primary sketch file: `arduino.ino`.
- Serial Monitor baud rate: `115200`.
- Serial Monitor line ending: `Newline`.

Serial mock remains available as the fallback debug path. For the BLE-enabled
Lv1 manual drive build:

1. Enable `Tools -> IP/Bluetooth Stack` with Bluetooth.
2. Open `src/config/RoverBuildConfig.h`.
3. Set exactly one `ROVER_BLE_DEVICE_NAME`, such as `#01-SDRover`.
4. Upload from Arduino IDE.
5. Scan from Android Chrome or a BLE scanner for `#01-SDRover`.

For a multi-rover demo, flash each rover with a unique name such as
`#01-SDRover`, `#02-SDRover`, or `#03-SDRover`. Service and characteristic UUIDs
must remain unchanged across all rovers.

After upload, the firmware starts in a stopped state. This is intentional. The
current mock transport reads one line at a time from Serial Monitor. Send each
command with Enter:

- `h`: heartbeat.
- `w`: forward `cmd_vel`.
- `s`: reverse `cmd_vel`.
- `a`: left turn `cmd_vel`.
- `d`: right turn `cmd_vel`.
- `x`: brake command.
- `n`: neutral command.
- `e`: E-stop latch.
- `r`: reset E-stop latch.
- `?`: print status once.
- `?00500`: print status periodically every 500 ms.
- `?00000`: stop periodic status printing.

Debug aliases combine one heartbeat with one motion command:

- `hw`: heartbeat, then forward.
- `hs`: heartbeat, then reverse.
- `ha`: heartbeat, then left turn.
- `hd`: heartbeat, then right turn.
- `hx`: heartbeat, then stop.
- `hn`: heartbeat, then neutral.

Status interval commands must use exactly five digits after `?`. For example,
use `?01000` for 1000 ms. A shorter form such as `?1000` is rejected so `?` and
`?NNNNN` do not conflict.

Because heartbeat timeout is enabled, drive commands are only applied while a
recent `h` heartbeat exists. If no heartbeat is received for the timeout window,
or if the active `cmd_vel` TTL expires, the firmware returns to `motor.stop()`.

Periodic status intervals are accepted only from 250 ms to 60000 ms. Status does
not report measured speed because this firmware skeleton has no wheel encoder or
IMU feedback. It reports safety state and whether the last `cmd_vel` is fresh or
expired.

For a step-by-step Serial mock workflow, see
[Serial Mock CUI Lesson](docs/serial_mock_cui_lesson.md).

## Current Scope

Implemented as skeleton modules:

- Board pin definitions for the Tanegashima Pico W board profile.
- Motor HAL and TB67H motor driver wrapper.
- Differential drive mixing for `cmd_vel`.
- Safety kernel pieces:
  - E-stop latch.
  - Heartbeat timeout.
  - `cmd_vel` TTL guard.
- Transport interface and a Serial-backed mock transport.
- BLE GATT Peripheral transport skeleton behind a compile-time flag.
- Packet handler boundary between transports and safety / motor actions.

Not implemented yet:

- Complete BLE GATT Peripheral.
- JSON packet parser.
- Mission Profile authorization.
- Schema hash verification.
- microSD logging.
- Nichrome fire execution.
- CdS / limit switch telemetry.
- PID or encoder control.

## Safety Responsibilities

The firmware safety kernel must be able to stop motor output locally even when
upper layers are unavailable. In this skeleton:

- E-stop latch always forces `motor.stop()`.
- Heartbeat timeout forces `motor.stop()`.
- Expired `cmd_vel` TTL forces `motor.stop()`.
- Motor output is initialized to a stopped state.

Future BLE GATT support should live behind `RoverTransport`, replacing or
coexisting with the current mock transport without changing the safety kernel
or motor HAL responsibilities.

## BLE GATT Skeleton

The BLE contract follows `docs/design/ble_gatt_contract.md`:

- Service UUID: `7b5a0000-6f5a-4d1d-9c0a-5b4f8b7a0000`.
- Command Write Characteristic UUID:
  `7b5a0001-6f5a-4d1d-9c0a-5b4f8b7a0000`.
- Telemetry Notify Characteristic UUID:
  `7b5a0002-6f5a-4d1d-9c0a-5b4f8b7a0000`.
- Optional Status Read Characteristic UUID:
  `7b5a0003-6f5a-4d1d-9c0a-5b4f8b7a0000`.

The current BLE code registers the rover control service UUID, adds command
write / telemetry notify / status read characteristics, and starts advertising
as `ROVER_BLE_DEVICE_NAME` such as `#01-SDRover`. It supports the Lv1 manual
drive path: heartbeat, emergency_stop, reset_estop, manual PWM cmd_vel, and
minimal telemetry notify for ack / reject / safety_state. Serial mock remains
the fallback bring-up transport.

Arduino IDE requirements:

- Use arduino-pico for Pico W.
- Enable Bluetooth in `Tools -> IP/Bluetooth Stack`.
- Keep using `firmware/pico-w/arduino` as the sketch folder.

PlatformIO requirements:

- Keep `board_build.core = earlephilhower`.
- Use `pio run -e pico_w_serial_mock` for the default Serial mock build.
- Use `pio run -e pico_w_ble_experimental` only for BLE skeleton experiments.
- The experimental environment defines
  `PIO_FRAMEWORK_ARDUINO_ENABLE_BLUETOOTH` and `ROVER_ENABLE_BLE_GATT`.
- The default Serial mock environment does not define `ROVER_ENABLE_BLE_GATT`.

BTstack notes:

- BTstack calls must stay inside `src/transport/BleGattTransport.cpp`.
- arduino-pico requires the BT `async_context` system lock before BTstack API
  calls. Use `BluetoothLock` around direct BTstack calls.
- Do not call `cyw43_arch_init()` from this firmware; arduino-pico handles Pico W
  variant boot initialization.
- The exact GATT API calls are intentionally not written yet until verified
  against the selected arduino-pico version.

Bluetooth LE Explorer check:

1. Connect to the configured device name, for example `#01-SDRover`.
2. Confirm custom service UUID
   `7b5a0000-6f5a-4d1d-9c0a-5b4f8b7a0000`.
3. Confirm command write characteristic
   `7b5a0001-6f5a-4d1d-9c0a-5b4f8b7a0000`.
4. Confirm telemetry notify characteristic
   `7b5a0002-6f5a-4d1d-9c0a-5b4f8b7a0000`.
5. Confirm status read characteristic
   `7b5a0003-6f5a-4d1d-9c0a-5b4f8b7a0000`.

Recommended future BLE bring-up order:

1. Verify characteristic discovery.
2. Verify Web app connection.
3. Verify `heartbeat` write.
4. Verify `emergency_stop` write and latch behavior.
5. Verify `cmd_vel` write with TTL safety stop.

BLE disconnect must be treated like heartbeat loss and must lead to motor stop.

Advertise-only expected result:

- A BLE scanner can see the configured name, for example `#01-SDRover`.
- The advertised service UUID matches
  `7b5a0000-6f5a-4d1d-9c0a-5b4f8b7a0000`.

Still not implemented over BLE:

- Mission Profile authorization.
- Schema hash verification.
- Full production JSON parser beyond the limited Lv1 debug/MVP parser.

BLE command write debug check:

1. Connect from the web app with Web Bluetooth.
2. Press Forward, Stop, or E-stop.
3. Confirm Arduino IDE Serial Monitor prints lines like:

```text
BLE command write received bytes=337
BLE command payload preview={... "msg_type":"cmd_vel" ...}
BLE command msg_type=cmd_vel
```

The command write callback copies `valueData()` / `valueLen()` into a fixed
512-byte debug buffer. Payload preview and `msg_type` classification are then
printed from the main loop side. Payloads longer than the buffer are truncated
and marked in the Serial output.

Expected debug classifications:

- Forward / Back / Left / Right / Stop / Neutral: `msg_type=cmd_vel`.
- E-stop: `msg_type=emergency_stop`.
- Unknown or unsupported payloads: `msg_type=unknown`.

At this stage, BLE `emergency_stop`, BLE `heartbeat`, and a limited BLE
`cmd_vel` path are connected to the firmware safety path through
`PacketHandler`. `emergency_stop` latches E-stop and causes the main loop to
fall back to `motor.stop()`. `heartbeat` kicks the existing
`HeartbeatWatchdog`. For Lv1 manual drive, BLE `cmd_vel` is treated as an
open-loop normalized drive command, not as a measured physical velocity. Wheel
encoders, speed estimation, and closed-loop control are future work. The Lv1
goal is simple: command an open-loop duty output, Stop or Neutral to clear it,
and E-stop to stop immediately.

BLE `cmd_vel` is accepted only when E-stop is clear, heartbeat is fresh,
`ttl_ms` is within the firmware limit, and the payload is inside the temporary
firmware limits:

- `abs(vx) <= 1.0`
- `abs(wz) <= 1.0`
- `0 < ttl_ms <= 500`

The current web manual drive commands use one-shot normalized left/right PWM
commands:

- Left output / Right output sliders are UI strength controls from `0` to
  `100` percent. The default is `50` percent.
- Internal negative PWM values mean reverse motor direction. The web UI hides
  that sign and derives it from Forward / Back / Left / Right.
- The current right-side output has a temporary dead-zone compensation in the
  web command generator: `0` percent remains stopped, while non-zero right
  output is mapped into roughly `50` to `100` percent effective duty.
- Forward / Back / Left / Right: send the current slider values with the
  direction signs needed for that operation.
- The web UI has a collapsed manual button assignment control at the bottom of
  the page so each visible direction button can be mapped during bench
  debugging. The dropdown options are shown as motor status codes:
  Forward=`1010`, Back=`0101`, Left=`0110`, Right=`1001`. The first two digits
  are the left motor status and the last two digits are the right motor status.
- Stop: `left_pwm=0.0`, `right_pwm=0.0`, `brake=true`.
- Neutral / coast: `left_pwm=0.0`, `right_pwm=0.0`, `brake=false`,
  `coast=true`.
- Reset E-stop sends `msg_type=reset_estop`. It clears the E-stop latch through
  the same `PacketHandler` path as the Serial mock `r` command. It also keeps
  active manual output cleared, so motors do not restart until the operator
  sends a new drive command.

The current test rover wiring has a direction/sign mismatch relative to the web
button labels. For the smallest and least confusing Lv1 change, the web manual
command generator currently applies that wiring correction before sending
`manual_pwm`. A future Board Profile or Motor HAL mapping should own this
per-board correction.

Stop and Neutral are intentionally different. Stop / release stop uses the
brake path. Neutral is an explicit user command for coast / output off and
should drive the TB67H inputs LOW/LOW. E-stop, heartbeat timeout, TTL expiry,
and disconnect safety still use the local safety-stop path rather than Neutral.

The web app no longer uses press-and-hold repeat for Lv1 manual drive. A drive
command is sent once and the Pico W holds that active manual output while
heartbeat is ok and E-stop is clear. Stop, Neutral, E-stop, heartbeat timeout,
or disconnect clear the active output.

Lv1 BLE manual drive has been verified on the real rover with the current Web
UI and Pico W firmware path. Use this sequence as the reproducible check:

1. In Arduino IDE, enable Bluetooth for arduino-pico and write the BLE-enabled
   firmware build.
2. Start the web app and choose Web Bluetooth.
3. Connect to the matching rover name, for example `#01-SDRover`.
4. Confirm heartbeat is running and the web UI shows `heartbeat=ok` after the
   next `safety_state` notify.
5. Adjust Left output / Right output sliders. The values are saved in
   `localStorage` and restored on the next page load.
6. If needed, open the bottom Command assignment panel and adjust the button
   mapping. These assignments are also saved in `localStorage`.
7. Press Forward / Back / Left / Right and confirm the physical direction.
8. Press Stop and confirm brake stop.
9. Press Neutral and confirm coast / output-off.
10. Press E-stop and confirm `estop=latched` and motor stop.
11. Press Forward while latched and confirm a reject is shown.
12. Press Reset E-stop and confirm `estop=clear`.
13. Confirm motors do not restart after Reset E-stop.
14. Press Forward again and confirm motion starts only after this new command.
15. Disconnect and confirm heartbeat timeout returns the firmware to safety
    stop.
16. Keep Serial mock fallback available and confirm `h`, `hw`, `e`, `r`, and
    `?` still work when using the Serial mock debug path.

Stop / Neutral / E-stop / Reset E-stop have distinct meanings:

- Stop: brake stop command.
- Neutral: coast / output off command.
- E-stop: latched emergency stop.
- Reset E-stop: latch clear only. It does not resume drive and does not restore
  the previously active manual PWM command.

The web app stores these local settings in browser `localStorage`:

- `left_pwm_percent`
- `right_pwm_percent`
- `manual_button_assignments`

If saved values are out of range, malformed, or refer to unknown button
assignments, the web app falls back to safe defaults: 50 percent PWM and the
default Forward / Back / Left / Right mapping. Connection, reconnection, and
Reset E-stop start with `active manual command=none` and never auto-send a drive
command.

Known Lv1 limitations:

- Manual PWM is open-loop output, not physical velocity control.
- There is no encoder, PID, or wheel-speed feedback in this path.
- Web Bluetooth depends on Android Chrome or desktop Chrome support.
- BLE disconnect stops through heartbeat timeout rather than an immediate
  connection-state callback in the motor path.
- Tanegashima competition autonomy and Mission Profile based automatic control
  are future work outside this Lv1 manual drive path.

BLE E-stop check:

1. Connect from the web app with Web Bluetooth.
2. Press E-stop.
3. Confirm Arduino IDE Serial Monitor prints:

```text
BLE command msg_type=emergency_stop
BLE command handling=handled emergency_stop
```

4. Send `?` in Serial Monitor and confirm E-stop is latched.
5. Send `r` in Serial Monitor and confirm the latch can be reset.

BLE motion command check:

1. Lift the rover wheels or put the rover in a safe free-spinning setup.
2. Connect from the web app with Web Bluetooth.
3. Confirm heartbeat is being handled periodically.
4. Send `?` from Serial Monitor and confirm heartbeat is `ok`.
5. Confirm the Left output and Right output sliders start at 50 percent.
6. Move the sliders between 0 and 100 percent.
7. If needed, open the bottom command assignment panel and match the button
   assignments to the current bench wiring.
8. Press Forward / Back / Left / Right and confirm the physical direction
   matches the button label.
9. Press Stop and confirm braking stop behavior.
10. Press Neutral and confirm coast / output-off behavior. The motor driver LEDs
    should go off if the hardware reflects LOW/LOW inputs.
11. Press E-stop and confirm the motors stop and status shows `estop=latched`.
12. While E-stop is latched, confirm drive commands are rejected.
13. Press Reset E-stop in the web UI and confirm status returns to
    `estop=clear`.
14. Confirm the motors do not restart immediately after reset.
15. Press Forward again and confirm drive resumes only after this new command.
16. Disconnect the web app and confirm heartbeat timeout returns the firmware
    to safety stop.

The expected `cmd_vel` diagnostic line includes handling result, reject reason,
sequence, payload, mixed motor command, and safety state:

```text
cmd_vel diagnostic handling=handled reason=cmd_vel accepted mode=drive seq=42 vx=1.000 wz=0.000 brake=false coast=false ttl_ms=300 left=1.000 right=1.000 estop=clear heartbeat=ok cmd=active
```

If a command is rejected, the reason should be visible. Common reasons include
`missing_vx`, `missing_wz`, `invalid_number`, `ttl_out_of_range`, `vx_limit`,
`wz_limit`, `estop_latched`, `heartbeat_timeout`, and `truncated_payload`.

The BLE `cmd_vel` parser is intentionally limited. It is not a full JSON parser
and does not implement Mission Profile authorization or schema hash checks in
firmware.

BLE telemetry notify check:

1. Connect from the web app with Web Bluetooth.
2. Confirm the UI shows connected and heartbeat running.
3. Press Forward, Back, Left, and Right. The web UI should show Pico `ack`
   messages for accepted commands.
4. Press E-stop. The web UI should show `estop=latched` and
   `safety_stop=true` after the next `safety_state` notify.
5. While E-stop is latched, press Forward and confirm the web UI shows a Pico
   `reject` with `reason=estop_latched`.
6. Press Reset E-stop in the web UI and confirm the next `safety_state` returns
   to `estop=clear`.
7. Disconnect the web app and confirm heartbeat timeout eventually returns the
   firmware to safety stop.

Telemetry notify currently sends minimal JSON on the telemetry characteristic:

```json
{"msg_type":"ack","seq":42,"accepted":true,"reason":"cmd_vel accepted"}
{"msg_type":"reject","seq":43,"accepted":false,"reason":"estop_latched"}
{"msg_type":"safety_state","estop":"clear","heartbeat":"ok","cmd":"active","safety_stop":false,"now_ms":1234}
```

Heartbeat command ack is intentionally omitted to avoid flooding the BLE notify
path. `safety_state` is sent at about 1 Hz. UI telemetry display is diagnostic
only; firmware-side E-stop, heartbeat timeout, TTL expiry, and motor stop remain
local Safety Kernel responsibilities.

BLE heartbeat check:

1. Connect from the web app with Web Bluetooth.
2. Confirm Arduino IDE Serial Monitor periodically prints:

```text
BLE command msg_type=heartbeat
BLE command handling=handled heartbeat
```

3. Send `?` in Serial Monitor and confirm heartbeat is `ok`.
4. Disconnect the web app or stop the page.
5. Wait for the watchdog timeout and send `?` again. Heartbeat should return to
   `timeout` and the main loop should be in safety stop.

## Hardware Check Notes

### Phone GNC Bring-up

The web app now has a Phone GNC section for single-target GNSS guidance and
heading hold. Sensors, navigation errors, feedback control, PWM duty targets,
and BLE packet generation run on the mounted phone. Pico W generates the actual
PWM signals and enforces E-stop, heartbeat, and autonomous-command TTL locally.
This new GNC path has not been checked on real hardware in the Codex environment.

Flash the updated firmware before enabling GNC. It accepts `cmd_vel` with
`payload.mode="auto_pwm"` and advertises `autonomy_ttl=true` in `safety_state`.
The web app refuses to start GNC without this capability. Autonomous PWM uses
the same bounded left/right values as manual PWM, but expires after `ttl_ms`
even while heartbeat continues. The web loop sends every 150 ms with a 300 ms
TTL. Existing Lv1 `manual_pwm` continues to hold until an explicit stop or
heartbeat/E-stop safety stop. No GNC calculations have been added to Pico W.

1. Lift the wheels, flash the BLE-enabled firmware, then open the HTTPS web app
   in Android Chrome and connect to the matching `#xx-SDRover`.
2. Check the existing Stop / Neutral / E-stop / Reset E-stop operations first.
3. Mount the phone with the BACK of the screen facing rover forward (phone
   `-Z`). The phone may be upright, upside-down, or sideways in that plane.
   Keep it away from motor/driver magnetic interference.
4. Press Enable phone sensors and grant location/orientation/motion permissions.
   Absolute north-referenced orientation is required; relative yaw and GNSS
   course are not substituted when it is unavailable.
5. Check position, accuracy, corrected heading, Phone up axis, and Forward
   elevation. With the phone top edge up, expect `+Y`; bottom edge up gives
   `-Y`; sideways mounts give `+X` or `-X`. A level rover should read about
   zero forward elevation in every mounting orientation. Adjust Heading offset
   for rear-normal alignment and magnetic/true-north difference.
6. Choose Use Lv1 PWM tuning and button assignments, or uncheck it and adjust
   the separate GNC sliders/assignments. GNC has its own saved settings under
   `rover_gnc_settings_v1`; no motion/running state is restored.
7. Begin with Heading hold and Forward demand 0%. Set a target heading and
   check the sign of the heading error and resulting turn commands with wheels
   lifted. Default final PWM limit is 30%; increase deliberately if necessary.
8. For GNSS target mode, enter one target latitude/longitude in degrees, then
   press Set target. This can be done before BLE connection and is saved for
   the next page load. Use current position copies a fresh phone fix into the
   input fields; Set target is still required. Check the Confirmed target,
   distance/bearing, Goal radius, Slowdown radius, and location accuracy limits.
   Unapplied target edits block Start GNC; setting a target never starts drive.
   GPS arrival is an estimate, not proof of physical contact with the target.
9. Press Start GNC explicitly. Confirm `auto_pwm` commands repeat and their
   acceptance appears in telemetry. Periodic GNC ack does not flood Send Log;
   rejects and state transitions remain visible.
10. Stop GNC / Brake, manual direction buttons, Stop, Neutral, E-stop, disconnect,
    and page backgrounding cancel autonomy. Reset E-stop clears the latch only;
    returning to the page, reconnecting, and fresh sensor data never restart GNC.
11. While wheels remain lifted, disable sensors or interrupt command writes.
    Confirm a brake command and/or the 300 ms autonomous TTL stops output, even
    if heartbeat packets continue. BLE loss still stops via the 1 s watchdog.
12. Recheck Serial mock `hw`, `ha`, `e`, `r`, and `?` as the fallback workflow.

Sensor freshness, telemetry age, browser visibility, and firmware capability
are checked before every control write. Faults require a new Start GNC action.
Phone upside/sideways detection uses the accelerometer-derived up direction;
absolute yaw still requires the orientation/magnetometer estimate. The full W3C
Z-X'-Y'' rotation maps the rear-facing normal into the horizontal north/east
plane; it does not use `360-alpha` as the vehicle heading. Rover axes are
X forward, Y right, Z down. No manual portrait/upside-down switch is needed.

When available, linear acceleration is subtracted from acceleration including
gravity. Otherwise a 250 ms low-pass filter estimates up. This fallback cannot
perfectly separate sustained vehicle acceleration from gravity. Missing motion,
gravity magnitude outside 7--13 m/s2, motion older than 500 ms, orientation/motion
timestamp skew above 500 ms, or up-direction disagreement above 30 degrees
blocks or stops GNC. The 45 degree tilt limit now applies to vehicle FORWARD
elevation, not phone beta/gamma; an upright phone normally has beta=90 degrees.
Bench-check all four mounting orientations with wheels lifted before driving.
Use open outdoor space only after bench validation. Obstacle avoidance, camera
guidance, encoder/PID speed regulation, persistent GNC flight logs, and complete
Mission Database integration remain subsequent work.

Arduino IDE hardware bring-up has been checked with the Serial mock firmware and
was broadly successful. Use Serial Monitor with line ending set to `Newline`.
Confirmed Serial mock commands:

- `h`: heartbeat.
- `w`: forward.
- `s`: reverse.
- `a`: left turn.
- `d`: right turn.
- `x`: stop.
- `n`: neutral.
- `e`: emergency stop.
- `r`: reset E-stop.
- `?`: print status once.
- `?00500`: enable periodic status every 500 ms.
- `?00000`: disable periodic status.
- `hw`, `hs`, `ha`, `hd`, `hx`, `hn`: heartbeat plus motion debug aliases.

PlatformIO build verification is still a separate item because local PlatformIO
availability and toolchain setup differ by environment.

The Serial mock transport is a debug transport for lower I/O and safety-kernel
bring-up before BLE is implemented. It is not the BLE wire protocol.
PlatformIO device monitor should also be used line-by-line: type one command and
press Enter.

Recommended next verification order:

1. Arduino IDE Serial mock check.
2. BLE experimental build check.
3. BLE advertise.
4. Web app connection.
5. `heartbeat`.
6. `emergency_stop`.
7. `cmd_vel`.
