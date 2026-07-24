import { allLegalMoves, isInCheck } from "./rules";
import type { AppliedMove, FinishReason, GameMode, GameState, PieceKind, Side } from "./types";

export interface AgentAction {
  name: "setMode" | "start" | "move" | "resign" | "rematch";
  hint: string;
  payloadSchema?: Record<string, unknown>;
  examples?: unknown[];
}

export interface AgentView {
  summary: string;
  objective: string;
  glossary: Record<string, string>;
  phase: GameState["phase"];
  narrative: string;
  isYourTurn: boolean;
  yourSide: Side | null;
  waitingFor?: string;
  recentEvents?: string[];
  availableActions: AgentAction[];
}

const sideName = (side: Side) => side === "red" ? "红方" : "黑方";

const pieceNames: Record<Side, Record<PieceKind, string>> = {
  red: { general: "帅", advisor: "仕", elephant: "相", horse: "马", rook: "车", cannon: "炮", soldier: "兵" },
  black: { general: "将", advisor: "士", elephant: "象", horse: "马", rook: "车", cannon: "炮", soldier: "卒" },
};

const finishNames: Record<FinishReason, string> = {
  checkmate: "将死",
  stalemate: "困毙",
  resign: "认输",
  "general-captured": "主将被擒",
};

function playerSide(state: GameState, playerId: string | null): Side | null {
  if (!playerId) return null;
  return state.seats.red === playerId ? "red" : state.seats.black === playerId ? "black" : null;
}

function playerName(state: GameState, playerId: string | null): string {
  return playerId ? state.players[playerId]?.name ?? "该玩家" : "玩家";
}

function describeMove(move: AppliedMove): string {
  const piece = pieceNames[move.side][move.pieceKind];
  const capture = move.capturedKind ? `，吃掉${pieceNames[move.side === "red" ? "black" : "red"][move.capturedKind]}` : "";
  const check = move.checkmate ? "并形成将死" : move.check ? "并将军" : "";
  return `${sideName(move.side)}${piece}从 (${move.from.x},${move.from.y}) 走到 (${move.to.x},${move.to.y})${capture}${check}。`;
}

function canStart(state: GameState): boolean {
  const count = Object.keys(state.players).length;
  return state.mode === "pvp" ? count === 2 : count >= 1;
}

function lobbyView(state: GameState, playerId: string | null): Pick<AgentView, "narrative" | "isYourTurn" | "waitingFor" | "availableActions"> {
  const isHost = state.hostId === playerId;
  const count = Object.keys(state.players).length;
  const modeText = state.mode === "ai" ? "单人对战 AI" : "双人对战";
  const actions: AgentAction[] = [];
  if (isHost) {
    actions.push({
      name: "setMode",
      hint: "选择开局模式。",
      payloadSchema: {
        type: "object",
        properties: { mode: { enum: ["ai", "pvp"] satisfies GameMode[] } },
        required: ["mode"],
        additionalProperties: false,
      },
      examples: [{ mode: "ai" }, { mode: "pvp" }],
    });
    if (canStart(state)) actions.push({ name: "start", hint: "按当前模式开始对局。" });
  }
  const readyText = canStart(state) ? "已满足开局人数。" : "尚未满足开局人数。";
  return {
    narrative: `当前在大厅，模式为${modeText}，已有 ${count} 名玩家。${readyText}${isHost ? "你是房主。" : "你不是房主。"}`,
    isYourTurn: false,
    ...(isHost
      ? canStart(state) ? {} : { waitingFor: state.mode === "pvp" ? "等待第二名玩家加入。" : "等待玩家加入。" }
      : { waitingFor: `等待房主${playerName(state, state.hostId)}设置模式并开始对局。` }),
    availableActions: actions,
  };
}

function playingView(state: GameState, yourSide: Side | null): Pick<AgentView, "narrative" | "isYourTurn" | "waitingFor" | "availableActions"> {
  if (!yourSide) {
    return {
      narrative: `你正在观战。当前是第 ${state.moveNumber + 1} 回合，轮到${sideName(state.turn)}行棋。`,
      isYourTurn: false,
      waitingFor: `等待${sideName(state.turn)}行棋。`,
      availableActions: [],
    };
  }

  const yourTurn = state.turn === yourSide;
  const checked = isInCheck(state.board, yourSide);
  const actions: AgentAction[] = [{
    name: "resign",
    hint: "认输并立即结束本局；仅在确定放弃时使用。",
  }];
  if (yourTurn) {
    const legalMoves = allLegalMoves(state.board, yourSide);
    actions.unshift({
      name: "move",
      hint: checked ? "你正在被将军，必须从枚举中选择一步合法应将。" : "从枚举中选择一步合法走法。",
      payloadSchema: {
        type: "object",
        enum: legalMoves,
      },
      examples: legalMoves.slice(0, 6),
    });
  }

  const checkText = checked ? "你的将帅正在被将军，必须应将。" : "";
  const narrative = yourTurn
    ? `你执${sideName(yourSide)}，现在轮到你走第 ${state.moveNumber + 1} 回合。${checkText}`
    : `你执${sideName(yourSide)}，当前等待${sideName(state.turn)}走第 ${state.moveNumber + 1} 回合。${checkText}`;
  return {
    narrative,
    isYourTurn: yourTurn,
    ...(!yourTurn ? { waitingFor: state.seats[state.turn] === "ai" ? "等待 AI 行棋。" : `等待${sideName(state.turn)}行棋。` } : {}),
    availableActions: actions,
  };
}

function finishedView(state: GameState, playerId: string | null, yourSide: Side | null): Pick<AgentView, "narrative" | "isYourTurn" | "waitingFor" | "availableActions"> {
  const result = state.winner ? `${sideName(state.winner)}获胜` : "本局和棋";
  const reason = state.finishReason ? `，原因是${finishNames[state.finishReason]}` : "";
  const perspective = yourSide
    ? state.winner === yourSide ? "你赢得了本局。" : state.winner ? "你输掉了本局。" : "你与对手战和。"
    : "你正在观战。";
  const isHost = state.hostId === playerId;
  return {
    narrative: `战局结束：${result}${reason}。${perspective}`,
    isYourTurn: false,
    ...(!isHost ? { waitingFor: `等待房主${playerName(state, state.hostId)}决定是否重赛。` } : {}),
    availableActions: isHost ? [{ name: "rematch", hint: "立即重新分配红黑并开始新一局。" }] : [],
  };
}

export function describeAgentView(state: GameState, playerId: string | null): AgentView {
  const yourSide = playerSide(state, playerId);
  const phaseView = state.phase === "lobby"
    ? lobbyView(state, playerId)
    : state.phase === "playing"
      ? playingView(state, yourSide)
      : finishedView(state, playerId, yourSide);
  return {
    summary: "中国象棋：红方先行，双方轮流走一子，将死、困毙或擒获对方将帅即可获胜。",
    objective: "保护己方将帅，并通过将死、困毙、擒将或迫使对方认输获胜。",
    glossary: {
      coordinates: "棋盘坐标为 x=0..8、y=0..9；黑方底线是 y=0，红方底线是 y=9。move 的 from/to 均使用此坐标。",
      pieces: "红方棋子为帅仕相马车炮兵；黑方棋子为将士象马车炮卒。",
      turn: "turn 表示当前行棋方；red 为红方，black 为黑方。",
      seats: "seats.red 与 seats.black 表示双方席位；值 ai 表示该方由内置 AI 控制。",
    },
    phase: state.phase,
    yourSide,
    ...phaseView,
    ...(state.lastMove ? { recentEvents: [describeMove(state.lastMove)] } : {}),
  };
}
