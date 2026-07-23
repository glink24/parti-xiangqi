import type { MoveEvent, PieceKind } from "./types";

export type ShotPhase = "prepare" | "hold" | "action" | "impact" | "settle" | "restore";
export type ShotTemplate =
  | "none"
  | "capture"
  | "river"
  | "defense"
  | "cannon"
  | "rook"
  | "horse"
  | "check"
  | "finale";

export interface ShotSchedule {
  template: ShotTemplate;
  controlsCamera: boolean;
  total: number;
  boundaries: Record<ShotPhase, readonly [number, number]>;
}

export interface FramingRequest {
  from: { x: number; z: number };
  to: { x: number; z: number };
  viewportWidth: number;
  viewportHeight: number;
  fovDegrees: number;
  template: ShotTemplate;
}

export interface FramingResult {
  target: { x: number; y: number; z: number };
  distance: number;
  height: number;
  lateral: number;
  lead: number;
}

const tactical = new Set<MoveEvent>([
  "capture", "cross_river", "escape_check", "counter_check", "check",
  "checkmate", "general_capture", "cannon_bombard", "rook_charge",
  "horse_strike", "flying_general_threat",
]);

export function selectShotTemplate(events: MoveEvent[], kind: PieceKind): ShotTemplate {
  if (events.includes("checkmate") || events.includes("general_capture")) return "finale";
  if (events.includes("cannon_bombard") || (kind === "cannon" && events.includes("capture"))) return "cannon";
  if (events.includes("rook_charge") || (kind === "rook" && events.includes("capture"))) return "rook";
  if (events.includes("horse_strike") || (kind === "horse" && events.includes("capture"))) return "horse";
  if (events.includes("counter_check") || events.includes("escape_check")) return "defense";
  if (events.includes("check") || events.includes("flying_general_threat")) return "check";
  if (events.includes("capture")) return "capture";
  if (events.includes("cross_river")) return "river";
  return "none";
}

export function createShotSchedule(events: MoveEvent[], kind: PieceKind, reducedMotion = false): ShotSchedule {
  const template = selectShotTemplate(events, kind);
  const controlsCamera = !reducedMotion && template !== "none" && events.some(event => tactical.has(event));
  if (!controlsCamera) {
    return {
      template,
      controlsCamera: false,
      total: reducedMotion ? 450 : 820,
      boundaries: {
        prepare: [0, 0], hold: [0, 0], action: [0, .68],
        impact: [.68, .78], settle: [.78, 1], restore: [1, 1],
      },
    };
  }
  const total = template === "finale" ? 3900
    : ["cannon", "rook", "horse"].includes(template) ? 2600
      : ["defense", "check"].includes(template) ? 2100 : 1750;
  const restoreStart = 1 - Math.min(.46, 800 / total);
  const settleStart = restoreStart - .07;
  const impactStart = settleStart - .09;
  return {
    template,
    controlsCamera: true,
    total,
    boundaries: {
      prepare: [0, .2],
      hold: [.2, .27],
      action: [.27, impactStart],
      impact: [impactStart, settleStart],
      settle: [settleStart, restoreStart],
      restore: [restoreStart, 1],
    },
  };
}

export function phaseAt(schedule: ShotSchedule, progress: number): ShotPhase {
  const p = Math.max(0, Math.min(1, progress));
  for (const phase of ["prepare", "hold", "action", "impact", "settle"] as const) {
    const [, end] = schedule.boundaries[phase];
    if (p < end) return phase;
  }
  return schedule.controlsCamera ? "restore" : "settle";
}

export function phaseProgress(schedule: ShotSchedule, phase: ShotPhase, progress: number) {
  const [start, end] = schedule.boundaries[phase];
  if (end <= start) return progress >= end ? 1 : 0;
  return Math.max(0, Math.min(1, (progress - start) / (end - start)));
}

export function planFraming(request: FramingRequest): FramingResult {
  const dx = request.to.x - request.from.x;
  const dz = request.to.z - request.from.z;
  const length = Math.hypot(dx, dz);
  const portrait = request.viewportHeight > request.viewportWidth * 1.05;
  const aspect = Math.max(.48, request.viewportWidth / Math.max(1, request.viewportHeight));
  const verticalFov = request.fovDegrees * Math.PI / 180;
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect);
  const requiredSpan = Math.max(3.2, length + 2.7);
  const limitingFov = Math.max(.35, Math.min(verticalFov, horizontalFov));
  const fitDistance = (requiredSpan / 2) / Math.tan(limitingFov / 2);
  const templateScale = request.template === "finale" ? 1.18
    : request.template === "river" ? 1.12
      : request.template === "rook" ? 1.06 : 1;
  const distance = Math.max(portrait ? 9.8 : 7.4, fitDistance * (portrait ? 1.28 : 1.08) * templateScale);
  const lead = request.template === "rook" ? .64
    : request.template === "cannon" ? .57
      : request.template === "horse" ? .55 : .5;
  return {
    target: {
      x: request.from.x + dx * lead,
      y: portrait ? .72 : .58,
      z: request.from.z + dz * lead,
    },
    distance,
    height: Math.min(9.5, distance * (portrait ? .68 : .46)),
    lateral: Math.min(portrait ? 2.2 : 4.2, Math.max(1.7, length * .34 + 1.4)),
    lead,
  };
}
