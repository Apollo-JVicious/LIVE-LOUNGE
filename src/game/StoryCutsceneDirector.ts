import * as THREE from 'three';
import type { VRM, VRMPose } from '@pixiv/three-vrm';
import type { StoryCutsceneId as BaseStoryCutsceneId } from '../types.ts';
import type { KimukiAvatar } from './KimukiAvatar.ts';
import type { PlayerController } from './PlayerController.ts';
import type { InputController } from './InputController.ts';
import type { LightingVibesController } from '../world/LightingVibes.ts';
import type { CompanionAndAudioController } from './CompanionAndAudio.ts';
import type { WorldBuilder } from '../world/WorldBuilder.ts';

export type StoryCutsceneId =
  | BaseStoryCutsceneId
  | 'unlock_katana'
  | 'unlock_dual_wield'
  | 'kaiju_victory'
  | 'mountain_snow';

export interface StoryCutsceneContext {
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  world: WorldBuilder;
  avatar: KimukiAvatar;
  player: PlayerController;
  input: InputController;
  lighting: LightingVibesController;
  companion: CompanionAndAudioController;
  isOpeningPlaying: () => boolean;
}

interface CutsceneBeat {
  duration: number;
  badge: string;
  speaker: string;
  line: string;
  camOffset: [number, number, number];
  lookOffset: [number, number, number];
  heroYawOffset?: number;
  orbitSweep?: number;
  armStyle: 'calm' | 'salute' | 'hip' | 'relief' | 'ready';
  sfx?: string;
}

interface SavedRigState {
  rootPos: THREE.Vector3;
  rootRotY: number;
  pivotRotX: number;
  pivotRotY: number;
  pivotPosY: number;
  plumbobVis: boolean;
  boardVis: boolean;
  rippleVis: boolean;
  camPos: THREE.Vector3;
  camQuat: THREE.Quaternion;
  hudVis: string;
  inCloseup: boolean;
  redAlert: number;
  exposure: number;
  walkTarget: THREE.Vector3 | null;
  pose?: VRMPose;
}

const SEEN_STORAGE_KEY = 'kimuki.cutscenes.v1';

