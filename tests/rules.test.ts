import { describe, expect, it } from "vitest";
import { allLegalMoves, applyLegalMove, createInitialBoard, isInCheck, isLegalMove, legalMovesForPiece, validateMove } from "../src/rules";
import type { Piece } from "../src/types";

const piece=(id:string,side:"red"|"black",kind:Piece["kind"],x:number,y:number):Piece=>({id,side,kind,position:{x,y}});
const generals=()=>[piece("rg","red","general",4,9),piece("bg","black","general",4,0)];

describe("xiangqi rules",()=>{
  it("creates the canonical 32-piece setup",()=>expect(createInitialBoard()).toHaveLength(32));
  it("blocks a horse at its leg",()=>{
    const board=[...generals(),piece("h","red","horse",1,9),piece("block","red","soldier",1,8)];
    expect(isLegalMove(board,"red",{from:{x:1,y:9},to:{x:2,y:7}})).toBe(false);
  });
  it("blocks an elephant eye and river crossing",()=>{
    const board=[...generals(),piece("e","red","elephant",2,9),piece("eye","black","soldier",3,8)];
    expect(isLegalMove(board,"red",{from:{x:2,y:9},to:{x:4,y:7}})).toBe(false);
    expect(isLegalMove(generals().concat(piece("e","red","elephant",2,5)),"red",{from:{x:2,y:5},to:{x:4,y:3}})).toBe(false);
  });
  it("requires exactly one cannon screen for capture",()=>{
    const base=[...generals(),piece("guard","red","soldier",4,5),piece("c","red","cannon",0,7),piece("target","black","rook",0,2)];
    expect(isLegalMove(base,"red",{from:{x:0,y:7},to:{x:0,y:2}})).toBe(false);
    expect(isLegalMove(base.concat(piece("screen","red","soldier",0,5)),"red",{from:{x:0,y:7},to:{x:0,y:2}})).toBe(true);
  });
  it("allows soldiers sideways only after crossing the river",()=>{
    const before=[...generals(),piece("guard","red","soldier",4,5),piece("s","red","soldier",2,6)];
    const after=[...generals(),piece("guard","red","soldier",4,5),piece("s","red","soldier",2,4)];
    expect(isLegalMove(before,"red",{from:{x:2,y:6},to:{x:3,y:6}})).toBe(false);
    expect(isLegalMove(after,"red",{from:{x:2,y:4},to:{x:3,y:4}})).toBe(true);
  });
  it("enforces palace and flying generals",()=>{
    const board=generals();
    expect(isInCheck(board,"red")).toBe(true);
    expect(isLegalMove(board,"red",{from:{x:4,y:9},to:{x:5,y:9}})).toBe(true);
    expect(isLegalMove(board,"red",{from:{x:4,y:9},to:{x:6,y:9}})).toBe(false);
  });
  it("rejects moves exposing one's own general",()=>{
    const board=[...generals(),piece("shield","red","rook",4,5)];
    expect(isLegalMove(board,"red",{from:{x:4,y:5},to:{x:3,y:5}})).toBe(false);
  });
  it("detects checkmate",()=>{
    const board=[
      piece("rg","red","general",4,9),piece("bg","black","general",4,0),
      piece("r1","red","rook",3,1),piece("r2","red","rook",5,1),piece("r3","red","rook",4,2),
    ];
    const result=applyLegalMove(board,"red",{from:{x:4,y:2},to:{x:4,y:1}},1);
    expect(result?.applied.check).toBe(true);
    expect(result?.applied.checkmate).toBe(true);
    expect(result?.winner).toBe("red");
    expect(result?.applied.events).toEqual(expect.arrayContaining(["check","checkmate"]));
  });
  it("tags cinematic capture and river events deterministically",()=>{
    const cannonBoard=[...generals(),piece("guard","red","soldier",4,5),piece("c","red","cannon",0,7),piece("screen","red","soldier",0,5),piece("target","black","rook",0,2)];
    expect(applyLegalMove(cannonBoard,"red",{from:{x:0,y:7},to:{x:0,y:2}},1)?.applied.events)
      .toEqual(expect.arrayContaining(["capture","cannon_bombard"]));
    const riverBoard=[...generals(),piece("guard","red","soldier",4,5),piece("s","red","soldier",2,5)];
    expect(applyLegalMove(riverBoard,"red",{from:{x:2,y:5},to:{x:2,y:4}},2)?.applied.events).toContain("cross_river");
  });
  it("returns legal moves for every starting side",()=>{
    const board=createInitialBoard();
    expect(allLegalMoves(board,"red").length).toBeGreaterThan(0);
    expect(legalMovesForPiece(board,board.find(p=>p.side==="red"&&p.kind==="horse")!).length).toBeGreaterThan(0);
  });
  it("reports stable rejection reasons",()=>{
    const base=[piece("rg","red","general",4,9),piece("bg","black","general",3,0)];
    expect(validateMove(base,"red",{from:{x:8,y:8},to:{x:8,y:7}}).reason).toBe("no-piece");
    expect(validateMove(base,"red",{from:{x:3,y:0},to:{x:3,y:1}}).reason).toBe("wrong-side");
    expect(validateMove(base,"red",{from:{x:4,y:9},to:{x:4,y:10}}).reason).toBe("out-of-bounds");
    expect(validateMove(base,"red",{from:{x:4,y:9},to:{x:4,y:9}}).reason).toBe("same-square");
    expect(validateMove(base.concat(piece("own","red","advisor",4,8)),"red",{from:{x:4,y:9},to:{x:4,y:8}}).reason).toBe("own-piece");
    expect(validateMove(base,"red",{from:{x:4,y:9},to:{x:3,y:8}}).reason).toBe("invalid-pattern");
    expect(validateMove(base.concat(piece("r","red","rook",0,9),piece("block","red","soldier",0,8)),"red",{from:{x:0,y:9},to:{x:0,y:7}}).reason).toBe("path-blocked");
    expect(validateMove(base.concat(piece("h","red","horse",1,9),piece("leg","red","soldier",1,8)),"red",{from:{x:1,y:9},to:{x:2,y:7}}).reason).toBe("horse-leg-blocked");
    expect(validateMove(base.concat(piece("e","red","elephant",2,9),piece("eye","red","soldier",3,8)),"red",{from:{x:2,y:9},to:{x:4,y:7}}).reason).toBe("elephant-eye-blocked");
    expect(validateMove(base,"red",{from:{x:4,y:9},to:{x:6,y:9}}).reason).toBe("palace-restricted");
    expect(validateMove(base.concat(piece("e","red","elephant",2,5)),"red",{from:{x:2,y:5},to:{x:4,y:3}}).reason).toBe("elephant-river");
    expect(validateMove(base.concat(piece("s","red","soldier",2,6)),"red",{from:{x:2,y:6},to:{x:3,y:6}}).reason).toBe("soldier-river");
  });
  it("distinguishes cannon screens and general exposure",()=>{
    const base=[piece("rg","red","general",4,9),piece("bg","black","general",3,0)];
    const noScreen=base.concat(piece("c","red","cannon",0,5),piece("target","black","soldier",0,3));
    expect(validateMove(noScreen,"red",{from:{x:0,y:5},to:{x:0,y:3}}).reason).toBe("cannon-screen");
    const tooMany=base.concat(piece("c","red","cannon",0,7),piece("s1","red","soldier",0,6),piece("s2","red","soldier",0,5),piece("target","black","soldier",0,3));
    expect(validateMove(tooMany,"red",{from:{x:0,y:7},to:{x:0,y:3}}).reason).toBe("cannon-screen");
    const pinned=[
      piece("rg","red","general",4,9),piece("bg","black","general",3,0),piece("br","black","rook",4,0),
      piece("moving","red","cannon",4,5),piece("screen","red","cannon",2,5),piece("target","black","soldier",0,5),
    ];
    expect(validateMove(pinned,"red",{from:{x:4,y:5},to:{x:0,y:5}}).reason).toBe("self-check");
  });
  it("requires an in-check side to answer the check",()=>{
    const board=[
      piece("rg","red","general",4,9),piece("bg","black","general",3,0),piece("br","black","rook",4,5),
      piece("s","red","soldier",0,6),
    ];
    expect(validateMove(board,"red",{from:{x:0,y:6},to:{x:0,y:5}}).reason).toBe("must-answer-check");
  });
});
