import { describe, expect, it } from "vitest";
import { chooseAiMove } from "../src/ai";
import { createInitialBoard, isLegalMove } from "../src/rules";

describe("basic AI",()=>{
  it.each(["red","black"] as const)("returns a legal move for %s",side=>{
    const board=createInitialBoard();const move=chooseAiMove(board,side,()=>0);
    expect(move).not.toBeNull();expect(isLegalMove(board,side,move!)).toBe(true);
  });
  it("is deterministic with injected random",()=>{
    const board=createInitialBoard();
    expect(chooseAiMove(board,"red",()=>0)).toEqual(chooseAiMove(board,"red",()=>0));
  });
});
