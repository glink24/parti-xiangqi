import "./style.css";
import { describeAgentView } from "./agent-access";
import { consumeAnimationState, type AnimationCursor } from "./animation-cursor";
import { AudioEngine } from "./audio";
import { Battlefield } from "./scene";
import type { GameMode, GameState, MoveValidationReason, Side } from "./types";

const $ = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const canvas=$<HTMLCanvasElement>("battlefield");
const lobby=$("lobby"),hud=$("hud"),result=$("result"),start=$<HTMLButtonElement>("start");
const status=$("status"),skip=$("skip"),sideBadge=$("side-badge"),identity=$("identity"),turn=$("turn");
let current:GameState|null=null;
let currentMode:GameMode="ai";
let soundEnabled=true,motionEnabled=!matchMedia("(prefers-reduced-motion: reduce)").matches,qualityHigh=true;
const animationCursor:AnimationCursor={gameId:null,moveId:0};
let feedbackTimer=0;
const audio=new AudioEngine();

const sideName=(side:Side)=>side==="red"?"红方":"黑方";
const mySide=(state:GameState):Side|null=>state.seats.red===parti.playerId?"red":state.seats.black===parti.playerId?"black":null;
const validationMessages:Record<MoveValidationReason,string>={
  "no-piece":"起点没有可移动的棋子",
  "wrong-side":"只能移动本方棋子",
  "out-of-bounds":"不能走出棋盘",
  "same-square":"棋子需要移动到另一个位置",
  "own-piece":"目标位置已有己方棋子",
  "invalid-pattern":"该棋子的走法不符合象棋规则",
  "path-blocked":"行进路线被棋子阻挡",
  "horse-leg-blocked":"马腿被挡，无法跃向该位置",
  "elephant-eye-blocked":"象眼被塞，无法走到该位置",
  "palace-restricted":"将帅与士不能离开九宫",
  "elephant-river":"象不能越过楚河汉界",
  "soldier-river":"兵卒过河前不能横走",
  "cannon-screen":"炮吃子时必须恰好隔一个炮架",
  "self-check":"此步会暴露己方将帅，不能这样走",
  "must-answer-check":"当前正在被将军，必须先完成应将",
  "no-legal-moves":"该棋子当前受制，没有合法走法",
};
function showRuleFeedback(reason:MoveValidationReason){
  const node=$("rule-feedback");
  node.textContent=validationMessages[reason];
  node.classList.remove("hidden");
  clearTimeout(feedbackTimer);
  feedbackTimer=window.setTimeout(()=>node.classList.add("hidden"),1800);
  audio.invalid();
}
const battlefield=new Battlefield(
  canvas,
  (from,to)=>parti.action("move",{from,to}),
  showRuleFeedback,
  (move,phase)=>audio.cueMove(move,phase),
);

