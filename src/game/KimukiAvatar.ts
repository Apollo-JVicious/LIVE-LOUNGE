import * as THREE from 'three';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from '../assetUrl.ts';
import type { OutfitId, WalkStyleId } from '../types.ts';
import {
  BETA_HAIR_MODE_META,
  BetaHairAdapter,
  type BetaHairFrameContext,
  type BetaHairMode,
} from '../beta/hair/BetaHairAdapter.ts';

export { BETA_HAIR_MODE_META, type BetaHairFrameContext, type BetaHairMode };

export type AvatarAnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'swim'
  | 'crawl'
  | 'hoverboard'
  | 'sail'
  | 'grind';

export type AuraThemeId = 'off' | 'astral' | 'solar' | 'crimson';

type ActionMoveType =
  | 'none'
  | 'slash1'
  | 'slash2'
  | 'slash3'
  | 'martial1'
  | 'martial2'
  | 'martial3'
  | 'martial4'
  | 'pulse'
  | 'vortex'
  | 'starfall'
  | 'tk'
  | 'dash'
  | 'flip';

type HandPoseId = 'relaxed' | 'run' | 'fist' | 'swordSeal' | 'openSplay' | 'stealth';

const HAND_POSES: Record<
  HandPoseId,
  { index: number; middle: number; ring: number; little: number; thumb: number }
> = {
  relaxed: { index: 0.42, middle: 0.54, ring: 0.66, little: 0.78, thumb: 0.44 },
  run: { index: 0.78, middle: 0.88, ring: 0.96, little: 1.04, thumb: 0.62 },
  fist: { index: 1.04, middle: 1.12, ring: 1.16, little: 1.20, thumb: 0.82 },
  swordSeal: { index: 0.06, middle: 0.08, ring: 1.02, little: 1.08, thumb: 0.68 },
  openSplay: { index: 0.08, middle: 0.10, ring: 0.14, little: 0.18, thumb: 0.12 },
  stealth: { index: 0.52, middle: 0.60, ring: 0.68, little: 0.74, thumb: 0.44 },
};

const AURA_STORAGE_KEY = 'kimuki_aura_mode_v1';
const AURA_THEMES: Record<
  Exclude<AuraThemeId, 'off'>,
  { label: string; primary: string; rim: string; core: string; hex: string }
> = {
  astral: {
    label: 'Astral Surge',
    primary: '#3cf2ff',
    rim: '#9c6bff',
    core: '#e8ffff',
    hex: '#5cf2ff',
  },
  solar: {
    label: 'Solar Flare',
    primary: '#ffd147',
    rim: '#ff6f1f',
    core: '#fff7d6',
    hex: '#ffc845',
  },
  crimson: {
    label: 'Crimson Nova',
    primary: '#ff3668',
    rim: '#b829ff',
    core: '#ffe8ef',
    hex: '#ff4f7d',
  },
};

const OUTFIT_PATHS: Record<OutfitId, string> = {
  default: assetUrl('assets/models/kimuki_vrm.vrm'),
  knit: assetUrl('assets/models/kimuki_knit.vrm'),
  studio: assetUrl('assets/models/kimuki_studio.vrm'),
};

export class KimukiAvatar {
  public readonly root = new THREE.Group();
  public readonly modelPivot = new THREE.Group();
  public readonly plumbob: THREE.Mesh;
  public readonly swimRipple: THREE.Mesh;
  public readonly hoverboardGroup: THREE.Group;
  public readonly auraGroup: THREE.Group;

  public currentOutfit: OutfitId = 'default';
  public loaded = false;
  public auraMode: AuraThemeId = 'off';

  private readonly loader: GLTFLoader;
  private readonly cache = new Map<OutfitId, VRM>();
  private readonly betaHair = new BetaHairAdapter();
  get sceneRig() { return this.activeVrm; }
  private activeVrm: VRM | null = null;
  private fallbackGroup: THREE.Group;

  private actionType: ActionMoveType = 'none';
  private actionTimer = 0;
  private actionDuration = 0.3;
  private gaitPhase = 0;
  private moveBlend = 0;
  private runBlend = 0;
  private wasAirborne = false;
  private landTimer = 0;
  private prevRootYaw = 0;
  private smoothTurnRate = 0;
  private blinkTimer = 2.4;
  private speakMouth = 0;

  private readonly auraInnerMat: THREE.ShaderMaterial;
  private readonly auraOuterMat: THREE.ShaderMaterial;
  private readonly auraGroundMat: THREE.MeshBasicMaterial;
  private readonly auraRings: THREE.Mesh[] = [];
  private readonly auraRingMat: THREE.MeshBasicMaterial;
  private readonly auraSparks: Array<{ mesh: THREE.Mesh; phase: number; speed: number; radius: number }> = [];
  private readonly auraSparkMat: THREE.MeshBasicMaterial;
  private readonly auraLight: THREE.PointLight;