const SCENE_SCRIPTS: Record<Exclude<StoryCutsceneId, 'horde_clear'>, CutsceneBeat[]> = {
  ch1_alley: [
    {
      duration: 2.8,
      badge: 'CHAPTER I · MIDTOWN SEALED',
      speaker: 'Kimuki',
      line: 'Shadow Stalkers down. The brick alley rift finally stopped rattling the windows.',
      camOffset: [1.8, 1.45, 2.35],
      lookOffset: [0, 1.25, 0],
      heroYawOffset: 0.25,
      armStyle: 'calm',
      sfx: 'SW_SFX_UiChime.wav',
    },
    {
      duration: 2.9,
      badge: 'BEAN THERE PATIO',
      speaker: 'Mira',
      line: 'You cleared them just before the morning roast cooled! Grab an espresso inside the green Ward ring whenever you want.',
      camOffset: [-2.1, 1.75, 2.8],
      lookOffset: [0.3, 1.18, 0],
      heroYawOffset: -0.35,
      armStyle: 'relief',
    },
  ],
  ch2_sakura: [
    {
      duration: 2.8,
      badge: 'CHAPTER II · SAKURA COAST',
      speaker: 'Kimuki',
      line: 'Tempest Wisps dispersed. Notice how Gale Wind Walls bounce their bolts right back at double punch?',
      camOffset: [2.2, 1.5, 2.5],
      lookOffset: [0, 1.28, 0],
      heroYawOffset: 0.3,
      armStyle: 'salute',
      sfx: 'SW_SFX_WindowChime.wav',
    },
    {
      duration: 2.7,
      badge: 'WARD GRID ONLINE',
      speaker: 'Spark',
      line: 'Sakura Waystone is humming cleanly! Harbor Pier and our sailboat are open for open-water crossings.',
      camOffset: [-1.85, 1.65, 2.9],
      lookOffset: [0, 1.25, 0],
      heroYawOffset: -0.2,
      armStyle: 'hip',
    },
  ],
  ch3_bay: [
    {
      duration: 2.9,
      badge: 'CHAPTER III · OUTER BAY SYNCED',
      speaker: 'Kimuki',
      line: 'Two outer island Waystones aligned across the tide. The whole bay sparkles in resonance now.',
      camOffset: [2.4, 1.6, 2.8],
      lookOffset: [0, 1.28, 0],
      heroYawOffset: 0.45,
      armStyle: 'ready',
      sfx: 'SW_SFX_WindowChime.wav',
    },
    {
      duration: 2.8,
      badge: 'OPEN SEA CLEAR',
      speaker: 'Rocco',
      line: 'Smooth sailing all the way to Solstice Sky-Spire! Watch the rail loop if you feel like grinding the sky.',
      camOffset: [-2.2, 1.7, 2.6],
      lookOffset: [0, 1.24, 0],
      heroYawOffset: -0.3,
      armStyle: 'calm',
    },
  ],
  ch4_golems: [
    {
      duration: 2.7,
      badge: 'CHAPTER IV · CRATER APPROACH OPEN',
      speaker: 'Kimuki',
      line: 'Basalt Golems shattered. Volcanic ash is pouring out of the western cavern mouth ahead...',
      camOffset: [1.9, 1.35, 2.5],
      lookOffset: [0, 1.35, 0],
      heroYawOffset: 0.15,
      armStyle: 'ready',
      sfx: 'SW_SFX_UiChime.wav',
    },
    {
      duration: 2.8,
      badge: 'FINAL BREACH AHEAD',
      speaker: 'June',
      line: 'Last barrier down! One final Obsidian Titan holds the harbor rifts open inside the cave.',
      camOffset: [-2.3, 1.8, 3.0],
      lookOffset: [0, 1.25, 0],
      heroYawOffset: -0.2,
      armStyle: 'salute',
    },
  ],
  ch5_titan: [
    {
      duration: 2.8,
      badge: 'FINALE · RIFT SEALED',
      speaker: 'Kimuki',
      line: 'That settles the Obsidian Titan. Aurelia Harbor can finally breathe without red sirens.',
      camOffset: [2.0, 1.48, 2.5],
      lookOffset: [0, 1.3, 0],
      heroYawOffset: 0.12,
      armStyle: 'salute',
      sfx: 'SW_SFX_WindowChime.wav',
    },
    {
      duration: 3.1,
      badge: 'HARBOR WARD SECURED',
      speaker: 'Spark & Mira',
      line: 'Six Wards gleaming across every island! Kick back in Chill Mode, build up the coast, or test combos anytime.',
      camOffset: [-2.3, 1.72, 2.9],
      lookOffset: [0, 1.25, 0],
      heroYawOffset: -0.25,
      armStyle: 'relief',
    },
  ],
  unlock_katana: [
    {
      duration: 3.1,
      badge: 'AWAKENING · FIRST ASTRAL BLADE',
      speaker: 'Kimuki',
      line: 'Ha! Guess I can finally stop smacking rift monsters with a TV remote—look at that edge!',
      camOffset: [1.75, 1.38, 2.25],
      lookOffset: [0, 1.26, 0],
      heroYawOffset: 0.28,
      orbitSweep: 0.42,
      armStyle: 'hip',
      sfx: 'blade',
    },
    {
      duration: 3.1,
      badge: 'RESONANCE FORGED · LV.2',
      speaker: 'Kimuki',
      line: 'Pure astral steel locking straight into the Ward harmonic. That starter remote served with honor, though.',
      camOffset: [-2.05, 1.56, 2.4],
      lookOffset: [0, 1.28, 0],
      heroYawOffset: -0.32,
      orbitSweep: -0.36,
      armStyle: 'ready',
      sfx: 'chime',
    },
    {
      duration: 2.9,
      badge: 'ASTRAL KATANA ONLINE',
      speaker: 'Spark',
      line: 'Clean blade signature on the Vanguard relay! Keep building Resonance—twin-blade mastery lies further ahead.',
      camOffset: [1.35, 1.65, 2.75],
      lookOffset: [0, 1.24, 0],
      heroYawOffset: 0.14,
      armStyle: 'salute',
      sfx: 'SW_SFX_UiChime.wav',
    },
  ],
  unlock_dual_wield: [
    {
      duration: 3.2,
      badge: 'DUAL RESONANCE · CONVERGENCE',
      speaker: 'Kimuki',
      line: 'Hold on—the harbor current is splitting in two... and a second blade is answering my grip!',
      camOffset: [2.65, 1.52, 2.7],
      lookOffset: [0, 1.26, 0],
      heroYawOffset: 0.55,
      orbitSweep: 0.92,
      armStyle: 'ready',
      sfx: 'blade',
    },
    {
      duration: 3.3,
      badge: 'DUAL RESONANCE · TWIN BLADES EARNED',
      speaker: 'Kimuki',
      line: 'Twin Astral Katanas in sync! Every slash rings twice as bright—let’s see any rift beast keep pace now.',
      camOffset: [-2.75, 1.78, 2.55],
      lookOffset: [0, 1.24, 0],
      heroYawOffset: -0.62,
      orbitSweep: -0.88,
      armStyle: 'salute',
      sfx: 'dual_blade',
    },
    {
      duration: 2.9,
      badge: 'VANGUARD MILESTONE · LV.5',
      speaker: 'Mira',
      line: 'You actually mastered Dual-Wield! Even from Bean There patio we felt that twin harmonic shockwave!',
      camOffset: [1.95, 1.44, 3.05],
      lookOffset: [0, 1.28, 0],
      heroYawOffset: 0.22,
      armStyle: 'relief',
      sfx: 'victory',
    },
  ],
  kaiju_victory: [
    {
      duration: 3.1,
      badge: 'HARBOR STANDS · TITAN FELLED',
      speaker: 'Kimuki',
      line: 'One on one against a sea-trench colossus... and the bay lights didn’t even flicker. Stand down, sirens.',
      camOffset: [2.35, 1.62, 2.85],
      lookOffset: [0, 1.26, 0],
      heroYawOffset: 0.36,
      orbitSweep: 0.5,
      armStyle: 'relief',
      sfx: 'victory',
    },
    {
      duration: 3.0,
      badge: 'BAY HORIZON CLEAR',
      speaker: 'Rocco',
      line: 'Emerald Shelter gates are open and the harbor tide is calm again. Take a breath—you earned that quiet sky.',
      camOffset: [-2.45, 1.82, 3.15],
      lookOffset: [0, 1.22, 0],
      heroYawOffset: -0.28,
      orbitSweep: -0.35,
      armStyle: 'calm',
      sfx: 'chime',
    },
  ],
  mountain_snow: [
    {
      duration: 3.2,
      badge: 'ALPINE APPROACH · OBSIDIAN PEAK',
      speaker: 'Kimuki',
      line: 'Wait... first mountain snowflakes already? The air drops ten degrees the closer I get to Obsidian Peak.',
      camOffset: [1.95, 1.54, 2.55],
      lookOffset: [0, 1.32, 0],
      heroYawOffset: 0.24,
      orbitSweep: 0.38,
      armStyle: 'calm',
      sfx: 'snow',
    },
    {
      duration: 3.2,
      badge: 'TITAN’S COLD ECHO',
      speaker: 'Kimuki',
      line: 'That freezing static is bleeding straight out of the cavern mouth. Steady breathing, blade ready—time to climb.',
      camOffset: [-2.15, 1.68, 2.8],
      lookOffset: [0, 1.34, 0],
      heroYawOffset: -0.35,
      armStyle: 'ready',
      sfx: 'blade',
    },
  ],
};

