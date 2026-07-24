import { defineRoom } from "@parti/worker-sdk";
import { chooseAiMove } from "./ai";
import { randomSeats } from "./match";
import { applyLegalMove, createInitialBoard } from "./rules";
import type { GameMode, GameState, Move, Side } from "./types";
import { opposite } from "./types";

interface RoomPlayer { id: string; name: string; role: "host" | "player" | "spectator" }
interface Context {
  state: GameState;
  players: RoomPlayer[];
  host: RoomPlayer;
  random(): number;
  broadcast(event: string, payload?: unknown): void;
  setTimer(name: string, ms: number, callback: () => void): void;
  clearTimer(name: string): void;
}
interface ActionEvent<T = unknown> { player: RoomPlayer; payload: T }

const freshState = (): GameState => ({
  schema: 2, gameId: 0, hostId: null, phase: "lobby", mode: "ai", players: {}, seats: { red: null, black: null },
  board: createInitialBoard(), turn: "red", winner: null, finishReason: null,
  lastMove: null, moveNumber: 0, revision: 0,
});

function playerSide(state: GameState, id: string): Side | null {
  return state.seats.red === id ? "red" : state.seats.black === id ? "black" : null;
}

function validMove(value: unknown): value is Move {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Move;
  return [candidate.from?.x, candidate.from?.y, candidate.to?.x, candidate.to?.y]
    .every(n => Number.isInteger(n));
}

function finishIfNeeded(ctx: Context, result: NonNullable<ReturnType<typeof applyLegalMove>>) {
  ctx.state.board = result.board;
  ctx.state.lastMove = result.applied;
  ctx.state.moveNumber++;
  ctx.state.revision++;
  if (result.winner) {
    ctx.state.phase = "finished";
    ctx.state.winner = result.winner;
    ctx.state.finishReason = result.reason;
    ctx.broadcast("game:finished", { winner: result.winner, reason: result.reason, move: result.applied });
  } else {
    ctx.state.turn = opposite(ctx.state.turn);
    ctx.broadcast("game:moved", result.applied);
  }
}

function scheduleAi(ctx: Context) {
  if (ctx.state.phase !== "playing" || ctx.state.seats[ctx.state.turn] !== "ai") return;
  ctx.setTimer("ai-turn", 620, () => {
    if (ctx.state.phase !== "playing" || ctx.state.seats[ctx.state.turn] !== "ai") return;
    const move = chooseAiMove(ctx.state.board, ctx.state.turn, () => ctx.random());
    if (!move) return;
    const result = applyLegalMove(ctx.state.board, ctx.state.turn, move, ctx.state.moveNumber + 1);
    if (!result) return;
    finishIfNeeded(ctx, result);
  });
}

function assignSides(ctx: Context) {
  const ids = Object.keys(ctx.state.players);
  ctx.state.seats = randomSeats(ids, ctx.state.mode, () => ctx.random());
}

function startGame(ctx: Context) {
  assignSides(ctx);
  ctx.state.gameId++;
  ctx.state.board = createInitialBoard();
  ctx.state.turn = "red";
  ctx.state.phase = "playing";
  ctx.state.winner = null;
  ctx.state.finishReason = null;
  ctx.state.lastMove = null;
  ctx.state.moveNumber = 0;
  ctx.state.revision++;
  ctx.broadcast("game:started", { seats: ctx.state.seats });
  scheduleAi(ctx);
}

export default defineRoom({
  meta: { name: "楚汉弈境", minPlayers: 1, maxPlayers: 2 },
  initialState: freshState,
  onJoin(ctx: Context, player: RoomPlayer) {
    ctx.state.hostId = ctx.host.id;
    ctx.state.players[player.id] = { id: player.id, name: player.name, ready: false };
  },
  onReady(ctx: Context, player: RoomPlayer) {
    if (ctx.state.players[player.id]) ctx.state.players[player.id]!.ready = true;
  },
  onLeave(ctx: Context, player: RoomPlayer) {
    delete ctx.state.players[player.id];
    if (ctx.state.phase === "playing") {
      const side = playerSide(ctx.state, player.id);
      if (side) {
        ctx.state.phase = "finished";
        ctx.state.winner = opposite(side);
        ctx.state.finishReason = "resign";
        ctx.clearTimer("ai-turn");
      }
    }
  },
  actions: {
    setMode(ctx: Context, { player, payload }: ActionEvent<{ mode?: GameMode }>) {
      if (ctx.state.phase !== "lobby" || player.id !== ctx.host.id) return;
      if (payload?.mode === "ai" || payload?.mode === "pvp") ctx.state.mode = payload.mode;
    },
    start(ctx: Context, { player }: ActionEvent) {
      if (ctx.state.phase !== "lobby" || player.id !== ctx.host.id) return;
      const count = Object.keys(ctx.state.players).length;
      if (ctx.state.mode === "pvp" && count !== 2) return;
      if (ctx.state.mode === "ai" && count < 1) return;
      startGame(ctx);
    },
    move(ctx: Context, { player, payload }: ActionEvent<unknown>) {
      if (ctx.state.phase !== "playing" || !validMove(payload)) return;
      const side = playerSide(ctx.state, player.id);
      if (!side || side !== ctx.state.turn) return;
      const result = applyLegalMove(ctx.state.board, side, payload, ctx.state.moveNumber + 1);
      if (!result) return;
      finishIfNeeded(ctx, result);
      scheduleAi(ctx);
    },
    resign(ctx: Context, { player }: ActionEvent) {
      if (ctx.state.phase !== "playing") return;
      const side = playerSide(ctx.state, player.id);
      if (!side) return;
      ctx.clearTimer("ai-turn");
      ctx.state.phase = "finished";
      ctx.state.winner = opposite(side);
      ctx.state.finishReason = "resign";
      ctx.state.revision++;
      ctx.broadcast("game:finished", { winner: ctx.state.winner, reason: "resign" });
    },
    rematch(ctx: Context, { player }: ActionEvent) {
      if (ctx.state.phase !== "finished" || player.id !== ctx.host.id) return;
      startGame(ctx);
    },
  },
});
