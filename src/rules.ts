import type { AppliedMove, FinishReason, Move, MoveEvent, MoveValidationReason, MoveValidationResult, Piece, PieceKind, Position, Side } from "./types";
import { opposite, samePosition } from "./types";

const backRank: PieceKind[] = ["rook", "horse", "elephant", "advisor", "general", "advisor", "elephant", "horse", "rook"];

export function createInitialBoard(): Piece[] {
  const pieces: Piece[] = [];
  const add = (side: Side, kind: PieceKind, x: number, y: number) =>
    pieces.push({ id: `${side[0]}-${kind}-${x}-${y}`, side, kind, position: { x, y } });
  for (const side of ["black", "red"] as const) {
    const y = side === "black" ? 0 : 9;
    backRank.forEach((kind, x) => add(side, kind, x, y));
    const cannonY = side === "black" ? 2 : 7;
    add(side, "cannon", 1, cannonY);
    add(side, "cannon", 7, cannonY);
    const soldierY = side === "black" ? 3 : 6;
    for (let x = 0; x <= 8; x += 2) add(side, "soldier", x, soldierY);
  }
  return pieces;
}

export const inBounds = ({ x, y }: Position) => x >= 0 && x < 9 && y >= 0 && y < 10;
export const pieceAt = (board: Piece[], p: Position) => board.find(piece => samePosition(piece.position, p));

function betweenCount(board: Piece[], from: Position, to: Position) {
  let count = 0;
  if (from.x === to.x) {
    for (let y = Math.min(from.y, to.y) + 1; y < Math.max(from.y, to.y); y++) if (pieceAt(board, { x: from.x, y })) count++;
  } else if (from.y === to.y) {
    for (let x = Math.min(from.x, to.x) + 1; x < Math.max(from.x, to.x); x++) if (pieceAt(board, { x, y: from.y })) count++;
  }
  return count;
}

function inPalace(side: Side, p: Position) {
  return p.x >= 3 && p.x <= 5 && (side === "black" ? p.y >= 0 && p.y <= 2 : p.y >= 7 && p.y <= 9);
}

function crossedRiver(side: Side, y: number) {
  return side === "red" ? y <= 4 : y >= 5;
}

function generalsFace(board: Piece[]) {
  const redGeneral = board.find(piece => piece.side === "red" && piece.kind === "general");
  const blackGeneral = board.find(piece => piece.side === "black" && piece.kind === "general");
  return Boolean(redGeneral && blackGeneral && redGeneral.position.x === blackGeneral.position.x
    && betweenCount(board, redGeneral.position, blackGeneral.position) === 0);
}

function patternRejection(board: Piece[], piece: Piece, to: Position): MoveValidationReason | null {
  if (!inBounds(to)) return "out-of-bounds";
  if (samePosition(piece.position, to)) return "same-square";
  const target = pieceAt(board, to);
  if (target?.side === piece.side) return "own-piece";
  const dx = to.x - piece.position.x;
  const dy = to.y - piece.position.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  switch (piece.kind) {
    case "general": {
      if (target?.kind === "general" && piece.position.x === to.x && betweenCount(board, piece.position, to) === 0) return null;
      if (!inPalace(piece.side, to)) return "palace-restricted";
      return ax + ay === 1 ? null : "invalid-pattern";
    }
    case "advisor":
      if (!inPalace(piece.side, to)) return "palace-restricted";
      return ax === 1 && ay === 1 ? null : "invalid-pattern";
    case "elephant": {
      if (ax !== 2 || ay !== 2) return "invalid-pattern";
      if (piece.side === "red" ? to.y < 5 : to.y > 4) return "elephant-river";
      return pieceAt(board, { x: piece.position.x + dx / 2, y: piece.position.y + dy / 2 }) ? "elephant-eye-blocked" : null;
    }
    case "horse": {
      if (!((ax === 1 && ay === 2) || (ax === 2 && ay === 1))) return "invalid-pattern";
      const leg = ax === 2
        ? { x: piece.position.x + Math.sign(dx), y: piece.position.y }
        : { x: piece.position.x, y: piece.position.y + Math.sign(dy) };
      return pieceAt(board, leg) ? "horse-leg-blocked" : null;
    }
    case "rook":
      if (dx !== 0 && dy !== 0) return "invalid-pattern";
      return betweenCount(board, piece.position, to) === 0 ? null : "path-blocked";
    case "cannon": {
      if (dx !== 0 && dy !== 0) return "invalid-pattern";
      const screens = betweenCount(board, piece.position, to);
      return target ? (screens === 1 ? null : "cannon-screen") : (screens === 0 ? null : "cannon-screen");
    }
    case "soldier": {
      const forward = piece.side === "red" ? -1 : 1;
      if (dx === 0 && dy === forward) return null;
      if (ay === 0 && ax === 1 && !crossedRiver(piece.side, piece.position.y)) return "soldier-river";
      return crossedRiver(piece.side, piece.position.y) && ay === 0 && ax === 1 ? null : "invalid-pattern";
    }
  }
}