const HORDE_QUIPS: CutsceneBeat[] = [
  {
    duration: 2.9,
    badge: 'DISTRICT HORDE CLEARED',
    speaker: 'Kimuki',
    line: 'Every last rift fiend in this ward is dusted. Not even a smudge on the knitwear.',
    camOffset: [1.75, 1.42, 2.2],
    lookOffset: [0, 1.26, 0],
    heroYawOffset: 0.22,
    armStyle: 'hip',
    sfx: 'SW_SFX_UiChime.wav',
  },
  {
    duration: 2.9,
    badge: 'WARD SECURED',
    speaker: 'Kimuki',
    line: 'Alley sweep complete. Hope Bean There still has hot espresso waiting inside the safe zone.',
    camOffset: [-1.85, 1.48, 2.25],
    lookOffset: [0, 1.26, 0],
    heroYawOffset: -0.18,
    armStyle: 'calm',
    sfx: 'SW_SFX_WindowChime.wav',
  },
  {
    duration: 2.9,
    badge: 'RIFT WAVE PURGED',
    speaker: 'Kimuki',
    line: 'Harmonic interference dropped to zero. Nice blade resonance — ready for the next sector.',
    camOffset: [1.95, 1.56, 2.35],
    lookOffset: [0, 1.25, 0],
    heroYawOffset: 0.14,
    armStyle: 'salute',
    sfx: 'SW_SFX_UiChime.wav',
  },
];

