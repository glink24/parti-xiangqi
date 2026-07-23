import type { GameMode, Seats } from "./types";

export function randomSeats(playerIds: string[], mode: GameMode, random: () => number): Seats {
  const first = playerIds[0] ?? null;
  const second = mode === "ai" ? "ai" : playerIds[1] ?? null;
  return random() < 0.5
    ? { red: first, black: second }
    : { red: second, black: first };
}
