import { describe, expect, it } from "vitest";
import { randomSeats } from "../src/match";

describe("random side assignment",()=>{
  it("assigns both multiplayer orientations",()=>{
    expect(randomSeats(["host","guest"],"pvp",()=>0)).toEqual({red:"host",black:"guest"});
    expect(randomSeats(["host","guest"],"pvp",()=>.9)).toEqual({red:"guest",black:"host"});
  });
  it("lets AI play either side",()=>{
    expect(randomSeats(["human"],"ai",()=>0)).toEqual({red:"human",black:"ai"});
    expect(randomSeats(["human"],"ai",()=>.9)).toEqual({red:"ai",black:"human"});
  });
});
