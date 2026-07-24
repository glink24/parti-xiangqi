export interface AnimationCursor {
  gameId: number | null;
  moveId: number;
}

export interface AnimationCursorUpdate {
  newGame: boolean;
  newMove: boolean;
}

export function consumeAnimationState(
  cursor: AnimationCursor,
  gameId: number,
  moveId: number | null,
): AnimationCursorUpdate {
  if (cursor.gameId === null) {
    cursor.gameId = gameId;
    cursor.moveId = moveId ?? 0;
    return { newGame: false, newMove: false };
  }

  const newGame = cursor.gameId !== gameId;
  if (newGame) {
    cursor.gameId = gameId;
    cursor.moveId = 0;
  }

  const newMove = moveId !== null && moveId > cursor.moveId;
  if (newMove) cursor.moveId = moveId;
  return { newGame, newMove };
}
