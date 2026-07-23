import type { AppliedMove, AudioCuePhase, Phase, PieceKind } from "./types";

type Wave = OscillatorType;

export class AudioEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private effectsBus: GainNode | null = null;
  private enabled = true;
  private phase: Phase = "lobby";
  private cinematic = true;
  private beat = 0;

  async unlock() {
    if (!this.context) this.createGraph();
    if (this.enabled && this.context?.state === "suspended") await this.context.resume();
  }

  setEnabled(value: boolean) {
    this.enabled = value;
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(value ? .72 : 0, now + .28);
    if (value) void this.unlock();
  }

  setPhase(phase: Phase) { this.phase = phase; }
  setCinematic(value: boolean) { this.cinematic = value; }

  invalid() {
    if (!this.ready()) return;
    this.osc(132, .11, "triangle", .11);
    this.osc(98, .16, "sine", .08, .055);
  }

  gameStart() {
    if (!this.ready()) return;
    this.drum(.22, 68); this.drum(.2, 58, .16); this.gong(146, .8, .22);
  }

  gameFinished() {
    if (!this.ready()) return;
    this.drum(.28, 54); this.gong(82, 2.2, .3, .18);
  }

  cueMove(move: AppliedMove, phase: AudioCuePhase) {
    if (!this.ready()) return;
    if (phase === "charge") this.charge(move.pieceKind);
    if (phase === "launch") this.launch(move.pieceKind);
    if (phase === "impact") {
      this.impact(move.pieceKind);
      if (move.events.includes("capture")) this.noiseBurst(.17, 850, .15);
      if (move.events.includes("cannon_bombard")) { this.drum(.32, 48); this.noiseBurst(.42, 420, .24); }
      if (move.events.includes("checkmate") || move.events.includes("general_capture")) {
        this.drum(.3, 46); this.gong(76, 2.3, .34, .16);
      } else if (move.events.includes("counter_check")) {
        this.gong(330, .55, .14); this.gong(440, .65, .12, .13);
      } else if (move.events.includes("check")) this.gong(262, .75, .16);
    }
    if (phase === "recover" && this.cinematic) this.osc(180, .08, "sine", .025);
  }

  private ready() { return this.enabled && this.context?.state === "running"; }

  private createGraph() {
    const context = new AudioContext();
    const master = context.createGain();
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18; compressor.knee.value = 14; compressor.ratio.value = 5;
    master.gain.value = this.enabled ? .72 : 0;
    master.connect(compressor).connect(context.destination);
    this.musicBus = context.createGain(); this.musicBus.gain.value = .12; this.musicBus.connect(master);
    this.ambienceBus = context.createGain(); this.ambienceBus.gain.value = .16; this.ambienceBus.connect(master);
    this.effectsBus = context.createGain(); this.effectsBus.gain.value = .62; this.effectsBus.connect(master);
    this.context = context; this.master = master;
    this.createAmbience();
    window.setInterval(() => this.scheduleMusic(), 700);
  }

  private noiseBuffer(seconds = 2) {
    const ctx = this.context!;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < data.length; i++) {
      brown = (brown + (Math.random() * 2 - 1) * .055) / 1.015;
      data[i] = Math.max(-1, Math.min(1, brown * 2.8));
    }
    return buffer;
  }

  private createAmbience() {
    const ctx = this.context!, bus = this.ambienceBus!;
    const river = ctx.createBufferSource(); river.buffer = this.noiseBuffer(3); river.loop = true;
    const riverFilter = ctx.createBiquadFilter(); riverFilter.type = "bandpass"; riverFilter.frequency.value = 720; riverFilter.Q.value = .55;
    const riverGain = ctx.createGain(); riverGain.gain.value = .18;
    river.connect(riverFilter).connect(riverGain).connect(bus); river.start();
    const flow = ctx.createOscillator(); flow.frequency.value = .08;
    const flowDepth = ctx.createGain(); flowDepth.gain.value = .055;
    flow.connect(flowDepth).connect(riverGain.gain); flow.start();

    const wind = ctx.createBufferSource(); wind.buffer = this.noiseBuffer(4); wind.loop = true;
    const windFilter = ctx.createBiquadFilter(); windFilter.type = "lowpass"; windFilter.frequency.value = 330;
    const windGain = ctx.createGain(); windGain.gain.value = .075;
    wind.connect(windFilter).connect(windGain).connect(bus); wind.start();
    const gust = ctx.createOscillator(); gust.frequency.value = .035;
    const gustDepth = ctx.createGain(); gustDepth.gain.value = .035;
    gust.connect(gustDepth).connect(windGain.gain); gust.start();
  }

  private scheduleMusic() {
    if (!this.ready() || !this.musicBus) return;
    const density = this.phase === "playing" ? 1 : this.phase === "finished" ? .35 : .55;
    this.beat++;
    if (Math.random() > density) return;
    const pentatonic = [110, 123.47, 146.83, 164.81, 196, 220];
    const frequency = pentatonic[(this.beat * 3 + Math.floor(Math.random() * 2)) % pentatonic.length]!;
    this.pluck(frequency, .7 + Math.random() * .5);
    if (this.phase === "playing" && this.beat % 8 === 0) this.drum(.12, 54, 0, this.musicBus);
    if (this.beat % 13 === 0) this.gong(frequency * 2, 1.4, .045, 0, this.musicBus);
  }

  private charge(kind: PieceKind) {
    const frequency: Record<PieceKind, number> = { general: 92, advisor: 420, elephant: 78, horse: 180, rook: 68, cannon: 55, soldier: 145 };
    this.osc(frequency[kind], kind === "cannon" ? .3 : .14, kind === "advisor" ? "sine" : "triangle", kind === "cannon" ? .09 : .045);
  }

  private launch(kind: PieceKind) {
    switch (kind) {
      case "general": this.gong(110, .5, .11); break;
      case "advisor": this.osc(680, .16, "sine", .08); break;
      case "elephant": this.noiseBurst(.12, 250, .09); break;
      case "horse": this.drum(.08, 150); this.drum(.07, 180, .09); break;
      case "rook": this.noiseBurst(.2, 180, .1); break;
      case "cannon": this.osc(72, .3, "sawtooth", .1); break;
      case "soldier": this.drum(.07, 125); break;
    }
  }

  private impact(kind: PieceKind) {
    switch (kind) {
      case "general": this.gong(82, .9, .16); break;
      case "advisor": this.gong(520, .28, .09); break;
      case "elephant": this.drum(.2, 58); this.noiseBurst(.14, 290, .08); break;
      case "horse": this.drum(.13, 105); break;
      case "rook": this.drum(.2, 64); this.noiseBurst(.12, 520, .08); break;
      case "cannon": this.drum(.28, 46); this.noiseBurst(.32, 360, .18); break;
      case "soldier": this.drum(.1, 92); break;
    }
  }

  private osc(frequency: number, duration: number, wave: Wave, volume: number, delay = 0, destination = this.effectsBus) {
    if (!this.context || !destination) return;
    const now = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator(), gain = this.context.createGain();
    oscillator.type = wave; oscillator.frequency.setValueAtTime(frequency, now);
    gain.gain.setValueAtTime(.0001, now); gain.gain.exponentialRampToValueAtTime(volume, now + .015);
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    oscillator.connect(gain).connect(destination); oscillator.start(now); oscillator.stop(now + duration + .02);
  }

  private drum(duration: number, frequency: number, delay = 0, destination = this.effectsBus) {
    if (!this.context || !destination) return;
    const now = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator(), gain = this.context.createGain();
    oscillator.type = "sine"; oscillator.frequency.setValueAtTime(frequency * 1.8, now);
    oscillator.frequency.exponentialRampToValueAtTime(frequency, now + duration);
    gain.gain.setValueAtTime(.2, now); gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    oscillator.connect(gain).connect(destination); oscillator.start(now); oscillator.stop(now + duration);
  }

  private gong(frequency: number, duration: number, volume: number, delay = 0, destination = this.effectsBus) {
    this.osc(frequency, duration, "sine", volume, delay, destination);
    this.osc(frequency * 2.71, duration * .72, "sine", volume * .32, delay, destination);
    this.osc(frequency * 4.08, duration * .5, "sine", volume * .16, delay, destination);
  }

  private pluck(frequency: number, duration: number) {
    if (!this.context || !this.musicBus) return;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator(), filter = this.context.createBiquadFilter(), gain = this.context.createGain();
    oscillator.type = "triangle"; oscillator.frequency.value = frequency;
    filter.type = "lowpass"; filter.frequency.setValueAtTime(1800, now); filter.frequency.exponentialRampToValueAtTime(260, now + duration);
    gain.gain.setValueAtTime(.08, now); gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    oscillator.connect(filter).connect(gain).connect(this.musicBus); oscillator.start(now); oscillator.stop(now + duration);
  }

  private noiseBurst(duration: number, cutoff: number, volume: number) {
    if (!this.context || !this.effectsBus) return;
    const now = this.context.currentTime;
    const source = this.context.createBufferSource(), filter = this.context.createBiquadFilter(), gain = this.context.createGain();
    source.buffer = this.noiseBuffer(Math.max(.5, duration)); filter.type = "lowpass"; filter.frequency.value = cutoff;
    gain.gain.setValueAtTime(volume, now); gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    source.connect(filter).connect(gain).connect(this.effectsBus); source.start(now); source.stop(now + duration);
  }
}
