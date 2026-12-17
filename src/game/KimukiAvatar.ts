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

  private slashTimer = 0;
  private slashStage: 1 | 2 | 3 = 1;
  private pulseTimer = 0;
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

  public triggerSlashAnim(stage: 1 | 2 | 3 = 1): void {
    this.slashStage = stage;
    this.slashTimer = stage === 3 ? 0.38 : 0.28;
  }

  public triggerPulseAnim(): void {
    this.pulseTimer = 0.36;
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

    // Model pivot tilt/height for board, crawl, swim + subtle fluid step bounce
    let targetPitch = 0;
    let targetY = 0;
    if (animState === 'crawl') {
      targetPitch = wallPitchRad || -0.32;
      targetY = 0.12;
    } else if (animState === 'swim') {
      targetPitch = 0.95;
      targetY = -0.35 + Math.sin(elapsed * 4.5) * 0.04;
    } else if (animState === 'hoverboard' || animState === 'grind') {
      targetY = 0.14 + Math.sin(elapsed * 3.4) * 0.04;
    } else if (animState === 'sail') {
      targetY = 0.0;
    } else if (animState === 'walk' || animState === 'run') {
      const freq = animState === 'run' ? 11.5 : 7.5;
      targetY = Math.abs(Math.sin(elapsed * freq)) * (animState === 'run' ? 0.055 : 0.028);
    }
    this.modelPivot.rotation.x += (targetPitch - this.modelPivot.rotation.x) * Math.min(1, dt * 12);
    this.modelPivot.position.y += (targetY - this.modelPivot.position.y) * Math.min(1, dt * 14);

    if (this.slashTimer > 0) this.slashTimer = Math.max(0, this.slashTimer - dt);
    if (this.pulseTimer > 0) this.pulseTimer = Math.max(0, this.pulseTimer - dt);

    const vrm = this.activeVrm;
    if (!vrm) {
      if (this.fallbackGroup.visible) {
        this.fallbackGroup.position.y =
          animState === 'walk' || animState === 'run' ? Math.abs(Math.sin(elapsed * 10)) * 0.05 : 0;
      }
      return;
    }

    const hum = vrm.humanoid;
    if (hum) {
      const setRot = (
        name:
          | 'hips'
          | 'spine'
          | 'chest'
          | 'neck'
          | 'head'
          | 'leftShoulder'
          | 'rightShoulder'
          | 'leftUpperArm'
          | 'rightUpperArm'
          | 'leftLowerArm'
          | 'rightLowerArm'
          | 'leftUpperLeg'
          | 'rightUpperLeg'
          | 'leftLowerLeg'
          | 'rightLowerLeg'
          | 'leftFoot'
          | 'rightFoot',
        rx: number,
        ry: number,
        rz: number
      ) => {
        const node = hum.getNormalizedBoneNode(name);
        if (!node) return;
        const k = 1 - Math.exp(-15 * dt);
        node.rotation.x += (rx - node.rotation.x) * k;
        node.rotation.y += (ry - node.rotation.y) * k;
        node.rotation.z += (rz - node.rotation.z) * k;
      };

      const styleAmp = walkStyle === 'strut' ? 1.2 : walkStyle === 'stealth' ? 0.72 : 1.0;
      const spd = Math.max(0.2, moveSpeedRatio);
      const cycle = elapsed * (animState === 'run' ? 11.5 : animState === 'crawl' ? 13.0 : 7.5);
      const sw = Math.sin(cycle);
      const cw = Math.cos(cycle);
      const breath = Math.sin(elapsed * 1.85);
      const idleSway = Math.sin(elapsed * 0.85);

      // Default relaxed natural pose (VRM0 + rotateVRM0: ±1.30 upperArm z hangs naturally at sides)
      let hips: [number, number, number] = [0, 0, 0];
      let spine: [number, number, number] = [-0.015, 0, 0];
      let chest: [number, number, number] = [-0.015, 0, 0];
      let neck: [number, number, number] = [0, 0, 0];
      let headX = 0.01 + Math.sin(elapsed * 1.4) * 0.025;
      let headY = 0;
      let lSh: [number, number, number] = [0, 0, 0.025];
      let rSh: [number, number, number] = [0, 0, -0.025];
      let lUArm: [number, number, number] = [0.08, 0.0, 1.30];
      let rUArm: [number, number, number] = [0.08, 0.0, -1.30];
      let lLArm: [number, number, number] = [0, -0.22, -0.03];
      let rLArm: [number, number, number] = [0, 0.22, 0.03];
      let lULeg: [number, number, number] = [0, 0, 0];
      let rULeg: [number, number, number] = [0, 0, 0];
      let lLLeg: [number, number, number] = [0, 0, 0];
      let rLLeg: [number, number, number] = [0, 0, 0];
      let lFoot: [number, number, number] = [0, 0, 0];
      let rFoot: [number, number, number] = [0, 0, 0];

      if (animState === 'idle') {
        hips = [0, idleSway * 0.048, idleSway * 0.032];
        spine = [
          breath * 0.016 + (walkStyle === 'stealth' ? -0.14 : -0.015),
          -idleSway * 0.032,
          -idleSway * 0.022,
        ];
        chest = [-0.015 - breath * 0.024, -idleSway * 0.022, -idleSway * 0.012];
        neck = [breath * 0.01, Math.sin(elapsed * 0.65) * 0.025, 0];
        headY = Math.sin(elapsed * 0.65) * 0.045;
        lSh = [0, 0, 0.032 - breath * 0.028];
        rSh = [0, 0, -0.032 + breath * 0.028];
        lUArm = [0.09 + breath * 0.022, 0, 1.30 - breath * 0.016];
        rUArm = [0.09 + breath * 0.022, 0, -1.30 + breath * 0.016];
        lLArm = [0, -0.24 - breath * 0.025, -0.03];
        rLArm = [0, 0.24 + breath * 0.025, 0.03];
        lULeg = [0.025, 0.035, -idleSway * 0.022];
        rULeg = [-0.025, -0.035, -idleSway * 0.022];
      } else if (animState === 'walk' || animState === 'run') {
        const legSwing = (animState === 'run' ? 0.88 : 0.56) * spd * styleAmp;
        const armSwing = legSwing * 0.72;
        const leanFwd = animState === 'run' ? -0.16 : walkStyle === 'stealth' ? -0.20 : -0.055;
        hips = [0, sw * (walkStyle === 'strut' ? 0.095 : 0.052), cw * (walkStyle === 'strut' ? 0.048 : 0.026)];
        spine = [leanFwd, -sw * 0.065, -cw * 0.018];
        chest = [-0.02, -sw * 0.075, cw * 0.014];
        neck = [-leanFwd * 0.45, sw * 0.045, 0];
        headX = -leanFwd * 0.32 + Math.sin(cycle * 2) * 0.015;
        headY = sw * 0.035;
        lSh = [0, -sw * 0.06, 0.025 + sw * 0.024];
        rSh = [0, -sw * 0.06, -0.025 + sw * 0.024];
        lULeg = [sw * legSwing, 0, 0.02];
        rULeg = [-sw * legSwing, 0, -0.02];
        lLLeg = [-(0.10 + Math.max(0, cw) * legSwing * 0.92), 0, 0];
        rLLeg = [-(0.10 + Math.max(0, -cw) * legSwing * 0.92), 0, 0];
        lFoot = [-sw * 0.22 - Math.max(0, -cw) * 0.18, 0, 0];
        rFoot = [sw * 0.22 - Math.max(0, cw) * 0.18, 0, 0];
        lUArm = [0.09 - sw * armSwing, 0, 1.31];
        rUArm = [0.09 + sw * armSwing, 0, -1.31];
        lLArm = [0, -0.28 - Math.max(0, -sw) * 0.34, -0.03];
        rLArm = [0, 0.28 + Math.max(0, sw) * 0.34, 0.03];
      } else if (animState === 'jump') {
        spine = [-0.06, 0, 0];
        lULeg = [0.42, 0, 0.06];
        rULeg = [-0.22, 0, -0.06];
        lLLeg = [-0.65, 0, 0];
        rLLeg = [-0.35, 0, 0];
        lUArm = [0.48, 0, 0.98];
        rUArm = [0.48, 0, -0.98];
        lLArm = [0, -0.35, 0];
        rLArm = [0, 0.35, 0];
      } else if (animState === 'swim') {
        const stroke = elapsed * 4.5;
        lUArm = [1.25 + Math.sin(stroke) * 0.65, 0, 1.05];
        rUArm = [1.25 - Math.sin(stroke) * 0.65, 0, -1.05];
        lLArm = [0, -0.3, 0];
        rLArm = [0, 0.3, 0];
        lULeg = [Math.sin(stroke * 1.5) * 0.4, 0, 0];
        rULeg = [-Math.sin(stroke * 1.5) * 0.4, 0, 0];
        headX = 0.55;
      } else if (animState === 'crawl') {
        lUArm = [1.15 + sw * 0.55, 0, 0.85];
        rUArm = [1.15 - sw * 0.55, 0, -0.85];
        lLArm = [0, -0.35, 0];
        rLArm = [0, 0.35, 0];
        lULeg = [0.5 - sw * 0.5, 0, 0.14];
        rULeg = [0.5 + sw * 0.5, 0, -0.14];
        lLLeg = [-0.72, 0, 0];
        rLLeg = [-0.72, 0, 0];
        headX = 0.45;
      } else if (animState === 'hoverboard' || animState === 'grind') {
        hips = [0, -0.35, 0];
        spine = [-0.10, 0.14, 0];
        lULeg = [0.22, 0, 0.06];
        rULeg = [-0.18, 0, -0.06];
        lLLeg = [-0.32, 0, 0];
        rLLeg = [-0.28, 0, 0];
        lUArm = [0.15, 0.15, 0.82];
        rUArm = [-0.15, -0.15, -0.82];
        lLArm = [0, -0.35, 0];
        rLArm = [0, 0.35, 0];
      } else if (animState === 'sail') {
        lUArm = [0.55, 0, 1.12];
        rUArm = [0.55, 0, -1.12];
        lLArm = [0, -0.45, 0];
        rLArm = [0, 0.45, 0];
      }

      if (swordEquipped && animState === 'idle') {
        // Subtle poised right forearm while the psychic katana orbits telekinetically
        rUArm = [0.10 + breath * 0.018, 0, -1.29 + breath * 0.012];
        rLArm = [0, 0.28 + breath * 0.02, 0.02];
      }

      if (this.slashTimer > 0) {
        const dur = this.slashStage === 3 ? 0.38 : 0.28;
        const p = 1 - this.slashTimer / dur;
        const env = Math.sin(p * Math.PI);
        const sweep = 1 - Math.pow(1 - p, 3);
        if (this.slashStage === 1) {
          rUArm = [0.4 + env * 0.95, 0.55 - sweep * 1.35, -1.05 + env * 0.18];
          rLArm = [0, 0.28 + env * 0.16, 0.04];
          spine = [spine[0] - env * 0.12, 0.28 - sweep * 0.55, spine[2]];
          chest = [chest[0], 0.18 - sweep * 0.35, chest[2]];
        } else if (this.slashStage === 2) {
          rUArm = [0.45 + env * 0.9, -0.75 + sweep * 1.4, -1.12 + env * 0.22];
          rLArm = [0, 0.34, 0.04];
          lUArm = [0.25 + env * 0.45, -0.15 + sweep * 0.35, 1.18];
          spine = [spine[0] - env * 0.14, -0.25 + sweep * 0.52, spine[2]];
          chest = [chest[0], -0.16 + sweep * 0.34, chest[2]];
        } else {
          rUArm = [1.22 + env * 0.45, 0.8 - sweep * 1.9, -0.92];
          lUArm = [1.12 + env * 0.45, -0.8 + sweep * 1.9, 0.92];
          lLArm = [0, -0.28, -0.04];
          rLArm = [0, 0.28, 0.04];
          spine = [spine[0] - env * 0.18, (sweep - 0.5) * 0.45, spine[2]];
          chest = [chest[0] - env * 0.08, (sweep - 0.5) * 0.3, chest[2]];
        }
      } else if (this.pulseTimer > 0) {
        lUArm = [1.35, 0, 1.12];
        rUArm = [1.35, 0, -1.12];
        lLArm = [0, -0.30, 0];
        rLArm = [0, 0.30, 0];
      }

      setRot('hips', hips[0], hips[1], hips[2]);
      setRot('spine', spine[0], spine[1], spine[2]);
      setRot('chest', chest[0], chest[1], chest[2]);
      setRot('neck', neck[0], neck[1], neck[2]);
      setRot('head', headX, headY, 0);
      setRot('leftShoulder', lSh[0], lSh[1], lSh[2]);
      setRot('rightShoulder', rSh[0], rSh[1], rSh[2]);
      setRot('leftUpperArm', lUArm[0], lUArm[1], lUArm[2]);
      setRot('rightUpperArm', rUArm[0], rUArm[1], rUArm[2]);
      setRot('leftLowerArm', lLArm[0], lLArm[1], lLArm[2]);
      setRot('rightLowerArm', rLArm[0], rLArm[1], rLArm[2]);
      setRot('leftUpperLeg', lULeg[0], lULeg[1], lULeg[2]);
      setRot('rightUpperLeg', rULeg[0], rULeg[1], rULeg[2]);
      setRot('leftLowerLeg', lLLeg[0], lLLeg[1], lLLeg[2]);
      setRot('rightLowerLeg', rLLeg[0], rLLeg[1], rLLeg[2]);
      setRot('leftFoot', lFoot[0], lFoot[1], lFoot[2]);
      setRot('rightFoot', rFoot[0], rFoot[1], rFoot[2]);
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
