import { describe, expect, it } from "vitest";
import { consumeAnimationState, type AnimationCursor } from "../src/animation-cursor";

const cursor = (): AnimationCursor => ({ gameId: null, moveId: 0 });

describe("animation cursor", () => {
  it("does not replay the latest move when joining a game in progress", () => {
    const state = cursor();
    expect(consumeAnimationState(state, 3, 8)).toEqual({ newGame: false, newMove: false });
    expect(state).toEqual({ gameId: 3, moveId: 8 });
  });

  it("does not replay duplicate state updates in one game", () => {
    const state = cursor();
    consumeAnimationState(state, 1, null);
    expect(consumeAnimationState(state, 1, 1).newMove).toBe(true);
    expect(consumeAnimationState(state, 1, 1).newMove).toBe(false);
  });

  it("accepts move ids that restart from one in a rematch", () => {
    const state = cursor();
    consumeAnimationState(state, 1, null);
    consumeAnimationState(state, 1, 42);
    expect(consumeAnimationState(state, 2, null)).toEqual({ newGame: true, newMove: false });
    expect(consumeAnimationState(state, 2, 1)).toEqual({ newGame: false, newMove: true });
  });

  it("accepts an AI opening move when the new-game snapshot is coalesced", () => {
    const state = cursor();
    consumeAnimationState(state, 1, 18);
    expect(consumeAnimationState(state, 2, 1)).toEqual({ newGame: true, newMove: true });
  });
});
