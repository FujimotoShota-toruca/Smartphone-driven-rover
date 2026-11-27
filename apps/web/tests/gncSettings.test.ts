// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { defaultGncSettings, GNC_SETTINGS_KEY, loadGncSettings, saveGncSettings, validateGncSettings } from "../src/gnc/gncSettings";

describe("GNC settings", () => {
  beforeEach(() => localStorage.clear());

  it("persists modes, targets and independent tuning without altering Lv1 storage", () => {
    localStorage.setItem("left_pwm_percent", "60");
    const settings = defaultGncSettings();
    settings.shareManualPwm = false;
    settings.mode = "heading_hold";
    settings.targetHeadingDeg = 90;
    settings.independentPwm.leftPwmPercent = 20;
    saveGncSettings(settings);
    expect(loadGncSettings()).toEqual(settings);
    expect(localStorage.getItem("left_pwm_percent")).toBe("60");
    expect(JSON.parse(localStorage.getItem(GNC_SETTINGS_KEY)!)).not.toHaveProperty("running");
  });

  it("restores safe defaults for malformed, nonfinite and out-of-range values", () => {
    localStorage.setItem(GNC_SETTINGS_KEY, "broken");
    expect(loadGncSettings()).toEqual(defaultGncSettings());
    localStorage.setItem(GNC_SETTINGS_KEY, JSON.stringify({
      cruisePercent: 1000, headingGain: "0.1", maxOutputPercent: null,
      mode: "unknown", independentPwm: { leftPwmPercent: 200, buttonAssignments: {} },
    }));
    expect(loadGncSettings()).toEqual(defaultGncSettings());
  });

  it("does not apply inactive private calibration when sharing Lv1 tuning", () => {
    const settings = defaultGncSettings();
    settings.mode = "heading_hold";
    settings.independentPwm.buttonAssignments.back = "forward";
    expect(validateGncSettings(settings)).toBeNull();
    settings.shareManualPwm = false;
    expect(validateGncSettings(settings)).toBe("invalid_pwm_tuning");
  });
});
