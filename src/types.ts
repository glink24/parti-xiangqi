export type Side = "red" | "black";
export type PieceKind = "general" | "advisor" | "elephant" | "horse" | "rook" | "cannon" | "soldier";
export type Phase = "lobby" | "playing" | "finished";
export type GameMode = "ai" | "pvp";
export type FinishReason = "checkmate" | "stalemate" | "resign" | "general-captured";
export type MoveEvent =
  | "capture" | "check" | "checkmate" | "cannon_bombard" | "rook_charge"
  | "horse_strike" | "cross_river" | "escape_check" | "counter_check"
  | "general_capture" | "flying_general_threat";
export type MoveValidationReason =
  | "no-piece" | "wrong-side" | "out-of-bounds" | "same-square" | "own-piece"
  | "invalid-pattern" | "path-blocked" | "horse-leg-blocked" | "elephant-eye-blocked"
  | "palace-restricted" | "elephant-river" | "soldier-river" | "cannon-screen"
  | "self-check" | "must-answer-check" | "no-legal-moves";
export interface MoveValidationResult { legal: boolean; reason?: MoveValidationReason }
export type AudioCuePhase = "charge" | "launch" | "impact" | "recover";

export interface Position { x: number; y: number }
export interface Piece { id: string; side: Side; kind: PieceKind; position: Position }
export interface Move { from: Position; to: Position }
export interface AppliedMove extends Move {
  id: number;
  pieceId: string;
  pieceKind: PieceKind;
  side: Side;
  capturedId?: string;
  capturedKind?: PieceKind;
  check: boolean;
  checkmate: boolean;
  events: MoveEvent[];
}
export interface Seats { red: string | "ai" | null; black: string | "ai" | null }
export interface PlayerInfo { id: string; name: string; ready: boolean }

export interface GameState {
  schema: 2;
  gameId: number;
  hostId: string | null;
  phase: Phase;
  mode: GameMode;
  players: Record<string, PlayerInfo>;
  seats: Seats;
  board: Piece[];
  turn: Side;
  winner: Side | null;
  finishReason: FinishReason | null;
  lastMove: AppliedMove | null;
  moveNumber: number;
  revision: number;
}

export const opposite = (side: Side): Side => side === "red" ? "black" : "red";
export const samePosition = (a: Position, b: Position) => a.x === b.x && a.y === b.y;
