import { evaluateGuidance } from "./guidance";
import { GNC_PERIOD_MS, GNC_TTL_MS, stoppedGncOutput, type GncExecutionTarget, type GncInput, type GncOutput } from "./types";

interface GncControllerOptions {
  getInput(): GncInput;
  sendDrive(output: GncOutput): Promise<void>;
  sendStop(reason: string): Promise<void>;
  onUpdate(output: GncOutput): void;
}

export class GncController {
  #timer: ReturnType<typeof setInterval> | null = null;
  #running = false;
  #sending = false;
  #generation = 0;
  #lastTickMs = 0;
  #sendStartedMs = 0;
  #executionTarget: GncExecutionTarget = "rover";

  constructor(private readonly options: GncControllerOptions) {}

  isRunning(): boolean { return this.#running; }

  start(): void {
    if (this.#running || this.#sending) return;
    this.#running = true;
    this.#generation++;
    const input = this.options.getInput();
    this.#executionTarget = input.executionTarget ?? "rover";
    this.#lastTickMs = input.nowMs;
    this.#timer = setInterval(() => { void this.tick(); }, GNC_PERIOD_MS);
    void this.tick();
  }

  stop(reason: string, sendBrake = true): void {
    const wasRunning = this.#running;
    this.#running = false;
    this.#generation++;
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    if (!wasRunning) return;
    this.options.onUpdate({ ...stoppedGncOutput, status: "safe_stop", reason });
    if (sendBrake && this.#executionTarget === "rover") {
      void this.options.sendStop(reason).catch(() => {
        // auto_pwm expires locally even if its final brake write fails.
      });
    }
  }

  async tick(): Promise<void> {
    if (!this.#running) return;
    const generation = this.#generation;
    const input = this.options.getInput();
    if ((input.executionTarget ?? "rover") !== this.#executionTarget) {
      this.stop("execution_target_changed");
      return;
    }
    const elapsed = input.nowMs - this.#lastTickMs;
    if (elapsed < 0 || elapsed > GNC_TTL_MS) {
      this.stop("control_loop_late");
      return;
    }
    this.#lastTickMs = input.nowMs;
    const output = evaluateGuidance(input);
    if (output.status !== "running") {
      this.stop(output.reason);
      this.options.onUpdate(output);
      return;
    }
    if (this.#executionTarget === "human") {
      this.options.onUpdate(output);
      return;
    }
    if (this.#sending) {
      if (input.nowMs - this.#sendStartedMs >= GNC_TTL_MS) this.stop("command_send_timeout");
      return;
    }
    this.#sending = true;
    this.#sendStartedMs = input.nowMs;
    try {
      await this.options.sendDrive(output);
      if (this.#running && generation === this.#generation) this.options.onUpdate(output);
    } catch (error) {
      if (this.#running && generation === this.#generation) {
        this.stop(`send_error: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      this.#sending = false;
    }
  }
}