function announce(text:string){
  const node=$("announcement");node.querySelector("span")!.textContent=text;node.classList.remove("hidden");
  setTimeout(()=>node.classList.add("hidden"),850);
}
function updateLobby(state:GameState){
  document.querySelectorAll<HTMLButtonElement>(".mode").forEach(button=>button.classList.toggle("selected",button.dataset.mode===state.mode));
  const players=Object.values(state.players);
  $("players").innerHTML=players.map(p=>`<span class="player-dot"></span><span>${p.name}</span>`).join("");
  const host=state.hostId===parti.playerId;
  start.hidden=!host; start.disabled=state.mode==="pvp"&&players.length!==2;
  $("lobby-note").textContent=state.mode==="pvp"&&players.length<2?"等待另一位棋手加入…":"每局重新随机分配红黑，红方先行";
}
function renderState(state:GameState){
  const previous=current;current=state;const side=mySide(state);
  $("agent-live").textContent=describeAgentView(state,parti.playerId).narrative;
  const animationUpdate=consumeAnimationState(animationCursor,state.gameId,state.lastMove?.id??null);
  if(animationUpdate.newGame)battlefield.resetForNewGame(side);
  audio.setPhase(state.phase);
  const shouldAnimate=Boolean(state.lastMove&&animationUpdate.newMove&&motionEnabled);
  if(shouldAnimate)battlefield.animateMove(state.lastMove!);
  battlefield.setState(state,side);
  if(previous?.phase==="playing"&&previous.turn!==state.turn&&state.phase==="playing"&&state.turn===side)battlefield.recenter();
  lobby.classList.toggle("hidden",state.phase!=="lobby");hud.classList.toggle("hidden",state.phase==="lobby");
  result.classList.toggle("hidden",state.phase!=="finished");
  if(state.phase==="lobby")updateLobby(state);
  if(state.phase!=="lobby"){
    sideBadge.textContent=side==="black"?"黑":"红";sideBadge.classList.toggle("black",side==="black");
    identity.textContent=side?`你执${sideName(side)}`:"观战";
    turn.textContent=state.phase==="finished"?"战局已定":`${sideName(state.turn)}行棋`;
    status.textContent=state.phase==="finished"?"尘埃落定":state.turn===side?"轮到你了 · 请选择棋子":state.seats[state.turn]==="ai"?"AI 正在思考…":`等待${sideName(state.turn)}`;
  }
  if(state.lastMove&&animationUpdate.newMove){
    if(shouldAnimate&&battlefield.isCameraAnimating())skip.classList.remove("hidden");
    const events=state.lastMove.events??[];
    if(events.includes("checkmate"))announce("绝杀 · 山河定");
    else if(events.includes("general_capture"))announce("擒将 · 战局终");
    else if(events.includes("cannon_bombard"))announce("炮火越阵");
    else if(events.includes("rook_charge"))announce("车破长驱");
    else if(events.includes("horse_strike"))announce("铁骑踏阵");
    else if(events.includes("counter_check"))announce("解围反将");
    else if(events.includes("cross_river"))announce("兵渡楚河");
    else if(events.includes("check"))announce("将军");
    setTimeout(()=>skip.classList.toggle("hidden",!battlefield.isCameraAnimating()),4000);
  }
  if(state.phase==="finished"){
    $("result-title").textContent=state.winner?`${sideName(state.winner)}胜`:"和棋";
    const reasons={checkmate:"将死",stalemate:"困毙",resign:"对手认输", "general-captured":"主将被擒"};
    $("result-reason").textContent=state.finishReason?reasons[state.finishReason]:"战局结束";
    ($<HTMLButtonElement>("rematch")).hidden=state.hostId!==parti.playerId;
  }
}

document.querySelectorAll<HTMLButtonElement>(".mode").forEach(button=>button.onclick=()=>{
  currentMode=button.dataset.mode as GameMode;parti.action("setMode",{mode:currentMode});
});
start.onclick=()=>parti.action("start");
$("resign").onclick=()=>parti.action("resign");
$("rematch").onclick=()=>parti.action("rematch");
skip.onclick=()=>{battlefield.skipAnimation();skip.classList.add("hidden")};
$("quality").onclick=()=>{qualityHigh=!qualityHigh;battlefield.setQuality(qualityHigh);$("quality").textContent=`画质·${qualityHigh?"高":"省"}`};
$("motion").onclick=()=>{motionEnabled=!motionEnabled;battlefield.setReducedMotion(!motionEnabled);audio.setCinematic(motionEnabled);$("motion").textContent=`镜头·${motionEnabled?"完整":"精简"}`};
$("recenter").onclick=()=>battlefield.recenter();
$("sound").onclick=()=>{soundEnabled=!soundEnabled;audio.setEnabled(soundEnabled);$("sound").textContent=`声音·${soundEnabled?"开":"关"}`};

parti.exposeToAgent(state=>describeAgentView(state,parti.playerId));
parti.onState(renderState);
parti.onEvent("game:started",()=>{announce("开 战");audio.gameStart()});
parti.onEvent("game:finished",(payload)=>{
  if(!(payload as {move?:unknown}|undefined)?.move)audio.gameFinished();
});
addEventListener("pointerdown",()=>void audio.unlock(),{once:true});
parti.ready();
