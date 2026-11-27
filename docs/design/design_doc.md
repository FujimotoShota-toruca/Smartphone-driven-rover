# デザインドック初版

作成日: 2026-06-08

## 1. 背景

本プロジェクトは、スマートフォンを利用した2輪独立駆動ローバーのソフトウェアアーキテクチャを設計・実装するものである。

システムは、スマホを主計算機/OBC、Raspberry Pi Pico Wを下位I/O制御器、PC/Cloudを地上局・通信系として扱う。Lv1〜Lv3の段階的な成果物を主とし、種子島ロケットコンテスト対応やROS/Simulator連携はMission Profile/Adapterとして扱う。

## 2. 全体構成

```text
PC Ground Station Web App
  ↕ WSS
Cloud Mission Server
  ↕ WSS
Smartphone OBC Web/PWA
  ↕ BLE GATT / JSON over BLE
Raspberry Pi Pico W lower I/O controller
  ↕ GPIO/PWM/ADC/I2C/SPI
Rover Plant
```

## 3. 3層分離

### Core Platform

Lv1〜Lv3を実現する共通スマホローバー基盤。

- Web/PWA
- BLE Transport
- WSS Transport
- Mission Database
- Safety Kernel
- Logger/Replay
- Cloud Mission Server
- PC Ground Station

### Mission Profile

運用条件・制約を定義する。

例:

- engineering_rover_demo
- autonomous_cone_rover
- tanegashima_auto_control
- mini_satellite_demo
- ros_simulation_bridge

### Board Profile

Pico Wのピンアサイン、搭載I/O、使用可能capabilityを定義する。

例:

- minimal_2wheel_pico_board
- tanegashima_rover_board
- virtual_sim_board

## 4. 責務分担

### Smartphone OBC

- Lv1: 手動操作UI、BLE接続管理、cmd_vel生成、テレメトリ表示
- Lv2: GNSS取得、カメラ取得、状態推定、GNSS誘導、CAM Visual Servoing、ゴール判定
- Lv3: PC/Cloudとの通信、コマンド検査、Pico Wへの転送、ログ同期

### Pico W

Core責務:

- BLE GATT Peripheral
- JSON over BLE packet処理
- cmd_vel受信/検査
- 左右モータ指令変換
- stop/brake/coast/neutral
- heartbeat監視
- watchdog安全停止
- E-stop latch
- pico_hkテレメトリ生成

Board Profile依存責務:

- ニクロム線制御
- CdSセル読み取り
- Limit switch読み取り
- microSDログ保存
- 状態LED制御
- I2C追加センサI/F
- 将来のエンコーダ/電流センサ/ToF等

### Cloud Mission Server

- 認証・認可
- mission_id / rover_id / node_id管理
- WSS中継
- テレメトリ保存
- コマンドログ
- schema/profile hash確認
- Lv3での地上局連携

### PC Ground Station

- テレメトリ監視
- コマンド送信
- ログ閲覧
- リプレイ
- Mission/Profile管理
- 将来的なROS/Simulator Adapter接続

## 5. 通信設計

### BLE

- Pico W ↔ Smartphone OBC
- JSON over BLE
- PacketCodec層を導入
- 将来CBOR/MessagePack/独自バイナリへ移行可能

### WSS

- PC ↔ Cloud ↔ Smartphone
- Lv3で必須
- Cloud Mission Serverが認証・認可・ログ保存を担当

## 6. Packet Envelope

初期案:

```json
{
  "protocol_version": 1,
  "mission_id": "engineering_rover_demo",
  "rover_id": "rover_01",
  "packet_type": "command",
  "msg_type": "cmd_vel",
  "seq": 1024,
  "timestamp_ms": 12345678,
  "ttl_ms": 300,
  "schema": {
    "core_protocol_hash": "core-abc",
    "mission_db_hash": "mission-def",
    "board_profile_hash": "board-ghi"
  },
  "payload": {}
}
```

## 7. Mission Database

正本はYAML。

- commands.yaml
- telemetry.yaml
- safety.yaml
- mission_profile.yaml
- board_profile.yaml
- ui.yaml

sequence/DSLは将来拡張。

## 8. Safety Kernel

固定:

- E-stopは常時有効
- E-stopはlatch式
- heartbeat timeout時はPico Wが安全停止
- cmd_velはttl_ms必須
- stop/brake/coast/neutralを明確化
- schema_hash不一致時は通常コマンド禁止
- release系はarmなしでfire不可
- release系は最大通電時間を持つ
- 未知コマンドは拒否

Profile設定可能:

- max_vx
- max_wz
- max_motor_cmd
- motor_slew_rate
- heartbeat_timeout_ms
- cmd_vel_default_ttl_ms
- release_fire_duration_ms
- release_allowed_modes
- remote_uplink_allowed
- manual_override_allowed

## 9. Lv2 自律制御

基本モード:

```text
IDLE
MANUAL
AUTO_ARMED
GNSS_GUIDANCE
CONE_SEARCH
CAM_VISUAL_SERVOING
GOAL
SAFE_STOP
MANUAL_OVERRIDE
ABORT
```

基本制御:

```text
GNSS:
  heading_error = wrap(target_bearing - current_heading)
  wz = k_heading * heading_error
  vx = v_nominal * speed_scale(distance_to_goal)

CAM:
  ex = cone_center_x - image_center_x
  wz = -k_cam * ex
  vx = vx_safe or vx_attack
```

