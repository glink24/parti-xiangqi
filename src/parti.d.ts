import type { GameState } from "./types";

declare global {
  const parti: {
    playerId: string | null;
    getState(): GameState | null;
    onState(handler: (state: GameState) => void): () => void;
    onEvent(event: string, handler: (payload: unknown) => void): () => void;
    action(action: string, payload?: unknown): Promise<{ ok: true }>;
    exposeToAgent(describe: (state: GameState) => unknown): void;
    ready(): void;
    leave(): void;
    log(...args: unknown[]): void;
  };
}

export {};
