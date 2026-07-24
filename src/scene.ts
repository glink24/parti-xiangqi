import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createShotSchedule, phaseAt, phaseProgress, planFraming, type ShotSchedule, type ShotTemplate } from "./camera-director";
import { legalMovesForPiece, validateMove } from "./rules";
import type { AppliedMove, AudioCuePhase, GameState, MoveValidationReason, Piece, PieceKind, Position, Side } from "./types";
import { samePosition } from "./types";

const RED = new THREE.Color(0xa83b2c);
const BLACK = new THREE.Color(0x23383c);
const labels: Record<Side, Record<PieceKind, string>> = {
  red: { general: "帅", advisor: "仕", elephant: "相", horse: "马", rook: "车", cannon: "炮", soldier: "兵" },
  black: { general: "将", advisor: "士", elephant: "象", horse: "马", rook: "车", cannon: "炮", soldier: "卒" },
};

interface PieceView { group: THREE.Group; piece: Piece }
interface CameraPose { position: THREE.Vector3; target: THREE.Vector3; quaternion: THREE.Quaternion }
interface Cinematic {
  move: AppliedMove;
  from: THREE.Vector3;
  to: THREE.Vector3;
  started: number;
  schedule: ShotSchedule;
  captured?: THREE.Group;
  cameraFrom: CameraPose;
  establishPose: CameraPose;
  actionPose: CameraPose;
  restorePose: CameraPose;
  particles: THREE.Group;
  impact: THREE.Mesh;
  cues: Set<AudioCuePhase>;
  viewport: string;
  reframe?: { from: CameraPose; started: number };
}
interface RecenterJob { started: number; duration: number; from: CameraPose; to: CameraPose }

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const easeInOut = (t: number) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutBack = (t: number) => {
  const c = 1.7;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

export class Battlefield {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, .1, 100);
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pieces = new Map<string, PieceView>();
  private hitPlanes: THREE.Mesh[] = [];
  private markers = new THREE.Group();
  private selectedRing: THREE.Mesh;
  private state: GameState | null = null;
  private selected: Position | null = null;
  private legalTargets: Position[] = [];
  private playerSide: Side | null = null;
  private onMove: (from: Position, to: Position) => void;
  private onInvalid: (reason: MoveValidationReason) => void;
  private onAudioCue: (move: AppliedMove, phase: AudioCuePhase) => void;
  private clock = new THREE.Clock();
  private cinematic: Cinematic | null = null;
  private animationQueue: AppliedMove[] = [];
  private recenterJob: RecenterJob | null = null;
  private pendingRecenter = false;
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private qualityHigh = true;
  private flags: THREE.Mesh[] = [];
  private waters: THREE.Mesh[] = [];
  private waterBase: Float32Array[] = [];
  private sun = new THREE.DirectionalLight(0xffd39a, 3.2);
  private hemi = new THREE.HemisphereLight(0xd9c79d, 0x17252a, 2.1);
  private pointerStart: { x: number; y: number } | null = null;
  private pointerMoved = false;
  private invalidShake: { view: THREE.Group; origin: THREE.Vector3; started: number } | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    onMove: (from: Position, to: Position) => void,
    onInvalid: (reason: MoveValidationReason) => void,
    onAudioCue: (move: AppliedMove, phase: AudioCuePhase) => void,
  ) {
    this.onMove = onMove;
    this.onInvalid = onInvalid;
    this.onAudioCue = onAudioCue;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = .075;
    this.controls.enablePan = false;
    this.controls.minDistance = 8.8;
    this.controls.maxDistance = 20;
    this.controls.minPolarAngle = .48;
    this.controls.maxPolarAngle = 1.18;
    this.controls.maxAzimuthAngle = Math.PI * .72;
    this.controls.minAzimuthAngle = -Math.PI * .72;
    this.scene.background = new THREE.Color(0x171610);
    this.scene.fog = new THREE.FogExp2(0x1b1b15, .032);
    this.scene.add(this.markers);
    this.buildWorld();
    this.selectedRing = new THREE.Mesh(
      new THREE.RingGeometry(.37, .49, 20),
      new THREE.MeshBasicMaterial({ color: 0xf0c66f, side: THREE.DoubleSide, transparent: true, opacity: .9 }),
    );
    this.selectedRing.rotation.x = -Math.PI / 2;
    this.selectedRing.visible = false;
    this.scene.add(this.selectedRing);
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointermove", this.pointerMove);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("pointercancel", () => { this.pointerStart = null; });
    addEventListener("resize", this.resize);
    this.applyPose(this.standardPose("red"));
    this.resize();
    this.renderer.setAnimationLoop(this.render);
  }

  private gridToWorld(p: Position) { return new THREE.Vector3(p.x - 4, .47, p.y - 4.5); }
  private material(color: THREE.ColorRepresentation, roughness = .82, metalness = .04) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
  }

  private addRock(x: number, y: number, z: number, color: number, scale = 1) {
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(.28 * scale, 0), this.material(color));
    rock.position.set(x, y, z);
    rock.scale.set(1 + Math.random() * .5, .45 + Math.random() * .55, .8 + Math.random() * .4);
    rock.rotation.set(Math.random(), Math.random(), Math.random());
    rock.receiveShadow = true;
    rock.castShadow = true;
    this.scene.add(rock);
  }

  private buildWorld() {
    this.sun.position.set(-7, 12, 5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1536, 1536);
    Object.assign(this.sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 });
    this.scene.add(this.hemi, this.sun);

    const ground = new THREE.Mesh(new THREE.CylinderGeometry(8.4, 9.4, .9, 10), this.material(0x30281e));
    ground.position.y = -.55;
    ground.scale.z = .9;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const tileMaterials = [this.material(0x8d704a), this.material(0x967852), this.material(0x806441)];
    for (let row = 0; row < 5; row++) for (let col = 0; col < 3; col++) {
      const tile = new THREE.Mesh(new THREE.BoxGeometry(3.12, .32, 2.02), tileMaterials[(row + col) % 3]!);
      tile.position.set((col - 1) * 3.12, .02, (row - 2) * 2.02);
      tile.rotation.y = (Math.random() - .5) * .012;
      tile.receiveShadow = true;
      tile.castShadow = true;
      this.scene.add(tile);
    }

    const lineMat = new THREE.MeshBasicMaterial({ color: 0x352819 });
    const line = (w: number, d: number, x: number, z: number, angle = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, .026, d), lineMat);
      mesh.position.set(x, .205, z);
      mesh.rotation.y = angle;
      this.scene.add(mesh);
    };
    for (let x = -4; x <= 4; x++) { line(.025, 4, x, -2.5); line(.025, 4, x, 2.5); }
    for (let z = -4.5; z <= 4.5; z++) line(8.025, .025, 0, z);
    for (const [x1, z1, x2, z2] of [[-1,-4.5,1,-2.5],[1,-4.5,-1,-2.5],[-1,4.5,1,2.5],[1,4.5,-1,2.5]] as const) {
      line(.025, Math.hypot(x2 - x1, z2 - z1), (x1 + x2) / 2, (z1 + z2) / 2, Math.atan2(x2 - x1, z2 - z1));
    }

    for (let layer = 0; layer < 2; layer++) {
      const geometry = new THREE.PlaneGeometry(9, 1.05, 24, 3);
      const water = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color: layer ? 0x4f8990 : 0x255761, transparent: true, opacity: layer ? .32 : .78,
        roughness: .22, metalness: .08, flatShading: true, side: THREE.DoubleSide,
      }));
      water.rotation.x = -Math.PI / 2;
      water.position.y = .225 + layer * .025;
      water.position.x = layer ? -.08 : 0;
      this.waters.push(water);
      this.waterBase.push(Float32Array.from((geometry.attributes.position as THREE.BufferAttribute).array as ArrayLike<number>));
      this.scene.add(water);
    }
    for (const z of [-.67, .67]) for (let x = -4.45; x <= 4.45; x += .52) {
      this.addRock(x + (Math.random() - .5) * .16, .28, z + (Math.random() - .5) * .15, z > 0 ? 0x74593c : 0x455054, .75 + Math.random() * .45);
    }
    this.createRiverMarker(-2.65, -.74, "楚 河", 0x36555a);
    this.createRiverMarker(2.65, .74, "汉 界", 0x8c5938);

    for (const side of ["red", "black"] as const) {
      const z = side === "red" ? 6.05 : -6.05;
      for (const x of [-5.4, -3.9, 3.9, 5.4]) this.createFlag(x, z, side);
      const campColor = side === "red" ? 0x71372b : 0x263c40;
      for (const x of [-5.25, 5.25]) {
        const tower = new THREE.Mesh(
          side === "red" ? new THREE.CylinderGeometry(.48, .67, 1.8, 6) : new THREE.DodecahedronGeometry(.72, 0),
          this.material(campColor, .75, .12),
        );
        tower.position.set(x, side === "red" ? .52 : .35, z * .83);
        tower.scale.y = side === "red" ? 1 : 1.35;
        tower.castShadow = true;
        this.scene.add(tower);
      }
    }
    for (let i = 0; i < 26; i++) {
      const side = i % 2 ? 1 : -1;
      this.addRock((Math.random() - .5) * 13, -.03, side * (5.25 + Math.random() * 1.6), side > 0 ? 0x60462f : 0x303d40, .7 + Math.random() * 1.2);
    }

    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
      const hit = new THREE.Mesh(new THREE.PlaneGeometry(.92, .92), hitMat);
      hit.rotation.x = -Math.PI / 2;
      hit.position.copy(this.gridToWorld({ x, y }));
      hit.position.y = .51;
      hit.userData.position = { x, y };
      this.hitPlanes.push(hit);
      this.scene.add(hit);
    }
  }

  private createRiverMarker(x: number, z: number, text: string, color: number) {
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#d6bd87"; ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
    ctx.font = '800 70px "Noto Serif SC",serif'; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 66);
    const marker = new THREE.Mesh(new THREE.BoxGeometry(2.35, .12, .63), [
      this.material(0x6e5739), this.material(0x6e5739), this.material(0x6e5739),
      this.material(0x6e5739), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas) }), this.material(0x6e5739),
    ]);
    marker.position.set(x, .36, z);
    marker.rotation.y = z > 0 ? -.05 : .05;
    this.scene.add(marker);
  }

  private createFlag(x: number, z: number, side: Side) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(.035, .05, 2.2, 6), this.material(0x443323));
    pole.position.set(x, .65, z);
    this.scene.add(pole);
    const geometry = new THREE.PlaneGeometry(.9, .58, 4, 2);
    const flag = new THREE.Mesh(geometry, this.material(side === "red" ? RED : BLACK));
    flag.position.set(x + .46, 1.43, z);
    flag.userData.phase = Math.random() * 6;
    this.flags.push(flag);
    this.scene.add(flag);
  }

  private labelTexture(piece: Piece) {
    const canvas = document.createElement("canvas");
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#e6cf9e"; ctx.beginPath(); ctx.arc(128, 128, 112, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = piece.side === "red" ? "#983026" : "#23373a"; ctx.lineWidth = 13; ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle; ctx.font = '800 116px "Noto Serif SC",serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(labels[piece.side][piece.kind], 128, 128);
    const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; return texture;
  }

  private createPiece(piece: Piece) {
    const group = new THREE.Group();
    const sideColor = piece.side === "red" ? RED : BLACK;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(.42, .48, .22, 8), this.material(sideColor, .7, .12));
    base.castShadow = true; group.add(base);
    const waist = new THREE.Mesh(new THREE.CylinderGeometry(.29, .36, .2, 8), this.material(0xb18e5b));
    waist.position.y = .2; waist.castShadow = true; group.add(waist);
    let icon: THREE.Mesh;
    switch (piece.kind) {
      case "general": icon = new THREE.Mesh(new THREE.ConeGeometry(.28, .75, 6), this.material(sideColor, .6, .2)); break;
      case "advisor": icon = new THREE.Mesh(new THREE.OctahedronGeometry(.32, 0), this.material(sideColor)); break;
      case "elephant": icon = new THREE.Mesh(new THREE.DodecahedronGeometry(.32, 0), this.material(sideColor)); icon.scale.set(1, .75, 1.18); break;
      case "horse": icon = new THREE.Mesh(new THREE.ConeGeometry(.24, .65, 5), this.material(sideColor)); icon.rotation.z = .3; break;
      case "rook": icon = new THREE.Mesh(new THREE.BoxGeometry(.52, .45, .52, 2, 1, 2), this.material(sideColor, .65, .18)); break;
      case "cannon": icon = new THREE.Mesh(new THREE.CylinderGeometry(.14, .19, .74, 8), this.material(sideColor, .55, .25)); icon.rotation.z = Math.PI / 2; break;
      case "soldier": icon = new THREE.Mesh(new THREE.ConeGeometry(.29, .53, 6), this.material(sideColor)); break;
    }
    icon.position.y = .52; icon.castShadow = true; group.add(icon);
    const label = new THREE.Mesh(new THREE.CircleGeometry(.27, 24), new THREE.MeshBasicMaterial({ map: this.labelTexture(piece), side: THREE.DoubleSide }));
    label.rotation.x = -Math.PI / 2; label.position.y = .79; group.add(label);
    group.position.copy(this.gridToWorld(piece.position)); group.userData.pieceId = piece.id; this.scene.add(group);
    return group;
  }

  private pose(position: THREE.Vector3, target: THREE.Vector3): CameraPose {
    // Cameras look down their local -Z axis while a generic Object3D.lookAt()
    // points +Z at the target. A real camera must produce this quaternion.
    const helper = new THREE.PerspectiveCamera();
    helper.position.copy(position);
    helper.up.copy(this.camera.up);
    helper.lookAt(target);
    return { position: position.clone(), target: target.clone(), quaternion: helper.quaternion.clone() };
  }
  private standardPose(side: Side | null): CameraPose {
    const target = new THREE.Vector3(0, .15, 0);
    if (!side) return this.pose(new THREE.Vector3(10.8, 12.8, 15.6), target);
    return this.pose(new THREE.Vector3(0, 11.4, side === "red" ? 13.3 : -13.3), target);
  }
  private configureAzimuth(side: Side) {
    const center = side === "red" ? 0 : Math.PI;
    this.controls.minAzimuthAngle = center - Math.PI * .72;
    this.controls.maxAzimuthAngle = center + Math.PI * .72;
  }
  private currentPose(): CameraPose {
    return {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      quaternion: this.camera.quaternion.clone(),
    };
  }
  private applyPose(pose: CameraPose) {
    this.camera.position.copy(pose.position);
    this.camera.quaternion.copy(pose.quaternion);
    this.controls.target.copy(pose.target);
  }
  private interpolatePose(from: CameraPose, to: CameraPose, progress: number) {
    const p = easeInOut(clamp01(progress));
    this.camera.position.lerpVectors(from.position, to.position, p);
    this.controls.target.lerpVectors(from.target, to.target, p);
    this.camera.quaternion.slerpQuaternions(from.quaternion, to.quaternion, p);
  }

  recenter(animated = true) {
    if (this.cinematic) { this.pendingRecenter = true; return; }
    const to = this.standardPose(this.playerSide);
    if (!animated || this.reducedMotion) { this.applyPose(to); this.controls.update(); return; }
    this.recenterJob = { started: performance.now(), duration: 800, from: this.currentPose(), to };
  }

  resetForNewGame(playerSide: Side | null) {
    if (this.cinematic) {
      this.scene.remove(this.cinematic.particles, this.cinematic.impact);
    }
    this.cinematic = null;
    this.animationQueue.length = 0;
    this.recenterJob = null;
    this.pendingRecenter = false;
    this.renderer.toneMappingExposure = 1.05;
    this.controls.enabled = true;
    if (this.invalidShake) {
      this.invalidShake.view.position.copy(this.invalidShake.origin);
      this.invalidShake = null;
    }
    for (const view of this.pieces.values()) {
      view.group.rotation.set(0, 0, 0);
      view.group.scale.setScalar(1);
    }
    this.clearSelection();
    this.applyPose(this.standardPose(playerSide));
    this.controls.update();
  }

  setState(state: GameState, playerSide: Side | null) {
    this.state = state;
    const sideChanged = playerSide !== this.playerSide;
    this.playerSide = playerSide;
    if (sideChanged && playerSide) { this.configureAzimuth(playerSide); this.recenter(false); }
    const ids = new Set(state.board.map(piece => piece.id));
    const protectedCaptured = new Set([
      this.cinematic?.move.capturedId,
      ...this.animationQueue.map(move => move.capturedId),
    ].filter((id): id is string => Boolean(id)));
    const protectedMovers = new Set([
      this.cinematic?.move.pieceId,
      ...this.animationQueue.map(move => move.pieceId),
    ].filter((id): id is string => Boolean(id)));
    for (const [id, view] of this.pieces) {
      if (!ids.has(id) && !protectedCaptured.has(id)) { this.scene.remove(view.group); this.pieces.delete(id); }
    }
    for (const piece of state.board) {
      let view = this.pieces.get(piece.id);
      if (!view) { view = { group: this.createPiece(piece), piece }; this.pieces.set(piece.id, view); }
      view.piece = piece;
      if (!protectedMovers.has(piece.id)) view.group.position.copy(this.gridToWorld(piece.position));
    }
    if (this.selected && !state.board.some(piece => samePosition(piece.position, this.selected!))) this.clearSelection();
  }

  private createEffects(move: AppliedMove) {
    const particles = new THREE.Group();
    const count = this.qualityHigh ? 28 : 12;
    const color = move.side === "red" ? 0xd76539 : 0x5d9295;
    for (let i = 0; i < count; i++) {
      const shard = new THREE.Mesh(
        new THREE.TetrahedronGeometry(.035 + Math.random() * .07, 0),
        new THREE.MeshBasicMaterial({ color: i % 3 ? color : 0xe5c47b, transparent: true }),
      );
      shard.userData.velocity = new THREE.Vector3((Math.random() - .5) * 2.7, .5 + Math.random() * 2.3, (Math.random() - .5) * 2.7);
      particles.add(shard);
    }
    particles.position.copy(this.gridToWorld(move.to));
    particles.visible = false;
    this.scene.add(particles);
    const impact = new THREE.Mesh(
      new THREE.RingGeometry(.16, .22, 18),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
    );
    impact.rotation.x = -Math.PI / 2; impact.position.copy(this.gridToWorld(move.to)); impact.position.y = .53;
    this.scene.add(impact);
    return { particles, impact };
  }

  private viewportKey() {
    return `${this.renderer.domElement.clientWidth}x${this.renderer.domElement.clientHeight}:${this.camera.fov}`;
  }

  private shotPoses(move: AppliedMove, template: ShotTemplate) {
    const from = this.gridToWorld(move.from);
    const to = this.gridToWorld(move.to);
    const direction = to.clone().sub(from).setY(0);
    if (direction.lengthSq() < .001) direction.set(0, 0, move.side === "red" ? -1 : 1);
    direction.normalize();
    const lateral = new THREE.Vector3(-direction.z, 0, direction.x);
    const framing = planFraming({
      from: { x: from.x, z: from.z },
      to: { x: to.x, z: to.z },
      viewportWidth: Math.max(1, this.renderer.domElement.clientWidth),
      viewportHeight: Math.max(1, this.renderer.domElement.clientHeight),
      fovDegrees: this.camera.fov,
      template,
    });
    const target = new THREE.Vector3(framing.target.x, framing.target.y, framing.target.z);
    const horizontal = Math.sqrt(Math.max(8, framing.distance * framing.distance - framing.height * framing.height));
    let lateralSign = move.side === "red" ? 1 : -1;
    if (template === "river") lateralSign = direction.x >= 0 ? 1 : -1;
    const position = target.clone()
      .addScaledVector(direction, -horizontal * .76)
      .addScaledVector(lateral, framing.lateral * lateralSign)
      .setY(framing.height);
    if (template === "rook") position.y = Math.max(2.8, framing.height * .72);
    if (template === "horse") position.y = Math.max(5.2, framing.height * 1.08);
    if (template === "finale") position.y = Math.max(6.5, framing.height);
    const establish = this.pose(position, target);
    const actionTarget = target.clone().addScaledVector(direction, template === "rook" ? .48 : .28);
    const actionPosition = position.clone().addScaledVector(direction, template === "cannon" ? .22 : .42);
    if (template === "check" || template === "defense") {
      actionTarget.lerp(to, .32);
      actionPosition.addScaledVector(lateral, -.28 * lateralSign);
    }
    return { establish, action: this.pose(actionPosition, actionTarget) };
  }

  animateMove(move: AppliedMove) {
    if (this.cinematic) {
      this.animationQueue.push(move);
      return;
    }
    this.startMove(move);
  }

  private startMove(move: AppliedMove) {
    const view = this.pieces.get(move.pieceId); if (!view) return;
    view.group.position.copy(this.gridToWorld(move.from));
    view.group.rotation.set(0, 0, 0);
    view.group.scale.setScalar(1);
    const schedule = createShotSchedule(move.events ?? [], move.pieceKind, this.reducedMotion);
    const cameraFrom = this.currentPose();
    const shotPoses = this.shotPoses(move, schedule.template);
    const effects = this.createEffects(move);
    this.cinematic = {
      move, from: this.gridToWorld(move.from), to: this.gridToWorld(move.to),
      started: performance.now(), schedule,
      captured: move.capturedId ? this.pieces.get(move.capturedId)?.group : undefined,
      cameraFrom,
      establishPose: shotPoses.establish,
      actionPose: shotPoses.action,
      restorePose: this.standardPose(this.playerSide),
      cues: new Set<AudioCuePhase>(),
      viewport: this.viewportKey(),
      ...effects,
    };
    this.fireCue(this.cinematic, "charge");
    this.recenterJob = null;
    if (schedule.controlsCamera) this.controls.enabled = false;
  }

  private finishCinematic(restoreCamera = true, clearQueue = false) {
    const shot = this.cinematic; if (!shot) return;
    const cinematicEndPose = this.currentPose();
    const view = this.pieces.get(shot.move.pieceId);
    if (view) {
      view.group.position.copy(shot.to); view.group.rotation.set(0, 0, 0); view.group.scale.setScalar(1);
    }
    if (shot.captured) { this.scene.remove(shot.captured); if (shot.move.capturedId) this.pieces.delete(shot.move.capturedId); }
    this.scene.remove(shot.particles, shot.impact);
    this.cinematic = null;
    if (clearQueue) this.animationQueue.length = 0;
    const next = this.animationQueue.shift();
    if (next) {
      this.startMove(next);
      return;
    }
    this.controls.enabled = true;
    this.controls.target.copy(this.controls.target);
    this.controls.update();
    if (restoreCamera && !shot.schedule.controlsCamera && this.pendingRecenter) {
      const target = this.standardPose(this.playerSide);
      this.recenterJob = {
        started: performance.now(),
        duration: this.reducedMotion ? 450 : 800,
        from: cinematicEndPose,
        to: target,
      };
    }
    this.pendingRecenter = false;
  }

  skipAnimation() {
    if (!this.cinematic) return;
    const target = this.standardPose(this.playerSide);
    this.finishCinematic(false, true);
    this.recenterJob = {
      started: performance.now(),
      duration: this.reducedMotion ? 300 : 450,
      from: this.currentPose(),
      to: target,
    };
  }
  setReducedMotion(value: boolean) { this.reducedMotion = value; if (value && this.cinematic?.schedule.controlsCamera) this.skipAnimation(); }
  setQuality(high: boolean) { this.qualityHigh = high; this.renderer.shadowMap.enabled = high; this.resize(); }
  isAnimating() { return Boolean(this.cinematic || this.animationQueue.length); }
  isCameraAnimating() { return Boolean(this.cinematic?.schedule.controlsCamera); }

  private clearSelection() { this.selected = null; this.legalTargets = []; this.selectedRing.visible = false; this.markers.clear(); }
  private reject(reason: MoveValidationReason, pieceId: string) {
    const view = this.pieces.get(pieceId)?.group;
    if (view) this.invalidShake = { view, origin: view.position.clone(), started: performance.now() };
    this.onInvalid(reason);
  }
  private showTargets(targets: Position[]) {
    this.markers.clear();
    for (const target of targets) {
      const marker = new THREE.Mesh(new THREE.CylinderGeometry(.12, .16, .04, 10), new THREE.MeshBasicMaterial({ color: 0xf0c978, transparent: true, opacity: .78 }));
      marker.position.copy(this.gridToWorld(target)); marker.position.y = .51; this.markers.add(marker);
    }
  }

  private pointerDown = (event: PointerEvent) => {
    this.pointerStart = { x: event.clientX, y: event.clientY }; this.pointerMoved = false;
  };
  private pointerMove = (event: PointerEvent) => {
    if (!this.pointerStart) return;
    if (Math.hypot(event.clientX - this.pointerStart.x, event.clientY - this.pointerStart.y) > 7) this.pointerMoved = true;
  };
  private pointerUp = (event: PointerEvent) => {
    const shouldPick = this.pointerStart && !this.pointerMoved && event.pointerType !== "touch" || this.pointerStart && !this.pointerMoved && event.isPrimary;
    this.pointerStart = null;
    if (!shouldPick || this.cinematic || !this.state || this.state.phase !== "playing" || !this.playerSide || this.state.turn !== this.playerSide) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.hitPlanes, false)[0]; if (!hit) return;
    const pos = hit.object.userData.position as Position;
    const piece = this.state.board.find(item => samePosition(item.position, pos));
    if (this.selected) {
      if (this.legalTargets.some(target => samePosition(target, pos))) { this.onMove(this.selected, pos); this.clearSelection(); return; }
      const selectedPiece = this.state.board.find(item => samePosition(item.position, this.selected!));
      if (piece?.side === this.playerSide && !samePosition(piece.position, this.selected)) {
        this.selectPiece(piece);
        return;
      }
      if (piece && samePosition(piece.position, this.selected)) { this.clearSelection(); return; }
      if (selectedPiece) {
        const validation = validateMove(this.state.board, this.playerSide, { from: this.selected, to: pos });
        this.reject(validation.reason ?? "invalid-pattern", selectedPiece.id);
      }
      return;
    }
    if (piece?.side === this.playerSide) this.selectPiece(piece);
  };

  private selectPiece(piece: Piece) {
    this.selected = { ...piece.position };
    this.legalTargets = legalMovesForPiece(this.state!.board, piece).map(move => move.to);
    this.selectedRing.position.copy(this.gridToWorld(piece.position)); this.selectedRing.position.y = .51; this.selectedRing.visible = true;
    this.showTargets(this.legalTargets);
    if (!this.legalTargets.length) this.reject("no-legal-moves", piece.id);
  }

  private resize = () => {
    const w = innerWidth, h = innerHeight;
    this.camera.aspect = w / h; this.camera.fov = w < 720 ? 52 : 38; this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.qualityHigh ? 1.75 : 1));
    this.renderer.setSize(w, h, false);
  };

  private animateEnvironment(elapsed: number) {
    const day = (elapsed % 480) / 480;
    const angle = day * Math.PI * 2 - Math.PI * .25;
    const height = 7 + Math.sin(angle) * 5;
    this.sun.position.set(Math.cos(angle) * 11, height, Math.sin(angle) * 9);
    const warmth = clamp01((height - 3) / 7);
    this.sun.color.setHSL(.075 + warmth * .045, .65, .56 + warmth * .14);
    this.sun.intensity = 2.2 + warmth * 1.7;
    this.hemi.intensity = 1.45 + warmth * .9;
    const sky = new THREE.Color().setHSL(.085 + warmth * .06, .2 + warmth * .14, .08 + warmth * .09);
    this.scene.background = sky;
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(sky);

    this.waters.forEach((water, layer) => {
      const position = water.geometry.attributes.position as THREE.BufferAttribute;
      const base = this.waterBase[layer]!;
      for (let i = 0; i < position.count; i++) {
        const x = base[i * 3]!, y = base[i * 3 + 1]!;
        position.setZ(i, Math.sin(x * 1.45 + elapsed * (1.1 + layer * .22)) * .045 + Math.cos(y * 4.2 - elapsed * .75) * .025);
      }
      position.needsUpdate = true;
      water.position.x = Math.sin(elapsed * .18 + layer) * .045;
    });
    for (const flag of this.flags) {
      const position = flag.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        position.setZ(i, Math.sin(elapsed * 2.1 + x * 5 + flag.userData.phase) * .07 * ((x + .45) / .9));
      }
      position.needsUpdate = true;
    }
  }

  private animateShot(now: number) {
    const shot = this.cinematic; if (!shot) return;
    const view = this.pieces.get(shot.move.pieceId);
    const t = clamp01((now - shot.started) / shot.schedule.total);
    const phase = phaseAt(shot.schedule, t);
    const phaseT = phaseProgress(shot.schedule, phase, t);
    const direction = shot.to.clone().sub(shot.from).normalize();
    const events = shot.move.events ?? [];
    const actionStart = shot.schedule.boundaries.action[0];
    const impactStart = shot.schedule.boundaries.impact[0];
    const settleStart = shot.schedule.boundaries.settle[0];
    if (t >= actionStart) this.fireCue(shot, "launch");
    if (t >= impactStart) this.fireCue(shot, "impact");
    if (t >= settleStart) this.fireCue(shot, "recover");

    if (view) {
      if (phase === "prepare" || phase === "hold") {
        view.group.position.copy(shot.from);
        view.group.rotation.set(0, 0, 0);
        view.group.scale.setScalar(1);
      } else if (phase === "action") {
        const chargeShare = shot.schedule.controlsCamera ? .18 : .24;
        if (phaseT < chargeShare) {
          const p = easeInOut(phaseT / chargeShare);
          view.group.position.copy(shot.from).addScaledVector(direction, -.18 * p);
          view.group.position.y = .47 - .1 * Math.sin(p * Math.PI);
          view.group.rotation.x = -.15 * p;
          view.group.scale.set(1 + p * .05, 1 - p * .08, 1 + p * .05);
        } else {
          const p = easeInOut((phaseT - chargeShare) / (1 - chargeShare));
          view.group.position.lerpVectors(shot.from, shot.to, p);
          const arc = shot.move.pieceKind === "horse" ? 1.3
            : shot.move.pieceKind === "cannon" ? .78
              : shot.move.pieceKind === "elephant" ? .48 : .25;
          view.group.position.y = .47 + Math.sin(Math.PI * p) * arc;
          view.group.rotation.set(0, 0, 0);
          view.group.scale.setScalar(1);
          if (shot.move.pieceKind === "horse") view.group.rotation.z = Math.sin(p * Math.PI) * .32;
          if (shot.move.pieceKind === "advisor") view.group.rotation.y = p * Math.PI * 1.5;
        }
      } else {
        const p = phase === "impact" ? phaseT * .45 : phase === "settle" ? .45 + phaseT * .55 : 1;
        view.group.position.copy(shot.to);
        view.group.position.y = .47 + Math.sin(p * Math.PI * 3) * .11 * (1 - p);
        const rebound = easeOutBack(clamp01(p));
        view.group.scale.set(1 + .11 * (1 - rebound), 1 - .12 * (1 - rebound), 1 + .11 * (1 - rebound));
        view.group.rotation.x = .13 * Math.sin(p * Math.PI * 2) * (1 - p);
      }
    }

    if (t >= impactStart) {
      const impactWindow = Math.max(.001, shot.schedule.boundaries.settle[1] - impactStart);
      const p = clamp01((t - impactStart) / impactWindow);
      shot.particles.visible = events.includes("capture") || events.includes("cross_river") || events.includes("check");
      for (const particle of shot.particles.children) {
        const velocity = particle.userData.velocity as THREE.Vector3;
        particle.position.copy(velocity).multiplyScalar(p * .48);
        particle.position.y -= p * p * 1.1;
        ((particle as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 1 - p;
      }
      (shot.impact.material as THREE.MeshBasicMaterial).opacity = Math.sin(p * Math.PI) * .8;
      shot.impact.scale.setScalar(1 + p * (events.includes("cannon_bombard") ? 7 : 4));
      if (shot.captured) {
        shot.captured.position.copy(shot.to).addScaledVector(direction, .025 * (1 - p));
        shot.captured.rotation.z = p * .9;
        shot.captured.scale.setScalar(Math.max(0, 1 - p * 1.3));
      }
    }

    if (shot.schedule.controlsCamera) {
      if (shot.viewport !== this.viewportKey()) {
        const poses = this.shotPoses(shot.move, shot.schedule.template);
        shot.establishPose = poses.establish;
        shot.actionPose = poses.action;
        shot.restorePose = this.standardPose(this.playerSide);
        shot.viewport = this.viewportKey();
        shot.reframe = { from: this.currentPose(), started: now };
      }
      let desired: CameraPose;
      if (phase === "prepare") {
        const position = shot.cameraFrom.position.clone().lerp(shot.establishPose.position, easeInOut(phaseT));
        const target = shot.cameraFrom.target.clone().lerp(shot.establishPose.target, easeInOut(phaseT));
        const quaternion = shot.cameraFrom.quaternion.clone().slerp(shot.establishPose.quaternion, easeInOut(phaseT));
        desired = { position, target, quaternion };
      } else if (phase === "hold") {
        desired = shot.establishPose;
      } else if (phase === "action") {
        const cameraFollow = easeInOut(clamp01((phaseT - .12) / .88));
        desired = {
          position: shot.establishPose.position.clone().lerp(shot.actionPose.position, cameraFollow),
          target: shot.establishPose.target.clone().lerp(shot.actionPose.target, cameraFollow),
          quaternion: shot.establishPose.quaternion.clone().slerp(shot.actionPose.quaternion, cameraFollow),
        };
      } else if (phase === "restore") {
        desired = {
          position: shot.actionPose.position.clone().lerp(shot.restorePose.position, easeInOut(phaseT)),
          target: shot.actionPose.target.clone().lerp(shot.restorePose.target, easeInOut(phaseT)),
          quaternion: shot.actionPose.quaternion.clone().slerp(shot.restorePose.quaternion, easeInOut(phaseT)),
        };
      } else {
        desired = shot.actionPose;
      }
      if (shot.reframe) {
        const blend = clamp01((now - shot.reframe.started) / 420);
        this.interpolatePose(shot.reframe.from, desired, blend);
        if (blend >= 1) shot.reframe = undefined;
      } else {
        this.applyPose(desired);
      }
      const impactPhase = phase === "impact";
      const shake = impactPhase && !this.reducedMotion
        ? Math.sin(phaseT * Math.PI) * (shot.schedule.template === "finale" ? .055 : .035)
        : 0;
      this.camera.position.x += Math.sin(now * .045) * shake;
      this.camera.position.y += Math.cos(now * .052) * shake;
      this.renderer.toneMappingExposure = 1.05 - (phase === "prepare" || phase === "hold" ? .08 : 0)
        + (impactPhase ? .13 * (1 - phaseT) : 0);
    }
    if (t >= 1) {
      this.renderer.toneMappingExposure = 1.05;
      this.finishCinematic(false);
    }
  }

  private fireCue(shot: Cinematic, phase: AudioCuePhase) {
    if (shot.cues.has(phase)) return;
    shot.cues.add(phase);
    this.onAudioCue(shot.move, phase);
  }

  private render = () => {
    const elapsed = this.clock.getElapsedTime();
    const now = performance.now();
    this.animateEnvironment(elapsed);
    if (this.recenterJob && !this.cinematic) {
      const t = clamp01((now - this.recenterJob.started) / this.recenterJob.duration);
      const p = easeInOut(t);
      this.camera.position.lerpVectors(this.recenterJob.from.position, this.recenterJob.to.position, p);
      this.controls.target.lerpVectors(this.recenterJob.from.target, this.recenterJob.to.target, p);
      if (t >= 1) this.recenterJob = null;
    }
    if (this.cinematic) this.animateShot(now);
    else this.controls.update();
    if (this.invalidShake) {
      const t = clamp01((now - this.invalidShake.started) / 320);
      this.invalidShake.view.position.copy(this.invalidShake.origin);
      this.invalidShake.view.position.x += Math.sin(t * Math.PI * 8) * .12 * (1 - t);
      if (t >= 1) { this.invalidShake.view.position.copy(this.invalidShake.origin); this.invalidShake = null; }
    }
    this.selectedRing.rotation.z = elapsed * .7;
    this.renderer.render(this.scene, this.camera);
  };
}