  constructor() {
    this.root.add(this.modelPivot);

    // Sleek faceted holographic status plumbob crystal above Kimuki
    const plumbobMat = new THREE.MeshStandardMaterial({
      color: '#6dfef0',
      emissive: '#20d9c8',
      emissiveIntensity: 1.05,
      roughness: 0.14,
      metalness: 0.12,
      transparent: true,
      opacity: 0.84,
    });
    this.plumbob = new THREE.Mesh(new THREE.OctahedronGeometry(0.082, 0), plumbobMat);
    this.plumbob.scale.set(0.80, 1.34, 0.80);
    const plumbobCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.044, 0),
      new THREE.MeshBasicMaterial({ color: '#e6ffff', wireframe: true, transparent: true, opacity: 0.72 })
    );
    this.plumbob.add(plumbobCore);
    this.plumbob.position.set(0, 2.02, 0);
    this.root.add(this.plumbob);

    // Animated water swim ring
    this.swimRipple = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.52, 24),
      new THREE.MeshBasicMaterial({
        color: '#b8f7ff',
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
      })
    );
    this.swimRipple.rotation.x = -Math.PI / 2;
    this.swimRipple.position.y = 0.05;
    this.swimRipple.visible = false;
    this.root.add(this.swimRipple);

    // Glowing Astral Hoverboard under feet
    this.hoverboardGroup = new THREE.Group();
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.06, 1.32),
      new THREE.MeshStandardMaterial({
        color: '#192236',
        emissive: '#22d4ff',
        emissiveIntensity: 1.15,
        roughness: 0.25,
        metalness: 0.6,
      })
    );
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.04, 1.1),
      new THREE.MeshBasicMaterial({ color: '#6df5ff' })
    );
    fin.position.y = -0.04;
    this.hoverboardGroup.add(deck, fin);
    this.hoverboardGroup.position.set(0, -0.06, 0);
    this.hoverboardGroup.visible = false;
    this.modelPivot.add(this.hoverboardGroup);

    // Powered Super Aura Mode around Kimuki (flames, outer ki veil, orbiting rings, rising motes)
    this.auraGroup = new THREE.Group();
    this.auraGroup.visible = false;
    this.root.add(this.auraGroup);

    const makeAuraEnvelopeMat = (alphaBoost: number, freqScale: number) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPrimary: { value: new THREE.Color('#3cf2ff') },
          uRim: { value: new THREE.Color('#9c6bff') },
          uCore: { value: new THREE.Color('#e8ffff') },
          uAlpha: { value: alphaBoost },
          uFreq: { value: freqScale },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uFreq;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewPos;
          void main() {
            vUv = uv;
            float ang = atan(position.z, position.x);
            float hMask = sin(clamp(uv.y, 0.0, 1.0) * 3.14159);
            float flutter =
              sin(ang * 5.0 * uFreq - uTime * 6.5 + uv.y * 5.0) * 0.036 +
              sin(ang * 9.0 * uFreq + uTime * 9.2 - uv.y * 9.5) * 0.022;
            vec3 radial = vec3(normalize(vec2(position.x, position.z)), 0.0).xzy;
            radial = vec3(position.x, 0.0, position.z);
            float rLen = length(radial);
            vec3 rDir = rLen > 1e-4 ? radial / rLen : vec3(1.0, 0.0, 0.0);
            vec3 displaced = position + rDir * (flutter * hMask);
            vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
            vViewPos = -mvPos.xyz;
            vNormalV = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * mvPos;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform vec3 uPrimary;
          uniform vec3 uRim;
          uniform vec3 uCore;
          uniform float uAlpha;
          uniform float uFreq;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewPos;
          void main() {
            vec3 N = normalize(vNormalV);
            vec3 V = normalize(vViewPos);
            float fresnel = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 1.85);
            float rise1 = 0.5 + 0.5 * sin(vUv.x * 31.416 * uFreq + vUv.y * 10.0 - uTime * 7.8);
            float rise2 = 0.5 + 0.5 * sin(vUv.x * 50.265 * uFreq - vUv.y * 14.0 - uTime * 11.4);
            float flame = smoothstep(0.34, 0.95, rise1 * 0.58 + rise2 * 0.48 - vUv.y * 0.16);
            float vertFade = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.58, 1.0, vUv.y));
            float glow = (fresnel * 0.88 + 0.08) * flame * vertFade;
            vec3 col = mix(uRim, uPrimary, clamp(fresnel * 0.78 + flame * 0.30, 0.0, 1.0));
            col = mix(col, uCore, pow(flame, 2.4) * fresnel * 0.42);
            gl_FragColor = vec4(col, clamp(glow * uAlpha, 0.0, 0.78));
          }
        `,
      });

    this.auraInnerMat = makeAuraEnvelopeMat(0.42, 1.0);
    const innerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.58, 2.02, 28, 16, true),
      this.auraInnerMat
    );
    innerShell.position.y = 1.01;

    this.auraOuterMat = makeAuraEnvelopeMat(0.28, 1.35);
    const outerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.54, 0.74, 2.18, 24, 14, true),
      this.auraOuterMat
    );
    outerShell.position.y = 1.08;

    this.auraGroundMat = new THREE.MeshBasicMaterial({
      color: '#5cf2ff',
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const groundRing = new THREE.Mesh(new THREE.RingGeometry(0.40, 0.92, 40), this.auraGroundMat);
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.y = 0.04;

    this.auraRingMat = new THREE.MeshBasicMaterial({
      color: '#7ef8ff',
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orbitRingA = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.015, 8, 44), this.auraRingMat);
    orbitRingA.position.y = 0.96;
    orbitRingA.rotation.set(Math.PI / 2.8, 0.25, 0);
    const orbitRingB = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.013, 8, 44), this.auraRingMat);
    orbitRingB.position.y = 1.12;
    orbitRingB.rotation.set(-Math.PI / 3.1, -0.35, 0.2);
    this.auraRings.push(orbitRingA, orbitRingB);

    this.auraSparkMat = new THREE.MeshBasicMaterial({
      color: '#e8ffff',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkGeo = new THREE.OctahedronGeometry(0.036, 0);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(sparkGeo, this.auraSparkMat);
      this.auraGroup.add(m);
      this.auraSparks.push({
        mesh: m,
        phase: (i / 24) + (i % 3) * 0.07,
        speed: 0.55 + (i % 5) * 0.14,
        radius: 0.44 + (i % 4) * 0.11,
      });
    }

    this.auraLight = new THREE.PointLight('#5cf2ff', 0, 7.5);
    this.auraLight.position.set(0, 1.25, -0.35);

    this.auraGroup.add(innerShell, outerShell, groundRing, orbitRingA, orbitRingB, this.auraLight);

    try {
      const savedAura = localStorage.getItem(AURA_STORAGE_KEY);
      if (savedAura === 'astral' || savedAura === 'solar' || savedAura === 'crimson') {
        this.setAuraMode(savedAura);
      }
    } catch {
      // ignore storage restrictions
    }

    // Stylized anime placeholder while 14 MB VRM streams in
    this.fallbackGroup = this.createFallbackMesh();
    this.modelPivot.add(this.fallbackGroup);

    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
  }

  private createFallbackMesh(): THREE.Group {
    const g = new THREE.Group();
    const legMat = new THREE.MeshStandardMaterial({ color: '#1b1d24', roughness: 0.6 });
    const topMat = new THREE.MeshStandardMaterial({ color: '#222633', roughness: 0.55 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f7d8c6', roughness: 0.6 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#e5cde8', roughness: 0.5 });

    const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.72, 8), legMat);
    lLeg.position.set(-0.1, 0.36, 0);
    const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.72, 8), legMat);
    rLeg.position.set(0.1, 0.36, 0);
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.52, 10), topMat);
    torso.position.y = 0.98;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 12), skinMat);
    head.position.y = 1.42;
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 12), hairMat);
    hair.position.set(0, 1.46, -0.02);
    g.add(lLeg, rLeg, torso, head, hair);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
    return g;
  }

  public async setOutfit(outfit: OutfitId): Promise<void> {
    this.currentOutfit = outfit;
    const cached = this.cache.get(outfit);
    if (cached) {
      this.attachVrm(cached);
      return;
    }

    const url = OUTFIT_PATHS[outfit] ?? OUTFIT_PATHS.default;
    const gltf = await this.loader.loadAsync(url);
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) return;

    try {
      VRMUtils.rotateVRM0(vrm);
    } catch {
      // ignore
    }

    vrm.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
      }
    });

    this.cache.set(outfit, vrm);
    if (this.currentOutfit === outfit) {
      this.attachVrm(vrm);
    }
  }

  public setAuraMode(mode: AuraThemeId): void {
    this.auraMode = mode;
    try {
      if (mode === 'off') localStorage.removeItem(AURA_STORAGE_KEY);
      else localStorage.setItem(AURA_STORAGE_KEY, mode);
    } catch {
      // ignore storage restrictions
    }
    if (mode === 'off') {
      this.auraGroup.visible = false;
      this.auraLight.intensity = 0;
      return;
    }
    const cfg = AURA_THEMES[mode];
    this.auraInnerMat.uniforms.uPrimary.value.set(cfg.primary);
    this.auraInnerMat.uniforms.uRim.value.set(cfg.rim);
    this.auraInnerMat.uniforms.uCore.value.set(cfg.core);
    this.auraOuterMat.uniforms.uPrimary.value.set(cfg.rim);
    this.auraOuterMat.uniforms.uRim.value.set(cfg.primary);
    this.auraOuterMat.uniforms.uCore.value.set(cfg.core);
    this.auraGroundMat.color.set(cfg.primary);
    this.auraRingMat.color.set(cfg.primary);
    this.auraSparkMat.color.set(cfg.core);
    this.auraLight.color.set(cfg.primary);
    this.auraGroup.visible = true;
  }

  public cycleAuraMode(): AuraThemeId {
    const order: AuraThemeId[] = ['off', 'astral', 'solar', 'crimson'];
    const next = order[(order.indexOf(this.auraMode) + 1) % order.length];
    this.setAuraMode(next);
    return this.auraMode;
  }

  public getAuraAccentHex(): string {
    return this.auraMode === 'off' ? '#5cf2ff' : AURA_THEMES[this.auraMode].hex;
  }

  public get betaHairMode(): BetaHairMode {
    return this.betaHair.mode;
  }

  public get betaHairLoading(): boolean {
    return this.betaHair.loading;
  }

  public async setBetaHairMode(mode: BetaHairMode): Promise<void> {
    await this.betaHair.setMode(mode);
  }

  public async cycleBetaHairMode(): Promise<BetaHairMode> {
    return this.betaHair.cycleMode();
  }

  private attachVrm(vrm: VRM): void {
    if (this.activeVrm && this.activeVrm !== vrm) {
      this.modelPivot.remove(this.activeVrm.scene);
    }
    this.activeVrm = vrm;
    this.fallbackGroup.visible = false;
    this.modelPivot.add(vrm.scene);
    this.loaded = true;
    this.betaHair.attachToVrm(vrm);
  }

  private startAction(type: ActionMoveType, duration: number): void {
    this.actionType = type;
    this.actionDuration = duration;
    this.actionTimer = duration;
  }

  public triggerSlashAnim(stage: 1 | 2 | 3 = 1): void {
    if (stage === 1) this.startAction('slash1', 0.30);
    else if (stage === 2) this.startAction('slash2', 0.32);
    else this.startAction('slash3', 0.48);
  }

  public triggerMartialAnim(stage: 1 | 2 | 3 | 4 = 1): void {
    if (stage === 1) this.startAction('martial1', 0.26);
    else if (stage === 2) this.startAction('martial2', 0.30);
    else if (stage === 3) this.startAction('martial3', 0.36);
    else this.startAction('martial4', 0.50);
  }

  public triggerPulseAnim(): void {
    this.startAction('pulse', 0.44);
  }

  public triggerVortexAnim(): void {
    this.startAction('vortex', 0.62);
  }

  public triggerStarfallAnim(): void {
    this.startAction('starfall', 0.72);
  }

  public triggerTkAnim(): void {
    this.startAction('tk', 0.36);
  }

  public triggerDashAnim(): void {
    this.startAction('dash', 0.38);
  }

  public triggerFlipAnim(): void {
    this.startAction('flip', 0.54);
  }

  public setSpeakingLevel(level: number): void {
    this.speakMouth = Math.max(0, Math.min(1, level));
  }

  public update(
    dt: number,
    elapsed: number,
    animState: AvatarAnimState,
    walkStyle: WalkStyleId,
    moveSpeedRatio: number,
    swordEquipped: boolean,
    wallPitchRad = 0,
    hairCtx?: BetaHairFrameContext
  ): void {
    // Hovering plumbob
    this.plumbob.rotation.y = elapsed * 2.2;
    this.plumbob.position.y = (animState === 'hoverboard' ? 2.22 : 1.98) + Math.sin(elapsed * 2.8) * 0.05;

    // Powered Super Aura animation
    if (this.auraGroup.visible && this.auraMode !== 'off') {
      this.auraInnerMat.uniforms.uTime.value = elapsed;
      this.auraOuterMat.uniforms.uTime.value = elapsed * 1.12;
      const auraPulse = 1.0 + 0.055 * Math.sin(elapsed * 6.5);
      this.auraGroup.scale.set(auraPulse, 1.0, auraPulse);
      this.auraLight.intensity = 1.05 + 0.30 * Math.sin(elapsed * 7.2);
      this.auraGroundMat.opacity = 0.34 + 0.14 * Math.sin(elapsed * 5.0);
      this.auraRings[0].rotation.z = elapsed * 2.1;
      this.auraRings[1].rotation.z = -elapsed * 2.6;
      for (const sp of this.auraSparks) {
        const p = (sp.phase + elapsed * sp.speed) % 1.0;
        const ang = sp.phase * Math.PI * 2 + elapsed * 2.6;
        const r = sp.radius * (1.0 - p * 0.22);
        sp.mesh.position.set(Math.cos(ang) * r, 0.12 + p * 2.12, Math.sin(ang) * r);
        const sc = Math.sin(p * Math.PI) * 1.25;
        sp.mesh.scale.setScalar(Math.max(0.05, sc));
        sp.mesh.rotation.y = elapsed * 5.0;
      }
    }

    // Hoverboard & Swim ripples
    this.hoverboardGroup.visible = animState === 'hoverboard' || animState === 'grind';
    if (animState === 'swim') {
      this.swimRipple.visible = true;
      const pulse = 1.0 + ((elapsed * 1.4) % 1.0) * 1.15;
      this.swimRipple.scale.set(pulse, pulse, 1);
      (this.swimRipple.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.72 * (1 - ((elapsed * 1.4) % 1.0)));
    } else {
      this.swimRipple.visible = false;
    }

    // Track continuous gait phase, landing cushion, and turning bank rate
    const isMovingGround = animState === 'walk' || animState === 'run';
    const isRun = animState === 'run';
    const blendRate = 1 - Math.exp(-11 * dt);
    this.moveBlend += ((isMovingGround ? 1 : 0) - this.moveBlend) * blendRate;
    this.runBlend += ((isRun ? 1 : 0) - this.runBlend) * (1 - Math.exp(-9 * dt));

    const spd = Math.max(0.18, moveSpeedRatio);
    const gaitFreq =
      animState === 'crawl'
        ? 11.8
        : THREE.MathUtils.lerp(6.8, 11.4, this.runBlend) * (0.76 + 0.34 * spd);
    if (isMovingGround || animState === 'crawl') {
      this.gaitPhase = (this.gaitPhase + dt * gaitFreq) % (Math.PI * 200);
    } else {
      // Gently settle gait phase toward neutral when stopped
      this.gaitPhase += dt * 0.4;
    }

    // Landing shock absorption trigger
    if (animState === 'jump') {
      this.wasAirborne = true;
    } else if (this.wasAirborne) {
      this.wasAirborne = false;
      if (animState === 'idle' || animState === 'walk' || animState === 'run') {
        this.landTimer = 0.22;
      }
    }
    if (this.landTimer > 0) this.landTimer = Math.max(0, this.landTimer - dt);

    // Smooth turn banking from yaw delta
    let yawDiff = this.root.rotation.y - this.prevRootYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.prevRootYaw = this.root.rotation.y;
    const rawTurn = dt > 0.0005 ? THREE.MathUtils.clamp(yawDiff / dt, -5.5, 5.5) : 0;
    this.smoothTurnRate += (rawTurn - this.smoothTurnRate) * (1 - Math.exp(-9 * dt));

    // Advance active action move timer
    if (this.actionTimer > 0) {
      this.actionTimer = Math.max(0, this.actionTimer - dt);
      if (this.actionTimer <= 0) this.actionType = 'none';
    }
    const actActive = this.actionTimer > 0 && this.actionType !== 'none';
    const actP = actActive ? 1 - this.actionTimer / Math.max(0.01, this.actionDuration) : 0;
    const actEnv = Math.sin(actP * Math.PI);
    const actSmooth = actP * actP * (3 - 2 * actP);
    const landEnv = this.landTimer > 0 ? Math.sin((this.landTimer / 0.22) * Math.PI) : 0;

    // Model pivot tilt, height, spin, and bank
    let targetPitch = 0;
    let targetYawPivot = 0;
    let targetRoll = 0;
    let targetY = 0;
    let instantPivotRot = false;

    if (animState === 'crawl') {
      targetPitch = wallPitchRad || -0.32;
      targetY = 0.12;
    } else if (animState === 'swim') {
      targetPitch = 0.95;
      targetY = -0.35 + Math.sin(elapsed * 4.5) * 0.04;
    } else if (animState === 'hoverboard' || animState === 'grind') {
      targetY = 0.14 + Math.sin(elapsed * 3.4) * 0.04;
      targetRoll = THREE.MathUtils.clamp(-this.smoothTurnRate * 0.06, -0.22, 0.22);
    } else if (animState === 'sail') {
      targetY = 0.0;
    } else if (isMovingGround) {
      // Synchronized double-frequency gait bounce: dips on heel-contact/down, rises on passing/flight
      const doubleWave = -Math.cos(this.gaitPhase * 2);
      const bounceAmp = THREE.MathUtils.lerp(0.026, 0.064, this.runBlend) * spd;
      const crouchOffset = walkStyle === 'stealth' ? -0.055 : 0;
      targetY = crouchOffset + (doubleWave * 0.5 + 0.5) * bounceAmp - landEnv * 0.075;
      targetRoll = THREE.MathUtils.clamp(-this.smoothTurnRate * (0.022 + 0.036 * this.runBlend), -0.18, 0.18);
    } else if (animState === 'idle') {
      targetY = -landEnv * 0.085;
    }

    // Dynamic full-body pivot transforms for signature action moves
    if (actActive) {
      if (this.actionType === 'slash3') {
        // 360° spinning cyclone finisher with graceful airborne lift
        targetYawPivot = actSmooth * Math.PI * 2;
        targetY += actEnv * 0.24;
        targetPitch += actEnv * 0.10;
        instantPivotRot = true;
      } else if (this.actionType === 'martial4') {
        // Flying 360° Hurricane Tornado Kick finisher
        targetYawPivot = actSmooth * Math.PI * 2;
        targetY += actEnv * 0.42;
        targetPitch += actEnv * 0.08;
        instantPivotRot = true;
      } else if (this.actionType === 'martial3') {
        // Counter-lean balance tilt during high Mawashi Geri roundhouse kick
        targetRoll += actEnv * 0.16;
        targetY += actEnv * 0.06;
      } else if (this.actionType === 'martial2') {
        // Explosive Rising Dragon Knee hop
        targetY += actEnv * 0.16;
      } else if (this.actionType === 'martial1') {
        // Grounded boxer step-in drop
        targetY -= actEnv * 0.05;
      } else if (this.actionType === 'flip') {
        // Acrobatic 360° tucked forward somersault on double-jump / rail leap
        const flipProg = THREE.MathUtils.smoothstep(actP, 0.04, 0.92);
        targetPitch = flipProg * Math.PI * 2;
        targetY += actEnv * 0.18;
        instantPivotRot = true;
      } else if (this.actionType === 'dash') {
        targetPitch = 0.34 * actEnv;
        targetY += 0.08 * actEnv;
      } else if (this.actionType === 'vortex') {
        targetY += 0.26 * actEnv;
        targetPitch = -0.08 * actEnv;
      } else if (this.actionType === 'starfall') {
        // Rise skyward (0..0.52), then dive into grounded superhero slam (0.52..1.0)
        if (actP < 0.52) {
          const rise = Math.sin((actP / 0.52) * Math.PI * 0.5);
          targetY += rise * 0.54;
          targetPitch = -0.12 * rise;
        } else {
          const slamP = (actP - 0.52) / 0.48;
          const drop = Math.max(0, 1 - slamP * 3.0);
          const kneel = Math.sin(Math.min(1, slamP * 1.25) * Math.PI);
          targetY += drop * 0.54 - kneel * 0.16;
          targetPitch = kneel * 0.14;
        }
      } else if (this.actionType === 'pulse') {
        targetY += actP < 0.3 ? -0.09 * (actP / 0.3) : 0.08 * Math.sin(((actP - 0.3) / 0.7) * Math.PI);
      } else if (this.actionType === 'slash1' || this.actionType === 'slash2') {
        targetY -= actEnv * 0.045;
      }
    }

    if (instantPivotRot) {
      this.modelPivot.rotation.x = targetPitch;
      this.modelPivot.rotation.y = targetYawPivot;
    } else {
      const kPiv = 1 - Math.exp(-15 * dt);
      this.modelPivot.rotation.x += (targetPitch - this.modelPivot.rotation.x) * kPiv;
      // Keep yaw wrap clean after 360° spins
      if (Math.abs(this.modelPivot.rotation.y) > Math.PI * 1.8) {
        this.modelPivot.rotation.y = 0;
      }
      this.modelPivot.rotation.y += (targetYawPivot - this.modelPivot.rotation.y) * kPiv;
    }
    this.modelPivot.rotation.z += (targetRoll - this.modelPivot.rotation.z) * (1 - Math.exp(-12 * dt));
    this.modelPivot.position.y += (targetY - this.modelPivot.position.y) * (1 - Math.exp(-16 * dt));

    const vrm = this.activeVrm;
    if (!vrm) {
      if (this.fallbackGroup.visible) {
        this.fallbackGroup.position.y =
          isMovingGround ? Math.abs(Math.sin(this.gaitPhase)) * 0.05 : 0;
      }
      return;
    }

    const hum = vrm.humanoid;
    if (hum) {
      const boneRate = actActive ? 22 : 14;
      const boneK = 1 - Math.exp(-boneRate * dt);
      const setRot = (
        name: Parameters<typeof hum.getNormalizedBoneNode>[0],
        rx: number,
        ry: number,
        rz: number,
        k = boneK
      ) => {
        const node = hum.getNormalizedBoneNode(name);
        if (!node) return;
        node.rotation.x += (rx - node.rotation.x) * k;
        node.rotation.y += (ry - node.rotation.y) * k;
        node.rotation.z += (rz - node.rotation.z) * k;
      };

      const applyHandFingers = (side: 'left' | 'right', poseId: HandPoseId, subtleBreath: number) => {
        const p = HAND_POSES[poseId];
        const sign = side === 'left' ? 1 : -1;
        const fk = 1 - Math.exp(-18 * dt);
        const fList: Array<['Index' | 'Middle' | 'Ring' | 'Little', number]> = [
          ['Index', p.index + subtleBreath * 0.03],
          ['Middle', p.middle + subtleBreath * 0.035],
          ['Ring', p.ring + subtleBreath * 0.04],
          ['Little', p.little + subtleBreath * 0.045],
        ];
        for (const [fName, baseCurl] of fList) {
          const c = Math.max(0.02, baseCurl);
          setRot(`${side}${fName}Proximal` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0, 0, sign * c * 0.78, fk);
          setRot(`${side}${fName}Intermediate` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0, 0, sign * c * 0.92, fk);
          setRot(`${side}${fName}Distal` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0, 0, sign * c * 0.52, fk);
        }
        const t = Math.max(0.04, p.thumb);
        setRot(`${side}ThumbMetacarpal` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0.16 * t, sign * 0.42 * t, sign * 0.24 * t, fk);
        setRot(`${side}ThumbProximal` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0, sign * 0.24 * t, sign * 0.10 * t, fk);
        setRot(`${side}ThumbDistal` as Parameters<typeof hum.getNormalizedBoneNode>[0], 0, sign * 0.16 * t, 0, fk);
      };

      const styleAmp = walkStyle === 'strut' ? 1.18 : walkStyle === 'stealth' ? 0.74 : 1.0;
      const phase = this.gaitPhase;
      const sw = Math.sin(phase);
      const cw = Math.cos(phase);
      // Slight follow-through phase lag for natural arm & wrist fluidity
      const armSw = Math.sin(phase - 0.26);
      const armCw = Math.cos(phase - 0.26);
      const wristLag = Math.sin(phase - 0.62);
      const breath = Math.sin(elapsed * 1.75);
      const breathLag = Math.sin(elapsed * 1.75 - 0.45);
      const weightShift = Math.sin(elapsed * 0.44);
      const glance = Math.sin(elapsed * 0.62) * 0.07 + Math.sin(elapsed * 0.27) * 0.05;

      // Default anatomically balanced pose (with hip clearance so arms never clip torso)
      let hips: [number, number, number] = [0, 0, 0];
      let spine: [number, number, number] = [-0.02, 0, 0];
      let chest: [number, number, number] = [-0.015, 0, 0];
      let neck: [number, number, number] = [0, 0, 0];
      let headX = 0.01 + breath * 0.02;
      let headY = 0;
      let headZ = 0;
      let lSh: [number, number, number] = [0, 0, 0.025];
      let rSh: [number, number, number] = [0, 0, -0.025];
      let lUArm: [number, number, number] = [0.06, 0.0, 1.24];
      let rUArm: [number, number, number] = [0.06, 0.0, -1.24];
      let lLArm: [number, number, number] = [0, -0.26, -0.03];
      let rLArm: [number, number, number] = [0, 0.26, 0.03];
      let lHand: [number, number, number] = [0.06, -0.06, 0.08];
      let rHand: [number, number, number] = [0.06, 0.06, -0.08];
      let lULeg: [number, number, number] = [0, 0, 0.02];
      let rULeg: [number, number, number] = [0, 0, -0.02];
      let lLLeg: [number, number, number] = [-0.04, 0, 0];
      let rLLeg: [number, number, number] = [-0.04, 0, 0];
      let lFoot: [number, number, number] = [0.02, 0, 0];
      let rFoot: [number, number, number] = [0.02, 0, 0];
      let lHandPose: HandPoseId = 'relaxed';
      let rHandPose: HandPoseId = 'relaxed';

      if (animState === 'idle') {
        // Contrapposto natural standing reference: soft weight shift, unlocked knee, layered breathing
        const ws = 0.55 + 0.45 * weightShift; // subtly favors left-planted athletic stance
        const stealth = walkStyle === 'stealth';
        hips = [stealth ? -0.06 : 0.01, 0.055 * ws, 0.038 * ws];
        spine = [
          breath * 0.018 + (stealth ? -0.15 : -0.015),
          -0.04 * ws,
          -0.028 * ws,
        ];
        chest = [-0.012 - breath * 0.028, -0.03 * ws, -0.018 * ws];
        neck = [breath * 0.012, glance * 0.42, -0.014 * ws];
        headX = 0.015 + breath * 0.018;
        headY = glance * 0.72;
        headZ = Math.sin(elapsed * 0.35) * 0.032;

        lSh = [0, 0.02, 0.032 - breath * 0.026];
        rSh = [0, -0.02, -0.032 + breath * 0.026];
        lUArm = [0.05 + breathLag * 0.022, -0.03, 1.34 - breath * 0.018];
        rUArm = [0.07 + breathLag * 0.020, 0.03, -1.34 + breath * 0.018];
        lLArm = [0, -0.26 - breathLag * 0.032, -0.02];
        rLArm = [0, 0.28 + breathLag * 0.032, 0.02];
        lHand = [0.06 + breathLag * 0.03, -0.04, 0.12 + breathLag * 0.03];
        rHand = [0.06 + breathLag * 0.03, 0.04, -0.12 - breathLag * 0.03];

        // Planted left leg, softly unlocked right knee & angled foot
        lULeg = [stealth ? 0.24 : 0.02, 0.05, 0.045];
        rULeg = [stealth ? 0.16 : 0.09, -0.11, -0.055];
        lLLeg = [stealth ? -0.34 : -0.04, 0, 0];
        rLLeg = [stealth ? -0.30 : -0.13, 0, 0];
        lFoot = [stealth ? 0.10 : 0.02, 0.04, 0];
        rFoot = [stealth ? 0.12 : 0.05, -0.08, 0];

        if (stealth) {
          lHandPose = 'stealth';
          rHandPose = 'stealth';
        }
      } else if (isMovingGround) {
        // Biomechanical 4-stage gait blended seamlessly between Walk & Athletic Anime Sprint
        const rb = this.runBlend;
        const walkLeg = 0.56 * spd * styleAmp;
        const runLeg = 1.04 * spd;
        const legSwing = THREE.MathUtils.lerp(walkLeg, runLeg, rb);

        // Forward drive lean + turn gaze lead
        const leanFwd = THREE.MathUtils.lerp(
          walkStyle === 'stealth' ? -0.22 : -0.06,
          -0.23,
          rb
        );
        const hipYawAmp = THREE.MathUtils.lerp(walkStyle === 'strut' ? 0.115 : 0.068, 0.11, rb);
        const hipRollAmp = THREE.MathUtils.lerp(walkStyle === 'strut' ? 0.065 : 0.036, 0.042, rb);
        const turnYawLead = THREE.MathUtils.clamp(this.smoothTurnRate * 0.075, -0.26, 0.26);

        hips = [
          -0.04 * rb,
          sw * hipYawAmp,
          cw * hipRollAmp,
        ];
        spine = [
          leanFwd + Math.sin(phase * 2) * 0.025 * rb,
          -sw * hipYawAmp * 1.15,
          -cw * hipRollAmp * 0.55,
        ];
        chest = [
          -0.02 - 0.05 * rb,
          -sw * hipYawAmp * 1.25 + turnYawLead * 0.35,
          cw * hipRollAmp * 0.35,
        ];
        neck = [-leanFwd * 0.48, sw * 0.045 + turnYawLead * 0.4, 0];
        headX = -leanFwd * 0.42 + Math.sin(phase * 2) * 0.018;
        headY = sw * 0.03 + turnYawLead * 0.72;
        headZ = -turnYawLead * 0.14;

        // Clavicle shoulder counter-drive
        lSh = [0, -armSw * (0.07 + 0.08 * rb), 0.025 + armSw * 0.03];
        rSh = [0, -armSw * (0.07 + 0.08 * rb), -0.025 + armSw * 0.03];

        // Leg kinematics: crisp heel-strike extension, down cushion, high passing knee fold
        const lKneeLift = Math.max(0, cw);
        const rKneeLift = Math.max(0, -cw);
        const lDownCushion = Math.max(0, sw) * 0.16;
        const rDownCushion = Math.max(0, -sw) * 0.16;
        const kneeBase = THREE.MathUtils.lerp(walkStyle === 'stealth' ? 0.24 : 0.09, 0.16, rb);
        const kneePeak = THREE.MathUtils.lerp(0.84, 1.32, rb);

        lULeg = [sw * legSwing + 0.12 * rb, 0.02, 0.025 + 0.015 * rb];
        rULeg = [-sw * legSwing + 0.12 * rb, -0.02, -(0.025 + 0.015 * rb)];
        lLLeg = [-(kneeBase + lKneeLift * kneePeak + lDownCushion), 0, 0];
        rLLeg = [-(kneeBase + rKneeLift * kneePeak + rDownCushion), 0, 0];

        // Ankle heel-strike dorsiflexion (-X) -> toe-off push (+X)
        lFoot = [-sw * (0.24 + 0.12 * rb) - Math.max(0, -cw) * 0.22 + lKneeLift * 0.26, 0, 0];
        rFoot = [sw * (0.24 + 0.12 * rb) - Math.max(0, cw) * 0.22 + rKneeLift * 0.26, 0, 0];

        // Arm & Elbow kinematics: relaxed trailing walk swing vs athletic 85° pumping sprint arms!
        const walkArmAmp = legSwing * 0.68;
        const runArmAmp = 0.88 * spd;
        const armAmp = THREE.MathUtils.lerp(walkArmAmp, runArmAmp, rb);
        const armOutZ = THREE.MathUtils.lerp(1.24, 1.15, rb);
        const armFwdBias = THREE.MathUtils.lerp(0.08, 0.24, rb);

        lUArm = [armFwdBias - armSw * armAmp, -0.04 - 0.12 * rb + Math.max(0, -armSw) * 0.14 * rb, armOutZ];
        rUArm = [armFwdBias + armSw * armAmp, 0.04 + 0.12 * rb - Math.max(0, armSw) * 0.14 * rb, -armOutZ];

        const lElbowWalk = 0.26 + Math.max(0, -armSw) * 0.34;
        const rElbowWalk = 0.26 + Math.max(0, armSw) * 0.34;
        const lElbowRun = 1.06 + Math.max(0, -armSw) * 0.42 + Math.max(0, armCw) * 0.12;
        const rElbowRun = 1.06 + Math.max(0, armSw) * 0.42 + Math.max(0, -armCw) * 0.12;
        lLArm = [0, -THREE.MathUtils.lerp(lElbowWalk, lElbowRun, rb), -0.03];
        rLArm = [0, THREE.MathUtils.lerp(rElbowWalk, rElbowRun, rb), 0.03];

        // Flowing delayed wrist wave + dynamic hand poses
        const wristWave = THREE.MathUtils.lerp(0.14, 0.08, rb);
        lHand = [0.06 + 0.14 * rb, -0.06 - wristLag * wristWave, 0.10 + wristLag * wristWave * 0.6];
        rHand = [0.06 + 0.14 * rb, 0.06 - wristLag * wristWave, -0.10 + wristLag * wristWave * 0.6];

        if (rb > 0.45) {
          lHandPose = 'run';
          rHandPose = 'run';
        } else if (walkStyle === 'stealth') {
          lHandPose = 'stealth';
          rHandPose = 'stealth';
        }
      } else if (animState === 'jump') {
        // Velocity-reactive airborne arc (rising tuck vs descending landing reach)
        const vy = hairCtx?.velocityY ?? 0;
        const rise = THREE.MathUtils.clamp(vy / 8.0, -1, 1);
        spine = [-0.08 - rise * 0.06, 0, 0];
        chest = [-0.04, 0, 0];
        headX = -0.05 + rise * 0.06;
        lULeg = [0.46 + rise * 0.26, 0.04, 0.07];
        rULeg = [-0.14 + rise * 0.16, -0.04, -0.07];
        lLLeg = [-(0.72 + rise * 0.34), 0, 0];
        rLLeg = [-(0.32 + rise * 0.20), 0, 0];
        lFoot = [0.22 - rise * 0.18, 0, 0];
        rFoot = [0.28 - rise * 0.12, 0, 0];
        lUArm = [0.42 + rise * 0.34, -0.12, 0.92 - rise * 0.14];
        rUArm = [0.42 + rise * 0.34, 0.12, -(0.92 - rise * 0.14)];
        lLArm = [0, -0.44, -0.04];
        rLArm = [0, 0.44, 0.04];
        lHand = [0.05, -0.12, 0.14];
        rHand = [0.05, 0.12, -0.14];
        lHandPose = 'openSplay';
        rHandPose = 'openSplay';
      } else if (animState === 'swim') {
        const stroke = elapsed * 4.5;
        lUArm = [1.25 + Math.sin(stroke) * 0.65, 0, 1.05];
        rUArm = [1.25 - Math.sin(stroke) * 0.65, 0, -1.05];
        lLArm = [0, -0.35, 0];
        rLArm = [0, 0.35, 0];
        lULeg = [Math.sin(stroke * 1.5) * 0.42, 0, 0];
        rULeg = [-Math.sin(stroke * 1.5) * 0.42, 0, 0];
        lLLeg = [-0.18, 0, 0];
        rLLeg = [-0.18, 0, 0];
        headX = 0.55;
        lHandPose = 'openSplay';
        rHandPose = 'openSplay';
      } else if (animState === 'crawl') {
        lUArm = [1.15 + sw * 0.55, 0, 0.85];
        rUArm = [1.15 - sw * 0.55, 0, -0.85];
        lLArm = [0, -0.38, 0];
        rLArm = [0, 0.38, 0];
        lULeg = [0.5 - sw * 0.5, 0, 0.14];
        rULeg = [0.5 + sw * 0.5, 0, -0.14];
        lLLeg = [-0.72, 0, 0];
        rLLeg = [-0.72, 0, 0];
        headX = 0.45;
        lHandPose = 'openSplay';
        rHandPose = 'openSplay';
      } else if (animState === 'hoverboard' || animState === 'grind') {
        const surfSway = Math.sin(elapsed * 3.1) * 0.08;
        hips = [-0.04, -0.44, surfSway * 0.5];
        spine = [-0.12, 0.18, -surfSway * 0.4];
        chest = [-0.04, 0.16, 0];
        headY = 0.24;
        lULeg = [0.28, 0.08, 0.10];
        rULeg = [-0.16, -0.08, -0.10];
        lLLeg = [-0.42, 0, 0];
        rLLeg = [-0.34, 0, 0];
        lUArm = [0.18 + surfSway, 0.15, 0.72];
        rUArm = [-0.14 - surfSway, -0.15, -0.72];
        lLArm = [0, -0.38, 0];
        rLArm = [0, 0.38, 0];
        lHand = [0.08, -0.12, 0.18];
        rHand = [0.08, 0.12, -0.18];
        lHandPose = 'openSplay';
        rHandPose = 'openSplay';
      } else if (animState === 'sail') {
        spine = [-0.04, 0, 0];
        lUArm = [0.58, -0.12, 1.08];
        rUArm = [0.58, 0.12, -1.08];
        lLArm = [0, -0.48, 0];
        rLArm = [0, 0.48, 0];
        lHandPose = 'fist';
        rHandPose = 'fist';
      }

      // Apply landing impact cushion cleanly across knees & torso
      if (landEnv > 0.01 && !actActive) {
        spine[0] -= landEnv * 0.14;
        lULeg[0] += landEnv * 0.34;
        rULeg[0] += landEnv * 0.34;
        lLLeg[0] -= landEnv * 0.62;
        rLLeg[0] -= landEnv * 0.62;
        lUArm[2] -= landEnv * 0.22;
        rUArm[2] += landEnv * 0.22;
      }

      // Martial psychic sword-conductor idle poise when blades are drawn
      if (swordEquipped && animState === 'idle' && !actActive) {
        hips = [-0.03, -0.16, 0.02];
        spine = [-0.04, 0.10, 0];
        chest = [-0.02, 0.08, 0];
        headY = 0.08 + glance * 0.4;
        lULeg = [0.14, 0.08, 0.09];
        rULeg = [-0.10, -0.14, -0.09];
        lLLeg = [-0.22, 0, 0];
        rLLeg = [-0.16, 0, 0];
        lUArm = [0.64 + breath * 0.025, 0.34, 1.14];
        lLArm = [0, -0.96 - breath * 0.025, -0.06];
        lHand = [0.22, -0.12, 0.24];
        rUArm = [0.14 + breath * 0.02, -0.05, -1.30];
        rLArm = [0, 0.38 + breath * 0.02, 0.03];
        rHand = [0.10, 0.08, -0.14];
        lHandPose = 'swordSeal';
        rHandPose = 'relaxed';
      }

      // ---- Signature Full-Body Action Moves ----
      if (actActive) {
        const sweep = 1 - Math.pow(1 - actP, 3);
        if (this.actionType === 'slash1') {
          // Stage 1: Explosive Diagonal Iaido Slash + Forward Lunge
          hips = [-0.05, 0.28 - sweep * 0.64, 0];
          spine = [spine[0] - actEnv * 0.16, 0.24 - sweep * 0.56, 0];
          chest = [chest[0] - actEnv * 0.06, 0.22 - sweep * 0.46, 0];
          rSh = [0, 0.12 - sweep * 0.26, -0.04];
          rUArm = [0.52 + actEnv * 0.92, 0.68 - sweep * 1.56, -0.96 + actEnv * 0.16];
          rLArm = [0, 0.24 + actEnv * 0.18, 0.04];
          rHand = [0.22, 0.18 - sweep * 0.42, -0.18];
          lUArm = [0.26, -0.35 + sweep * 0.25, 1.04];
          lLArm = [0, -0.68, -0.05];
          if (!isMovingGround) {
            lULeg = [0.34 * actEnv, 0.06, 0.10];
            rULeg = [-0.24 * actEnv, -0.08, -0.10];
            lLLeg = [-0.46 * actEnv - 0.12, 0, 0];
            rLLeg = [-0.28 * actEnv - 0.08, 0, 0];
          }
          rHandPose = 'swordSeal';
          lHandPose = 'fist';
        } else if (this.actionType === 'slash2') {
          // Stage 2: Reverse Crescent Whip + Psychic Left Counter-Sweep
          hips = [-0.05, -0.26 + sweep * 0.62, 0];
          spine = [spine[0] - actEnv * 0.16, -0.24 + sweep * 0.54, 0];
          chest = [chest[0] - actEnv * 0.06, -0.20 + sweep * 0.44, 0];
          rUArm = [0.55 + actEnv * 0.88, -0.82 + sweep * 1.58, -1.00 + actEnv * 0.18];
          rLArm = [0, 0.32, 0.04];
          rHand = [0.16, -0.24 + sweep * 0.48, -0.14];
          lUArm = [0.46 + actEnv * 0.56, -0.35 + sweep * 0.62, 0.96];
          lLArm = [0, -0.44, -0.04];
          lHand = [0.18, -0.12, 0.24];
          if (!isMovingGround) {
            rULeg = [0.32 * actEnv, -0.08, -0.10];
            lULeg = [-0.22 * actEnv, 0.08, 0.10];
            rLLeg = [-0.42 * actEnv - 0.12, 0, 0];
            lLLeg = [-0.26 * actEnv - 0.08, 0, 0];
          }
          rHandPose = 'swordSeal';
          lHandPose = 'openSplay';
        } else if (this.actionType === 'slash3') {
          // Stage 3: 360° Spinning Cyclone Tornado Finisher (athletic bent elbows, zero T-pose stiffness)
          hips = [-0.08, 0, 0];
          spine = [-0.18 * actEnv, 0, 0];
          chest = [-0.10 * actEnv, 0, 0];
          rUArm = [0.76 + actEnv * 0.34, 0.28 - sweep * 0.72, -0.78];
          lUArm = [0.76 + actEnv * 0.34, -0.28 + sweep * 0.72, 0.78];
          rLArm = [0, 0.48 + actEnv * 0.16, 0.05];
          lLArm = [0, -(0.48 + actEnv * 0.16), -0.05];
          rHand = [0.16, 0.14, -0.18];
          lHand = [0.16, -0.14, 0.18];
          lULeg = [0.52 * actEnv, 0.06, 0.12];
          rULeg = [-0.22 * actEnv, -0.06, -0.12];
          lLLeg = [-0.78 * actEnv, 0, 0];
          rLLeg = [-0.36 * actEnv, 0, 0];
          lHandPose = 'swordSeal';
          rHandPose = 'swordSeal';
        } else if (this.actionType === 'martial1') {
          // Stage 1: Explosive Flash Jab-Cross (right straight punch + tight left cheek guard)
          hips = [-0.04, 0.28 - sweep * 0.62, 0];
          spine = [-0.12 * actEnv, 0.22 - sweep * 0.54, 0];
          chest = [-0.06 * actEnv, 0.18 - sweep * 0.44, 0];
          rSh = [0, 0.10 - sweep * 0.24, -0.04];
          rUArm = [1.34 * actEnv + 0.18, 0.16 - sweep * 0.26, -1.04];
          rLArm = [0, 0.26 + (1 - actEnv) * 0.52, 0.03];
          rHand = [0.06, 0.04, -0.08];
          lUArm = [0.64, -0.14, 1.06];
          lLArm = [0, -1.06, -0.05];
          lHand = [0.08, -0.06, 0.10];
          if (!isMovingGround) {
            lULeg = [0.36 * actEnv, 0.08, 0.10];
            rULeg = [-0.26 * actEnv, -0.10, -0.10];
            lLLeg = [-0.46 * actEnv - 0.12, 0, 0];
            rLLeg = [-0.30 * actEnv - 0.10, 0, 0];
          }
          rHandPose = 'fist';
          lHandPose = 'fist';
        } else if (this.actionType === 'martial2') {
          // Stage 2: Rising Dragon Knee & Diagonal Left Elbow Uppercut
          hips = [-0.06, -0.24 + sweep * 0.46, -0.06 * actEnv];
          spine = [-0.14 * actEnv, -0.18 + sweep * 0.36, 0.06 * actEnv];
          chest = [-0.08 * actEnv, -0.14 + sweep * 0.28, 0.04 * actEnv];
          lSh = [0, -0.06, 0.06 * actEnv];
          lUArm = [1.22 * actEnv + 0.18, -0.16, 0.90];
          lLArm = [0, -1.26, -0.06];
          lHand = [0.08, -0.06, 0.10];
          rUArm = [-0.38 * actEnv + 0.12, 0.12, -1.04];
          rLArm = [0, 0.68, 0.04];
          rHand = [0.08, 0.06, -0.10];
          rULeg = [1.28 * actEnv + 0.10, -0.06, -0.08];
          rLLeg = [-1.52 * actEnv - 0.14, 0, 0];
          rFoot = [0.38 * actEnv, 0, 0];
          lULeg = [-0.14 * actEnv, 0.06, 0.08];
          lLLeg = [-0.24 * actEnv - 0.06, 0, 0];
          lHandPose = 'fist';
          rHandPose = 'fist';
        } else if (this.actionType === 'martial3') {
          // Stage 3: High Snap Roundhouse Whip Kick (Mawashi Geri) with authentic chamber-to-snap leg
          const snap = THREE.MathUtils.smoothstep(actP, 0.22, 0.62) * (1 - THREE.MathUtils.smoothstep(actP, 0.68, 0.96));
          hips = [-0.06, -0.62 * actEnv, 0.26 * actEnv];
          spine = [-0.05, 0.28 * actEnv, -0.18 * actEnv];
          chest = [-0.03, 0.22 * actEnv, -0.12 * actEnv];
          headY = 0.28 * actEnv;
          lUArm = [0.68 * actEnv + 0.14, -0.14, 0.98];
          lLArm = [0, -1.04, -0.05];
          rUArm = [0.54 * actEnv + 0.14, 0.14, -0.98];
          rLArm = [0, 0.94, 0.05];
          lHand = [0.08, -0.06, 0.10];
          rHand = [0.08, 0.06, -0.10];
          // Planted left pivot leg + whipping right roundhouse leg (chambered bend -> crisp snap)
          lULeg = [-0.08 * actEnv, 0.18 * actEnv, 0.08];
          lLLeg = [-0.18 * actEnv - 0.05, 0, 0];
          rULeg = [1.34 * actEnv + 0.08, -0.22 * actEnv, -0.44 * actEnv];
          rLLeg = [-(1.18 * actEnv * (1 - snap * 0.80) + 0.14), 0, 0];
          rFoot = [0.42 * snap, 0, 0];
          lHandPose = 'fist';
          rHandPose = 'openSplay';
        } else if (this.actionType === 'martial4') {
          // Stage 4: Flying 360° Hurricane Tornado Kick Finisher
          const kickPeak = Math.sin(Math.min(1, actP * 1.15) * Math.PI);
          hips = [-0.08, 0.16 * actEnv, 0.16 * actEnv];
          spine = [-0.14 * actEnv, -0.12 * actEnv, -0.10 * actEnv];
          chest = [-0.06 * actEnv, -0.08 * actEnv, -0.06 * actEnv];
          lUArm = [0.76 * actEnv + 0.14, -0.18, 0.84];
          lLArm = [0, -0.96, -0.05];
          rUArm = [0.64 * actEnv + 0.14, 0.18, -0.84];
          rLArm = [0, 0.88, 0.05];
          lHand = [0.08, -0.06, 0.10];
          rHand = [0.08, 0.06, -0.10];
          // Tucked airborne left balance knee + extended high spinning right tornado kick
          lULeg = [0.92 * actEnv + 0.10, 0.06, 0.10];
          lLLeg = [-1.26 * actEnv - 0.10, 0, 0];
          rULeg = [1.38 * kickPeak + 0.10, -0.18 * kickPeak, -0.32 * kickPeak];
          rLLeg = [-(0.28 * kickPeak + 0.16 * (1 - kickPeak)), 0, 0];
          rFoot = [0.44 * kickPeak, 0, 0];
          lHandPose = 'fist';
          rHandPose = 'fist';
        } else if (this.actionType === 'flip') {
          // Acrobatic tucked forward somersault
          const tuck = Math.sin(actP * Math.PI);
          spine = [-0.42 * tuck, 0, 0];
          chest = [-0.26 * tuck, 0, 0];
          headX = -0.32 * tuck;
          lULeg = [1.22 * tuck + 0.15, 0.04, 0.08];
          rULeg = [1.14 * tuck + 0.15, -0.04, -0.08];
          lLLeg = [-1.52 * tuck - 0.15, 0, 0];
          rLLeg = [-1.46 * tuck - 0.15, 0, 0];
          lUArm = [0.68 * tuck, -0.22, 0.88];
          rUArm = [0.68 * tuck, 0.22, -0.88];
          lLArm = [0, -1.12 * tuck, 0];
          rLArm = [0, 1.12 * tuck, 0];
          lHandPose = 'fist';
          rHandPose = 'fist';
        } else if (this.actionType === 'dash') {
          // Sleek parkour Aero-Dash / Web-Zip surge
          hips = [-0.10, -0.22 * actEnv, 0];
          spine = [-0.24 * actEnv, 0.16 * actEnv, 0];
          chest = [-0.12 * actEnv, 0.12 * actEnv, 0];
          headX = 0.26 * actEnv;
          rUArm = [1.42 * actEnv + 0.12, 0.10, -1.04];
          rLArm = [0, 0.18, 0];
          rHand = [0.22, 0.10, -0.22];
          lUArm = [-0.62 * actEnv, -0.18, 0.92];
          lLArm = [0, -0.52, 0];
          lULeg = [0.64 * actEnv, 0.04, 0.06];
          lLLeg = [-0.96 * actEnv, 0, 0];
          rULeg = [-0.52 * actEnv, -0.04, -0.06];
          rLLeg = [-0.42 * actEnv, 0, 0];
          rHandPose = 'openSplay';
          lHandPose = 'run';
        } else if (this.actionType === 'pulse') {
          // Coiled gather -> explosive radial shockwave burst
          if (actP < 0.30) {
            const c = actP / 0.30;
            spine = [-0.22 * c, 0, 0];
            lUArm = [0.75 * c, 0.55 * c, 1.05];
            rUArm = [0.75 * c, -0.55 * c, -1.05];
            lLArm = [0, -1.15 * c, 0];
            rLArm = [0, 1.15 * c, 0];
            lHandPose = 'fist';
            rHandPose = 'fist';
          } else {
            const b = Math.sin(((actP - 0.30) / 0.70) * Math.PI);
            spine = [0.16 * b, 0, 0];
            chest = [0.14 * b, 0, 0];
            headX = 0.10 * b;
            lUArm = [0.45 * b + 0.18, -0.45 * b, 0.42 + (1 - b) * 0.72];
            rUArm = [0.45 * b + 0.18, 0.45 * b, -(0.42 + (1 - b) * 0.72)];
            lLArm = [0, -0.24, 0];
            rLArm = [0, 0.24, 0];
            lHand = [0.35 * b, -0.22 * b, 0.38 * b];
            rHand = [0.35 * b, 0.22 * b, -0.38 * b];
            lHandPose = 'openSplay';
            rHandPose = 'openSplay';
          }
        } else if (this.actionType === 'vortex') {
          // Levitating psychic conductor opening wide into gravity singularity
          const open = THREE.MathUtils.smoothstep(actP, 0.24, 0.72);
          spine = [0.10 * open - 0.12 * (1 - open), 0, 0];
          chest = [0.08 * open, 0, 0];
          headX = 0.12 * actEnv;
          lUArm = [0.95 + 0.22 * open, 0.55 * (1 - open) - 0.52 * open, 1.02 - 0.48 * open];
          rUArm = [0.95 + 0.22 * open, -0.55 * (1 - open) + 0.52 * open, -(1.02 - 0.48 * open)];
          lLArm = [0, -0.82 * (1 - open) - 0.22 * open, 0];
          rLArm = [0, 0.82 * (1 - open) + 0.22 * open, 0];
          lHand = [0.42 * open, -0.25 * open, 0.45 * open];
          rHand = [0.42 * open, 0.25 * open, -0.45 * open];
          lULeg = [0.22 * actEnv, 0.04, 0.08];
          rULeg = [-0.08 * actEnv, -0.04, -0.08];
          lLLeg = [-0.42 * actEnv, 0, 0];
          rLLeg = [-0.26 * actEnv, 0, 0];
          lHandPose = 'openSplay';
          rHandPose = 'openSplay';
        } else if (this.actionType === 'starfall') {
          // Skyward summon -> superhero three-point ground slam!
          if (actP < 0.50) {
            const rise = THREE.MathUtils.smoothstep(actP, 0, 0.45);
            spine = [0.16 * rise, 0, 0];
            chest = [0.12 * rise, 0, 0];
            headX = 0.24 * rise;
            lUArm = [2.05 * rise + 0.2, -0.15, 0.62];
            rUArm = [2.05 * rise + 0.2, 0.15, -0.62];
            lLArm = [0, -0.28, 0];
            rLArm = [0, 0.28, 0];
            lULeg = [0.35 * rise, 0, 0.08];
            rULeg = [-0.15 * rise, 0, -0.08];
            lLLeg = [-0.55 * rise, 0, 0];
            rLLeg = [-0.28 * rise, 0, 0];
            lHandPose = 'openSplay';
            rHandPose = 'openSplay';
          } else {
            const slam = Math.sin(Math.min(1, ((actP - 0.50) / 0.50) * 1.15) * Math.PI);
            hips = [-0.14 * slam, 0.22 * slam, 0];
            spine = [-0.46 * slam, -0.16 * slam, 0];
            chest = [-0.24 * slam, -0.12 * slam, 0];
            headX = 0.36 * slam;
            rUArm = [1.24 * slam + 0.1, 0.18 * slam, -0.96];
            rLArm = [0, 0.22, 0];
            lUArm = [-0.48 * slam, -0.25 * slam, 0.62];
            lLArm = [0, -0.45, 0];
            lULeg = [0.95 * slam, 0.10, 0.14];
            lLLeg = [-1.18 * slam, 0, 0];
            rULeg = [-0.42 * slam, -0.08, -0.10];
            rLLeg = [-1.05 * slam, 0, 0];
            rHandPose = 'fist';
            lHandPose = 'openSplay';
          }
        } else if (this.actionType === 'tk') {
          // Sharp anime telekinetic open-palm force thrust
          hips = [-0.04, -0.26 * actEnv, 0];
          spine = [-0.12 * actEnv, 0.24 * actEnv, 0];
          chest = [-0.06 * actEnv, 0.18 * actEnv, 0];
          rUArm = [1.34 * actEnv + 0.16, 0.12, -1.08];
          rLArm = [0, 0.14, 0];
          rHand = [0.22, 0.08, -0.48 * actEnv];
          lUArm = [0.22, -0.22, 1.10];
          lLArm = [0, -0.68, 0];
          rHandPose = 'openSplay';
          lHandPose = 'swordSeal';
        }
      }

      setRot('hips', hips[0], hips[1], hips[2]);
      setRot('spine', spine[0], spine[1], spine[2]);
      setRot('chest', chest[0], chest[1], chest[2]);
      setRot('neck', neck[0], neck[1], neck[2]);
      setRot('head', headX, headY, headZ);
      setRot('leftShoulder', lSh[0], lSh[1], lSh[2]);
      setRot('rightShoulder', rSh[0], rSh[1], rSh[2]);
      setRot('leftUpperArm', lUArm[0], lUArm[1], lUArm[2]);
      setRot('rightUpperArm', rUArm[0], rUArm[1], rUArm[2]);
      setRot('leftLowerArm', lLArm[0], lLArm[1], lLArm[2]);
      setRot('rightLowerArm', rLArm[0], rLArm[1], rLArm[2]);
      setRot('leftHand', lHand[0], lHand[1], lHand[2]);
      setRot('rightHand', rHand[0], rHand[1], rHand[2]);
      setRot('leftUpperLeg', lULeg[0], lULeg[1], lULeg[2]);
      setRot('rightUpperLeg', rULeg[0], rULeg[1], rULeg[2]);
      setRot('leftLowerLeg', lLLeg[0], lLLeg[1], lLLeg[2]);
      setRot('rightLowerLeg', rLLeg[0], rLLeg[1], rLLeg[2]);
      setRot('leftFoot', lFoot[0], lFoot[1], lFoot[2]);
      setRot('rightFoot', rFoot[0], rFoot[1], rFoot[2]);

      applyHandFingers('left', lHandPose, breath);
      applyHandFingers('right', rHandPose, breath);
    }

    // Auto-blink + AI TTS lip-sync
    this.blinkTimer -= dt;
    let blinkVal = 0;
    if (this.blinkTimer <= 0) {
      if (this.blinkTimer > -0.13) {
        blinkVal = 1;
      } else {
        this.blinkTimer = 2.6 + Math.random() * 2.8;
      }
    }
    if (vrm.expressionManager) {
      vrm.expressionManager.setValue('blink', blinkVal);
      vrm.expressionManager.setValue('aa', this.speakMouth);
    }

    vrm.update(dt);
    this.betaHair.update(dt, hairCtx);
  }
}