function getCutsceneSaveKey(): string {
  const qs = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  const tag = qs?.get('save')?.trim();
  return tag ? `${SEEN_STORAGE_KEY}.${tag}` : SEEN_STORAGE_KEY;
}

function isAutoSkipEnabled(): boolean {
  if (typeof location === 'undefined') return false;
  const qs = new URLSearchParams(location.search);
  return qs.has('autoSkip') || qs.has('fast') || qs.get('cutscene') === 'skip';
}

export function applyStoryCutscenePose(
  rig: VRM,
  armStyle: CutsceneBeat['armStyle'],
  beatElapsed: number,
  progress: number,
  dt: number
): void {
  if (!rig?.humanoid) return;
  const sway = Math.sin(beatElapsed * 2.2) * 0.038;
  const breath = Math.sin(beatElapsed * 1.65);
  const k = dt > 0 ? 1 - Math.exp(-10.5 * dt) : 1;
  const setB = (name: string, x: number, y: number, z: number, blend = k) => {
    const node = rig.humanoid.getNormalizedBoneNode(
      name as Parameters<typeof rig.humanoid.getNormalizedBoneNode>[0]
    );
    if (!node) return;
    node.rotation.x += (x - node.rotation.x) * blend;
    node.rotation.y += (y - node.rotation.y) * blend;
    node.rotation.z += (z - node.rotation.z) * blend;
  };

  // Grounded contrapposto stance so cutscenes never inherit mid-jump/mid-combat legs
  setB('hips', 0.01, sway * 0.55 + 0.04, 0.025);
  setB('spine', -0.015 + breath * 0.015, sway * 0.35 - 0.03, -0.018);
  setB('chest', -0.01 - breath * 0.02, -sway * 0.45 - 0.02, -0.012);
  setB('neck', breath * 0.01, Math.sin(progress * Math.PI) * 0.05, 0);
  setB('head', -0.02 + sway * 0.25, Math.sin(progress * Math.PI) * 0.11, sway * 0.18);
  setB('leftShoulder', 0, 0.02, 0.025);
  setB('rightShoulder', 0, -0.02, -0.025);
  setB('leftUpperLeg', 0.03, 0.04, 0.04);
  setB('rightUpperLeg', 0.09, -0.10, -0.05);
  setB('leftLowerLeg', -0.05, 0, 0);
  setB('rightLowerLeg', -0.14, 0, 0);
  setB('leftFoot', 0.02, 0.04, 0);
  setB('rightFoot', 0.05, -0.06, 0);

  if (armStyle === 'salute') {
    setB('rightUpperArm', 0.78, 0.18, -0.72);
    setB('rightLowerArm', 0, 0.88, 0.04);
    setB('rightHand', 0.08, 0.06, -0.12);
    setB('leftUpperArm', 0.08, -0.04, 1.24);
    setB('leftLowerArm', 0, -0.26, -0.02);
    setB('leftHand', 0.06, -0.04, 0.10);
  } else if (armStyle === 'hip') {
    setB('leftUpperArm', 0.10, -0.12, 0.86);
    setB('leftLowerArm', 0, -0.78, -0.04);
    setB('leftHand', 0.06, -0.08, 0.12);
    setB('rightUpperArm', 0.06, 0.04, -1.24);
    setB('rightLowerArm', 0, 0.24, 0.02);
    setB('rightHand', 0.06, 0.04, -0.10);
  } else if (armStyle === 'relief') {
    setB('leftUpperArm', 0.24 + sway, -0.06, 1.14);
    setB('leftLowerArm', 0, -0.36, -0.02);
    setB('leftHand', 0.05, -0.05, 0.10);
    setB('rightUpperArm', 0.24 - sway, 0.06, -1.14);
    setB('rightLowerArm', 0, 0.36, 0.02);
    setB('rightHand', 0.05, 0.05, -0.10);
  } else if (armStyle === 'ready') {
    setB('leftUpperArm', 0.56 + breath * 0.02, 0.24, 1.12);
    setB('leftLowerArm', 0, -0.84, -0.05);
    setB('leftHand', 0.14, -0.08, 0.18);
    setB('rightUpperArm', 0.18, -0.06, -1.24);
    setB('rightLowerArm', 0, 0.42, 0.03);
    setB('rightHand', 0.08, 0.06, -0.12);
  } else {
    setB('leftUpperArm', 0.06, -0.03, 1.28);
    setB('leftLowerArm', 0, -0.24, -0.02);
    setB('leftHand', 0.06, -0.04, 0.10);
    setB('rightUpperArm', 0.06, 0.03, -1.28);
    setB('rightLowerArm', 0, 0.24, 0.02);
    setB('rightHand', 0.06, 0.04, -0.10);
  }

  // Relaxed anatomical finger curl so hands never freeze open or clenched from prior combat
  const fk = dt > 0 ? 1 - Math.exp(-14 * dt) : 1;
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const isSeal = armStyle === 'ready' && side === 'left';
    const curls: Array<['Index' | 'Middle' | 'Ring' | 'Little', number]> = isSeal
      ? [['Index', 0.08], ['Middle', 0.10], ['Ring', 0.96], ['Little', 1.02]]
      : [['Index', 0.40], ['Middle', 0.52], ['Ring', 0.64], ['Little', 0.74]];
    for (const [fName, c] of curls) {
      setB(`${side}${fName}Proximal`, 0, 0, sign * c * 0.78, fk);
      setB(`${side}${fName}Intermediate`, 0, 0, sign * c * 0.92, fk);
      setB(`${side}${fName}Distal`, 0, 0, sign * c * 0.52, fk);
    }
    setB(`${side}ThumbMetacarpal`, 0.08, sign * 0.20, sign * 0.11, fk);
    setB(`${side}ThumbProximal`, 0, sign * 0.12, sign * 0.05, fk);
    setB(`${side}ThumbDistal`, 0, sign * 0.08, 0, fk);
  }
  rig.update(dt);
}

