import { describe, expect, it } from "vitest";
import { createShotSchedule, phaseAt, planFraming, selectShotTemplate } from "../src/camera-director";

describe("camera director", () => {
  it("keeps ordinary moves out of camera control", () => {
    const schedule = createShotSchedule([], "soldier");
    expect(schedule.controlsCamera).toBe(false);
    expect(selectShotTemplate([], "soldier")).toBe("none");
  });

  it("uses deterministic tactical template priority", () => {
    expect(selectShotTemplate(["capture", "checkmate", "rook_charge"], "rook")).toBe("finale");
    expect(selectShotTemplate(["capture", "cannon_bombard", "check"], "cannon")).toBe("cannon");
    expect(selectShotTemplate(["capture", "counter_check"], "advisor")).toBe("defense");
  });

  it("holds the piece before the action phase", () => {
    const schedule = createShotSchedule(["cannon_bombard", "capture"], "cannon");
    expect(phaseAt(schedule, .1)).toBe("prepare");
    expect(phaseAt(schedule, .23)).toBe("hold");
    expect(phaseAt(schedule, .3)).toBe("action");
  });

  it("reserves a comfortable camera restore window", () => {
    const capture = createShotSchedule(["capture"], "soldier");
    const cannon = createShotSchedule(["capture", "cannon_bombard"], "cannon");
    expect((1 - capture.boundaries.restore[0]) * capture.total).toBeGreaterThanOrEqual(700);
    expect((1 - cannon.boundaries.restore[0]) * cannon.total).toBeGreaterThanOrEqual(700);
  });

  it("adds distance and height for portrait framing", () => {
    const base = {
      from: { x: -4, z: -4.5 },
      to: { x: 4, z: 4.5 },
      fovDegrees: 52,
      template: "rook" as const,
    };
    const landscape = planFraming({ ...base, viewportWidth: 1280, viewportHeight: 720 });
    const portrait = planFraming({ ...base, viewportWidth: 390, viewportHeight: 844 });
    expect(portrait.distance).toBeGreaterThan(landscape.distance);
    expect(portrait.height).toBeGreaterThan(landscape.height);
  });

  it("disables camera takeover in reduced motion mode", () => {
    const schedule = createShotSchedule(["check", "capture"], "rook", true);
    expect(schedule.controlsCamera).toBe(false);
    expect(schedule.total).toBe(450);
  });
});
