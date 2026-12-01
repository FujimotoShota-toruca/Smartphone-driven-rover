import { compassPoint, humanInstruction } from "./humanGuidance";
import type { GncOutput } from "./types";

export function HumanGuidanceDisplay({ output }: { output: GncOutput }) {
  const instruction = humanInstruction(output);
  const valid = output.status === "running" || output.status === "goal";
  const bearing = (value: number | null) => value !== null && Number.isFinite(value)
    ? `${value.toFixed(1)} deg ${compassPoint(value)}` : "unavailable";
  return (
    <section className="humanGuidance" aria-label="Human guidance">
      <div className="guidanceCompass" role="img"
        aria-label={`North-up compass: heading ${bearing(valid ? output.headingDeg : null)}, target ${bearing(valid ? output.bearingDeg : null)}`}>
        <span className="compassNorth">N</span><span className="compassEast">E</span>
        <span className="compassSouth">S</span><span className="compassWest">W</span>
        {valid && output.bearingDeg !== null && <span className="compassNeedle targetNeedle"
          style={{ transform: `rotate(${output.bearingDeg}deg)` }} />}
        {valid && output.headingDeg !== null && <span className="compassNeedle headingNeedle"
          style={{ transform: `rotate(${output.headingDeg}deg)` }} />}
        <span className="compassCenter" />
      </div>
      <div className="humanInstruction">
        <span className="displayOnlyBadge">Display only / No drive writes</span>
        <output className={`humanAction ${instruction.action}`} aria-live="polite" aria-label="Walking instruction">
          {instruction.label}
        </output>
        <dl className="humanReadouts">
          <div><dt>Target / green</dt><dd>{bearing(valid ? output.bearingDeg : null)}</dd></div>
          <div><dt>Phone back / black</dt><dd>{bearing(valid ? output.headingDeg : null)}</dd></div>
          <div><dt>Command direction</dt><dd>{bearing(instruction.travelBearingDeg)}</dd></div>
          <div><dt>Distance to target</dt><dd>{valid && output.distanceM !== null ? `${output.distanceM.toFixed(1)} m` : "unavailable"}</dd></div>
          <div><dt>Forward / clockwise demand</dt><dd>{(output.demand.forward * 100).toFixed(1)}% / {(output.demand.clockwiseTurn * 100).toFixed(1)}%</dd></div>
          <div><dt>Calculated PWM L / R</dt><dd>{output.command.leftPwm.toFixed(3)} / {output.command.rightPwm.toFixed(3)}</dd></div>
        </dl>
      </div>
    </section>
  );
}