export class StoryCutsceneDirector {
  public isPlaying = false;

  private activeId: StoryCutsceneId | null = null;
  private beats: CutsceneBeat[] = [];
  private beatIndex = 0;
  private beatElapsed = 0;
  private hordeQuipIdx = 0;
  private seenIds = new Set<string>();
  private saved: SavedRigState | null = null;
  private ctx: StoryCutsceneContext | null = null;

  private overlay!: HTMLDivElement;
  private topBar!: HTMLDivElement;
  private card!: HTMLDivElement;
  private badgeEl!: HTMLSpanElement;
  private countEl!: HTMLSpanElement;
  private speakerEl!: HTMLDivElement;
  private lineEl!: HTMLDivElement;
  private nextBtnEl!: HTMLButtonElement;

  private readonly tmpCamTarget = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor() {
    this.loadSeen();
    this.buildOverlay();
  }

  private loadSeen(): void {
    try {
      const raw = localStorage.getItem(getCutsceneSaveKey());
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (const id of arr) if (typeof id === 'string') this.seenIds.add(id);
        }
      }
    } catch {
      // ignore invalid saved state
    }
  }

  private saveSeen(): void {
    try {
      localStorage.setItem(getCutsceneSaveKey(), JSON.stringify([...this.seenIds]));
    } catch {
      // ignore storage errors
    }
  }

  private buildOverlay(): void {
    this.overlay = document.createElement('div');
    this.overlay.id = 'story-cutscene';
    this.overlay.style.cssText =
      "position:fixed;inset:0;z-index:9998;display:none;pointer-events:auto;flex-direction:column;justify-content:space-between;background:linear-gradient(180deg,rgba(7,10,20,0.78) 0%,rgba(7,10,20,0) 20%,rgba(7,10,20,0) 74%,rgba(7,10,20,0.86) 100%);font-family:'Outfit','Inter',system-ui,sans-serif;";

    this.topBar = document.createElement('div');
    this.topBar.style.cssText =
      'padding:14px 20px;display:flex;align-items:center;justify-content:space-between;color:#f6f4ef;font-size:12px;letter-spacing:0.10em;font-weight:800;';
    const topLbl = document.createElement('span');
    topLbl.style.cssText = 'display:inline-flex;align-items:center;gap:8px;color:#ffd98e;';
    topLbl.textContent = '◆ HARBOR CHRONICLE · STORY CUTSCENE';
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.textContent = 'Skip Cutscene [Esc]';
    skipBtn.style.cssText =
      "padding:6px 14px;border-radius:4px;border:1px solid rgba(250,178,67,0.62);border-left:3px solid #fab243;background:linear-gradient(155deg,rgba(18,26,46,0.92),rgba(10,14,26,0.94));clip-path:polygon(0 0,calc(100% - 8px) 0,100% 8px,100% 100%,8px 100%,0 calc(100% - 8px));color:#ffe29e;font-family:'Outfit',sans-serif;font-size:12px;font-weight:700;letter-spacing:0.03em;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,0.45);";
    skipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.stop();
    });
    this.topBar.append(topLbl, skipBtn);

    const botWrap = document.createElement('div');
    botWrap.style.cssText = 'padding:0 16px 26px;display:flex;justify-content:center;';
    this.card = document.createElement('div');
    this.card.style.cssText =
      'width:min(92vw,700px);background:linear-gradient(160deg,rgba(13,20,36,0.94),rgba(8,12,22,0.95));border:1px solid rgba(235,168,72,0.58);border-left:3.5px solid #fab243;border-radius:6px;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px));padding:15px 20px;box-shadow:0 18px 46px rgba(0,0,0,0.68),0 0 24px rgba(92,242,226,0.12);backdrop-filter:blur(12px);color:#f6f4ef;';

    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:10px;';
    this.badgeEl = document.createElement('span');
    this.badgeEl.style.cssText =
      'font-size:11px;font-weight:800;letter-spacing:0.08em;color:#7ef9ef;text-transform:uppercase;padding:2px 8px;border-radius:4px;background:rgba(16,60,74,0.45);border:1px solid rgba(92,242,226,0.36);';
    this.countEl = document.createElement('span');
    this.countEl.style.cssText = 'font-size:11px;color:#aeb8cc;font-weight:700;letter-spacing:0.05em;';
    hdr.append(this.badgeEl, this.countEl);

    this.speakerEl = document.createElement('div');
    this.speakerEl.style.cssText = 'font-size:14.5px;font-weight:800;letter-spacing:0.04em;color:#ffd175;margin-bottom:5px;text-transform:uppercase;';
    this.lineEl = document.createElement('div');
    this.lineEl.style.cssText = "font-family:'Inter',system-ui,sans-serif;font-size:15px;line-height:1.48;color:#f6f4ef;margin-bottom:12px;";

    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;';
    const hint = document.createElement('span');
    hint.textContent = 'Click anywhere or press Space to continue';
    hint.style.cssText = 'font-size:11px;color:#9eb2cc;';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.textContent = 'Next Beat ▶';
    nextBtn.style.cssText =
      "padding:6px 16px;border-radius:4px;border:1px solid #70fbf0;background:linear-gradient(135deg,rgba(20,134,150,0.95),rgba(14,86,108,0.95));clip-path:polygon(8px 0,100% 0,calc(100% - 8px) 100%,0 100%);color:#f0ffff;font-family:'Outfit',sans-serif;font-size:12px;font-weight:800;letter-spacing:0.04em;cursor:pointer;box-shadow:0 0 14px rgba(92,242,226,0.28);";
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.advanceBeat();
    });
    this.nextBtnEl = nextBtn;
    foot.append(hint, nextBtn);

    this.card.append(hdr, this.speakerEl, this.lineEl, foot);
    botWrap.appendChild(this.card);
    this.overlay.append(this.topBar, botWrap);

    this.overlay.addEventListener('click', () => {
      if (this.isPlaying) this.advanceBeat();
    });

    document.body.appendChild(this.overlay);
  }

  public play(id: StoryCutsceneId, ctx: StoryCutsceneContext, force = false): boolean {
    if (ctx.isOpeningPlaying()) return false;
    if (!force && isAutoSkipEnabled()) return false;
    if (!force && id !== 'horde_clear' && this.seenIds.has(id)) return false;

    if (this.isPlaying) this.stop();

    this.ctx = ctx;
    this.activeId = id;
    if (id === 'horde_clear') {
      const beat = HORDE_QUIPS[this.hordeQuipIdx % HORDE_QUIPS.length];
      this.hordeQuipIdx += 1;
      this.beats = [beat];
    } else {
      this.beats = SCENE_SCRIPTS[id];
      this.seenIds.add(id);
      this.saveSeen();
    }
    this.beatIndex = 0;
    this.beatElapsed = 0;

    const hudRoot = document.getElementById('hud-root');
    const rig = ctx.avatar.sceneRig as VRM | undefined;
    this.saved = {
      rootPos: ctx.avatar.root.position.clone(),
      rootRotY: ctx.avatar.root.rotation.y,
      pivotRotX: ctx.avatar.modelPivot.rotation.x,
      pivotRotY: ctx.avatar.modelPivot.rotation.y,
      pivotPosY: ctx.avatar.modelPivot.position.y,
      plumbobVis: ctx.avatar.plumbob.visible,
      boardVis: ctx.avatar.hoverboardGroup.visible,
      rippleVis: ctx.avatar.swimRipple.visible,
      camPos: ctx.camera.position.clone(),
      camQuat: ctx.camera.quaternion.clone(),
      hudVis: hudRoot?.style.visibility ?? '',
      inCloseup: ctx.lighting.inCloseup,
      redAlert: ctx.lighting.redAlertAmount,
      exposure: ctx.renderer.toneMappingExposure,
      walkTarget: ctx.player.walkTarget ? ctx.player.walkTarget.clone() : null,
      pose: rig?.humanoid?.getNormalizedPose(),
    };

    if (hudRoot) hudRoot.style.visibility = 'hidden';
    ctx.player.setWalkTarget(null);
    ctx.avatar.plumbob.visible = false;
    ctx.avatar.hoverboardGroup.visible = false;
    ctx.avatar.swimRipple.visible = false;
    ctx.lighting.inCloseup = true;
    ctx.lighting.redAlertAmount = 0;

    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.isPlaying) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.stop();
      } else if (e.code === 'Space' || e.code === 'Enter') {
        this.advanceBeat();
      }
    };
    window.addEventListener('keydown', this.keyHandler, { capture: true });

    this.isPlaying = true;
    this.overlay.style.display = 'flex';
    this.applyCurrentBeatUI();
    return true;
  }

  private applyCurrentBeatUI(): void {
    const beat = this.beats[this.beatIndex];
    if (!beat) return;
    this.badgeEl.textContent = beat.badge;
    this.countEl.textContent = `${this.beatIndex + 1} / ${this.beats.length}`;
    this.speakerEl.textContent = beat.speaker;
    this.lineEl.textContent = beat.line;
    this.nextBtnEl.textContent =
      this.beatIndex + 1 >= this.beats.length ? 'Continue ▶' : 'Next Beat ▶';
    if (beat.sfx && this.ctx) {
      this.triggerBeatSfx(beat.sfx);
    }
  }

  private triggerBeatSfx(sfx: string): void {
    const companion = this.ctx?.companion;
    if (!companion) return;
    switch (sfx) {
      case 'blade':
        companion.playTransformSfx(true);
        companion.playSwordSlashSfx(2, false, false, false);
        break;
      case 'dual_blade':
        companion.playAuraPowerUpSfx(true);
        companion.playSwordSlashSfx(3, true, true, true);
        break;
      case 'victory':
        companion.playAllClearSfx();
        void companion.playSfx('SW_SFX_WindowChime.wav');
        break;
      case 'chime':
        companion.playHealChimeSfx();
        break;
      case 'snow':
        void companion.playSfx('SW_SFX_WindowChime.wav');
        void companion.playSfx('SW_SFX_LeafRustle.wav');
        break;
      default:
        void companion.playSfx(sfx);
        break;
    }
  }

  public advanceBeat(): void {
    if (!this.isPlaying) return;
    if (this.beatIndex + 1 < this.beats.length) {
      this.beatIndex += 1;
      this.beatElapsed = 0;
      this.applyCurrentBeatUI();
    } else {
      this.stop();
    }
  }

  public stop(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.overlay.style.display = 'none';

    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler, { capture: true });
      this.keyHandler = null;
    }

    if (this.ctx && this.saved) {
      const s = this.saved;
      this.ctx.avatar.root.position.copy(s.rootPos);
      this.ctx.avatar.root.rotation.y = s.rootRotY;
      this.ctx.avatar.modelPivot.rotation.x = s.pivotRotX;
      this.ctx.avatar.modelPivot.rotation.y = s.pivotRotY;
      this.ctx.avatar.modelPivot.position.y = s.pivotPosY;
      this.ctx.avatar.plumbob.visible = s.plumbobVis;
      this.ctx.avatar.hoverboardGroup.visible = s.boardVis;
      this.ctx.avatar.swimRipple.visible = s.rippleVis;
      this.ctx.camera.position.copy(s.camPos);
      this.ctx.camera.quaternion.copy(s.camQuat);
      this.ctx.lighting.inCloseup = s.inCloseup;
      this.ctx.lighting.redAlertAmount = s.redAlert;
      this.ctx.renderer.toneMappingExposure = s.exposure;
      this.ctx.player.setWalkTarget(s.walkTarget);

      const rig = this.ctx.avatar.sceneRig as VRM | undefined;
      if (rig?.humanoid && s.pose) {
        rig.humanoid.setNormalizedPose(s.pose);
      }

      const hudRoot = document.getElementById('hud-root');
      if (hudRoot) hudRoot.style.visibility = s.hudVis;
    }

    this.saved = null;
    this.activeId = null;
    this.ctx = null;
  }

  public tick(ctx: StoryCutsceneContext, dt: number): boolean {
    if (!this.isPlaying) return false;
    const beat = this.beats[this.beatIndex];
    if (!beat) {
      this.stop();
      return false;
    }

    this.beatElapsed += dt;
    if (this.beatElapsed >= Math.max(4.0, beat.duration)) {
      this.advanceBeat();
      if (!this.isPlaying) return false;
    }

    const activeBeat = this.beats[this.beatIndex];
    const progress = Math.min(1, this.beatElapsed / Math.max(0.1, activeBeat.duration));
    const anchor = ctx.player.pos;
    const baseYawRad = THREE.MathUtils.degToRad(ctx.player.yawDeg) + (activeBeat.heroYawOffset ?? 0);

    ctx.avatar.root.position.copy(anchor);
    ctx.avatar.root.rotation.y = baseYawRad;
    ctx.avatar.modelPivot.rotation.x = 0;
    ctx.avatar.modelPivot.rotation.y = 0;
    ctx.avatar.modelPivot.position.y = 0;

    // Gentle VRM cutscene pose
    const rig = ctx.avatar.sceneRig as VRM | undefined;
    if (rig?.humanoid) {
      applyStoryCutscenePose(rig, activeBeat.armStyle, this.beatElapsed, progress, dt);
    }

    // Rotate camera offset smoothly into hero space & clip against building walls
    const orbitYaw = baseYawRad + (activeBeat.orbitSweep ? (progress - 0.5) * activeBeat.orbitSweep : 0);
    const sinY = Math.sin(orbitYaw);
    const cosY = Math.cos(orbitYaw);
    const ox = activeBeat.camOffset[0];
    const oz = activeBeat.camOffset[2];
    const worldOffX = ox * cosY + oz * sinY + (activeBeat.orbitSweep ? 0 : Math.sin(progress * Math.PI) * 0.28);
    const worldOffZ = -ox * sinY + oz * cosY;

    this.tmpLookTarget.set(
      anchor.x + activeBeat.lookOffset[0],
      anchor.y + activeBeat.lookOffset[1],
      anchor.z + activeBeat.lookOffset[2]
    );
    const desiredCam = new THREE.Vector3(
      anchor.x + worldOffX,
      anchor.y + activeBeat.camOffset[1],
      anchor.z + worldOffZ
    );
    const toCam = desiredCam.clone().sub(this.tmpLookTarget);
    const desiredDist = toCam.length();
    if (desiredDist > 0.25) {
      const dir = toCam.normalize();
      const wallHit = ctx.world.raycastWall(this.tmpLookTarget, dir, desiredDist);
      if (wallHit && wallHit.distance < desiredDist) {
        desiredCam.copy(this.tmpLookTarget).addScaledVector(dir, Math.max(0.85, wallHit.distance - 0.35));
      }
    }

    this.tmpCamTarget.copy(desiredCam);
    ctx.camera.position.lerp(this.tmpCamTarget, Math.min(1, dt * 6.5));
    ctx.camera.lookAt(this.tmpLookTarget);

    ctx.lighting.update(dt, performance.now() * 0.001, anchor.x, anchor.y, anchor.z);
    return true;
  }
}