function pseudoLegal(board: Piece[], piece: Piece, to: Position): boolean {
  return patternRejection(board, piece, to) === null;
}

export function applyMoveUnchecked(board: Piece[], move: Move): Piece[] {
  const moving = pieceAt(board, move.from);
  if (!moving) return board.map(piece => ({ ...piece, position: { ...piece.position } }));
  return board
    .filter(piece => !samePosition(piece.position, move.to))
    .map(piece => piece.id === moving.id ? { ...piece, position: { ...move.to } } : { ...piece, position: { ...piece.position } });
}

export function isInCheck(board: Piece[], side: Side): boolean {
  const general = board.find(piece => piece.side === side && piece.kind === "general");
  if (!general) return true;
  return board.some(piece => piece.side !== side && pseudoLegal(board, piece, general.position));
}

export function validateMove(board: Piece[], side: Side, move: Move): MoveValidationResult {
  const piece = pieceAt(board, move.from);
  if (!piece) return { legal: false, reason: "no-piece" };
  if (piece.side !== side) return { legal: false, reason: "wrong-side" };
  const patternReason = patternRejection(board, piece, move.to);
  if (patternReason) return { legal: false, reason: patternReason };
  if (isInCheck(applyMoveUnchecked(board, move), side)) {
    return { legal: false, reason: isInCheck(board, side) ? "must-answer-check" : "self-check" };
  }
  return { legal: true };
}

export function isLegalMove(board: Piece[], side: Side, move: Move): boolean {
  return validateMove(board, side, move).legal;
}

export function legalMovesForPiece(board: Piece[], piece: Piece): Move[] {
  const moves: Move[] = [];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
    const move = { from: piece.position, to: { x, y } };
    if (isLegalMove(board, piece.side, move)) moves.push(move);
  }
  return moves;
}

export function allLegalMoves(board: Piece[], side: Side): Move[] {
  return board.filter(piece => piece.side === side).flatMap(piece => legalMovesForPiece(board, piece));
}

export function applyLegalMove(board: Piece[], side: Side, move: Move, id: number): { board: Piece[]; applied: AppliedMove; winner: Side | null; reason: FinishReason | null } | null {
  if (!isLegalMove(board, side, move)) return null;
  const moving = pieceAt(board, move.from)!;
  const captured = pieceAt(board, move.to);
  const escapedCheck = isInCheck(board, side);
  const nextBoard = applyMoveUnchecked(board, move);
  const enemy = opposite(side);
  const capturedGeneral = captured?.kind === "general";
  const enemyMoves = capturedGeneral ? [] : allLegalMoves(nextBoard, enemy);
  const check = capturedGeneral || isInCheck(nextBoard, enemy);
  const checkmate = !capturedGeneral && check && enemyMoves.length === 0;
  const stalemate = !capturedGeneral && !check && enemyMoves.length === 0;
  const events: MoveEvent[] = [];
  if (captured) events.push("capture");
  if (check) events.push("check");
  if (checkmate) events.push("checkmate");
  if (capturedGeneral) events.push("general_capture");
  if (captured && moving.kind === "cannon") events.push("cannon_bombard");
  if (captured && moving.kind === "rook") events.push("rook_charge");
  if (captured && moving.kind === "horse") events.push("horse_strike");
  if (moving.kind === "soldier" && !crossedRiver(side, move.from.y) && crossedRiver(side, move.to.y)) events.push("cross_river");
  if (escapedCheck) events.push(check ? "counter_check" : "escape_check");
  if (!capturedGeneral && generalsFace(nextBoard)) events.push("flying_general_threat");
  return {
    board: nextBoard,
    applied: {
      ...move, id, pieceId: moving.id, pieceKind: moving.kind, side,
      capturedId: captured?.id, capturedKind: captured?.kind, check, checkmate, events,
    },
    winner: capturedGeneral || checkmate || stalemate ? side : null,
    reason: capturedGeneral ? "general-captured" : checkmate ? "checkmate" : stalemate ? "stalemate" : null,
  };
}