### 9.1 スマホ内GNCの初期実装

最初の対象はGNSS単一目標誘導と方位保持。センサ取得、位置・方位偏差、制御量、
左右PWM Duty目標、BLE送信までを `apps/web/src/gnc/` で実行する。
Pico WはGPIO/PWM波形の生成とローカル安全停止を担当する。

- Navigation: Geolocation APIの位置・精度・取得時刻と、絶対方位のDeviceOrientation。
  GNSSのheadingは移動方向なので機体方位には転用しない。
- Guidance: GeographicLibのWGS84逆解で目標までの距離と真北基準方位を計算する。
  方位偏差は最短回転の `[-180, 180)` degにwrapする。
- Control: 方位P制御、旋回出力上限、方位差が大きい場合のその場旋回、目標近傍の減速。
  最終左右PWMは一様スケーリングしてUI指定の上限に収める。
- スマホの画面背面（端末座標の `-Z`）を機体前方として固定する。画面内の上下・
  縦横の向きは指定しない。ローバー座標はFRD（X前、Y右、Z下）とする。
  端末座標は `+X` が画面右端、`+Y` が画面上端、`+Z` が画面表側。
  重力から上方向 `u_P` を求め、`f_P=(0,0,-1)`、
  `r_P=normalize(f_P cross u_P)`、`d_P=f_P cross r_P` として
  端末→ローバー変換の各行を `f_P, r_P, d_P` で定義する。
- 上下判定には `devicemotion.accelerationIncludingGravity - acceleration` を使う。
  線形加速度が取得できない端末では重力込み加速度を時定数250 msでローパスする。
  この値は静止時に上向きの比力であり、物理的な重力の向きとは逆になる。
  7〜13 m/s2から外れた読み取り、欠測、500 ms超の重力観測断は停止条件とする。
- 方位はW3Cの `R_earth_from_phone = Rz(alpha) Rx(beta) Ry(gamma)` と、
  重力で水平化した背面方向から求める。`360-alpha` だけでは上下逆や横向きで
  誤方位になる。重力だけではヨーは決まらないので、絶対方位は引き続き必須。
  方位・加速度の観測時刻差は500 ms以内、両者の上方向差は30 deg以内とする。
  磁北・真北差や背面の取付ヨー誤差は方位補正値で合わせる。
  安全な傾きの上限45 degは端末のbeta/gammaではなく機体前方の仰俯角に適用する。
  背面がほぼ鉛直では方位角が不定になるため停止する。
- PWMチューニングはLv1の左右設定・ボタン割り当てを共有するか、自律専用設定を使うか
  UIで切り替える。独立設定はLv1のlocalStorageを変更しない。右側の暫定Duty補正は
  既存のコマンド生成を共用し、最終PWM上限はその後で適用する。
- 設定は保存するが実行状態は保存しない。モード・パラメータ変更は停止中に行う。
  接続、Reset E-stop、センサ復帰、ページ再表示によって自律を再開しない。
- 目標座標は入力と確定を分離する。`Set target` で確定した座標だけを保存・制御に使う。
  BLE未接続でも事前設定でき、現在地の取り込みも可能。未確定の編集がある間は
  GNSS制御を開始できず、目標の確定だけでは走行を開始しない。
- 自律は `cmd_vel` / `payload.mode="auto_pwm"` を150 ms周期、TTL 300 msで送る。
  Lv1の `manual_pwm` 保持動作とは異なり、自律指令はheartbeat継続中でもTTLで停止する。
  firmwareが `safety_state.autonomy_ttl=true` を通知することを開始条件とする。
- 欠測・古い観測・低精度位置・telemetry断・E-stop・heartbeat timeout・送信失敗・
  300 msを超えた制御周期遅延・画面非表示で停止し、明示的な再開始を要求する。
  GNSS到達判定は位置精度もgoal radius以下のときだけ行う。
- 通常走行は既存 `CommandAuthorizationPipeline` を `origin=phone_autonomy` で通す。
  手動操作、Stop、Neutral、E-stopは自律ループをキャンセルしてから処理する。

参照: [W3C Geolocation](https://www.w3.org/TR/geolocation/)、
[W3C Device Orientation](https://www.w3.org/TR/orientation-event/)、
[GeographicLib JavaScript](https://geographiclib.sourceforge.io/html/js/)。

## 10. ログ・リプレイ

正本ログ:

- スマホOBCのJSONLイベントログ

冗長ログ:

- Pico W microSD下位I/Oログ

同期ログ:

- Lv3でCloud/PCへWSS同期

提出・説明用:

- CSV export

将来:

- ROS/Simulator AdapterでJSONLまたはLive Telemetryを変換

## 11. ROS/Simulator連携

ROSはCore Platformに組み込まず、Adapterとして接続する。

```text
JSONL event log / WSS telemetry
  ↓
ROS/Simulator Adapter
  ↓
ROS topics / simulator inputs
```

## 12. 実装方針

- monorepo + 厳格なpackage境界
- Mission Database / Protocol定義を単一正本として管理
- Codex等への投入はCapability単位Issue
- Safety-critical部分はMicro Issue化して重点レビュー
