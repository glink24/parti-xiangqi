import { allLegalMoves, applyMoveUnchecked, isInCheck, pieceAt } from "./rules";
import type { Move, Piece, PieceKind, Side } from "./types";
import { opposite } from "./types";

const values: Record<PieceKind, number> = {
  general: 100000, rook: 900, cannon: 450, horse: 420, elephant: 200, advisor: 200, soldier: 100,
};

function evaluate(board: Piece[], side: Side): number {
  let score = 0;
  for (const piece of board) {
    let value = values[piece.kind];
    if (piece.kind === "soldier") {
      const advanced = piece.side === "red" ? 9 - piece.position.y : piece.position.y;
      value += advanced * 9;
    }
    score += piece.side === side ? value : -value;
  }
  if (isInCheck(board, opposite(side))) score += 45;
  if (isInCheck(board, side)) score -= 55;
  return score;
}

function orderedMoves(board: Piece[], side: Side) {
  return allLegalMoves(board, side).sort((a, b) =>
    (pieceAt(board, b.to) ? values[pieceAt(board, b.to)!.kind] : 0) -
    (pieceAt(board, a.to) ? values[pieceAt(board, a.to)!.kind] : 0));
}

function search(board: Piece[], turn: Side, root: Side, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return evaluate(board, root);
  const moves = orderedMoves(board, turn);
  if (!moves.length) return isInCheck(board, turn) ? (turn === root ? -99999 : 99999) : (turn === root ? -50000 : 50000);
  if (turn === root) {
    let best = -Infinity;
    for (const move of moves) {
      best = Math.max(best, search(applyMoveUnchecked(board, move), opposite(turn), root, depth - 1, alpha, beta));
      alpha = Math.max(alpha, best);
      if (beta <= alpha) break;
    }
    return best;
  }
  let best = Infinity;
  for (const move of moves) {
    best = Math.min(best, search(applyMoveUnchecked(board, move), opposite(turn), root, depth - 1, alpha, beta));
    beta = Math.min(beta, best);
    if (beta <= alpha) break;
  }
  return best;
}

export function chooseAiMove(board: Piece[], side: Side, random = Math.random): Move | null {
  const moves = orderedMoves(board, side);
  if (!moves.length) return null;
  let bestScore = -Infinity;
  let candidates: Move[] = [];
  for (const move of moves) {
    const score = search(applyMoveUnchecked(board, move), opposite(side), side, 1, -Infinity, Infinity);
    if (score > bestScore) {
      bestScore = score;
      candidates = [move];
    } else if (score === bestScore) candidates.push(move);
  }
  return candidates[Math.floor(random() * candidates.length)] ?? candidates[0] ?? null;
}
