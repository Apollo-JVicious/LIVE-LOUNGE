import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { assetUrl } from '../../assetUrl.ts';
import { HairFluidSystem } from './HairFluidSystem.js';

export type BetaHairMode = 'off' | 'short_flow' | 'bob_cut' | 'wavy_flow' | 'long_silk';

export const BETA_HAIR_MODE_ORDER: readonly BetaHairMode[] = [
  'off',
  'short_flow',
  'bob_cut',
  'wavy_flow',
  'long_silk',
];

export interface BetaHairModeMeta {
  label: string;
  settingsLabel: string;
  quickLabel: string;
  touchLabel: string;
  toastLabel: string;
}

export const BETA_HAIR_MODE_META: Record<BetaHairMode, BetaHairModeMeta> = {
  off: {
    label: 'Off',
    settingsLabel: 'Off',
    quickLabel: 'Hair β',
    touchLabel: 'Hair β',
    toastLabel: 'Off (Stock VRM)',
  },
  short_flow: {
    label: 'Short',
    settingsLabel: 'Short (14K)',
    quickLabel: 'Hair β: S',
    touchLabel: 'Hair:S',
    toastLabel: 'Short Swept (14K)',
  },
  bob_cut: {
    label: 'Bob',
    settingsLabel: 'Bob (20K)',
    quickLabel: 'Hair β: B',
    touchLabel: 'Hair:B',
    toastLabel: 'Female Bob (20K)',
  },
  wavy_flow: {
    label: 'Wavy',
    settingsLabel: 'Wavy (18K)',
    quickLabel: 'Hair β: W',
    touchLabel: 'Hair:W',
    toastLabel: 'Wavy Flow (18K)',
  },
  long_silk: {
    label: 'Long',
    settingsLabel: 'Long (24K)',
    quickLabel: 'Hair β: L',
    touchLabel: 'Hair:L',
    toastLabel: 'Long Silk (24K)',
  },
};

export interface BetaHairFrameContext {
  viewportWidth: number;
  viewportHeight: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  isSwimming: boolean;
  isSailing: boolean;
  windWallsActive: boolean;
  auraActive?: boolean;
  animeStyle?: boolean;
  sunDir?: THREE.Vector3;
  sunColor?: THREE.Color;
  hemiSkyColor?: THREE.Color;
}

const GROOM_URLS: Record<Exclude<BetaHairMode, 'off'>, string> = {
  short_flow: 'assets/grooms/short_flow',
  bob_cut: 'assets/grooms/bob_cut',
  wavy_flow: 'assets/grooms/wavy_flow',
  long_silk: 'assets/grooms/long_silk',
};

const KIMUKI_PALETTE = {
  rootColor: '#998eb5',
  baseColor: '#d7d1eb',
  tipColor: '#f1edfc',
  roughness: 0.30,
  specStrength: 0.92,
};

/**
 * Calibrated from kimuki_vrm.vrm / kimuki_knit.vrm / kimuki_studio.vrm skull vertices
 * relative to J_Bip_C_Head in character-facing (+Z forward, +Y up) space:
 * - Kimuki skull: X in [-0.088, +0.088], crown Y = +0.198, forehead Z = +0.112, occiput Z = -0.116
 * - Groom rest:   X in [-0.079, +0.079], crown Y = +0.228, cranium center = (0, 0.126, -0.014)
 */
const KIMUKI_HEAD_SCALE = new THREE.Vector3(1.20, 1.12, 1.28);
const KIMUKI_HEAD_OFFSET_MODEL = new THREE.Vector3(0.0, -0.046, 0.014);
const TELEPORT_RESET_DIST_SQ = 2.25;
const BETA_HAIR_STORAGE = 'kimuki_beta_hair_v1';

const HAIR_MAT_RE = /hair/i;
const PROTECTED_MAT_RE =
  /face|eye|skin|body|cloth|shoe|coat|skirt|crop|cross|legging|turtle|scalp|catear/i;
const HAIR_NODE_RE = /^hair/i;

interface SavedVrmHairVisibility {
  meshes: Map<THREE.Mesh, boolean>;
  materials: Map<THREE.Material, boolean>;
}

interface HeadCalibration {
  headBone: THREE.Object3D;
  localQuaternion: THREE.Quaternion;
  localPosition: THREE.Vector3;
  localScale: THREE.Vector3;
}

export class BetaHairAdapter {
  private currentMode: BetaHairMode = 'off';
  private isLoading = false;
  private loadToken = 0;

  private system: HairFluidSystem | null = null;
  private attachedVrm: VRM | null = null;

  private readonly savedVisibility = new WeakMap<VRM, SavedVrmHairVisibility>();
  private readonly headCalibrations = new WeakMap<VRM, HeadCalibration>();

  private readonly tmpHeadWorldPos = new THREE.Vector3();
  private readonly lastHeadWorldPos = new THREE.Vector3();
  private hasLastHeadPos = false;
  private restoredFromStorage = false;
  private simClock = 0;
  private isCoarseMobile = false;

  public get mode(): BetaHairMode {
    return this.currentMode;
  }

  public get loading(): boolean {
    return this.isLoading;
  }

  public attachToVrm(vrm: VRM | null): void {
    if (this.attachedVrm && this.attachedVrm !== vrm) {
      this.setStaticHairHidden(this.attachedVrm, false);
    }

    if (this.system) {
      this.system.root.removeFromParent();
    }

    this.attachedVrm = vrm;
    this.hasLastHeadPos = false;

    if (!vrm) return;

    // Pre-cache head calibration while the VRM is freshly attached
    this.getOrComputeHeadCalibration(vrm);

    if (this.currentMode !== 'off' && this.system?.groom) {
      this.attachSystemToCurrentVrm();
      this.setStaticHairHidden(vrm, true);
    } else {
      this.setStaticHairHidden(vrm, false);
      if (!this.restoredFromStorage) {
        this.restoredFromStorage = true;
        if (this.loadToken === 0 && this.currentMode === 'off') {
          try {
            const saved = localStorage.getItem(BETA_HAIR_STORAGE);
            if (
              saved === 'short_flow' ||
              saved === 'bob_cut' ||
              saved === 'wavy_flow' ||
              saved === 'long_silk'
            ) {
              void this.setMode(saved);
            }
          } catch {
            // ignore storage restrictions
          }
        }
      }
    }
  }

  public async setMode(mode: BetaHairMode): Promise<void> {
    this.restoredFromStorage = true;
    try {
      if (mode === 'off') localStorage.removeItem(BETA_HAIR_STORAGE);
      else localStorage.setItem(BETA_HAIR_STORAGE, mode);
    } catch {
      // ignore storage restrictions
    }
    if (mode === 'off') {
      this.loadToken += 1;
      this.currentMode = 'off';
      this.isLoading = false;
      this.hasLastHeadPos = false;
      this.disposeSystem();
      if (this.attachedVrm) {
        this.setStaticHairHidden(this.attachedVrm, false);
      }
      return;
    }

    if (mode === this.currentMode && (this.isLoading || Boolean(this.system?.groom))) {
      return;
    }

    const token = ++this.loadToken;
    this.currentMode = mode;
    this.isLoading = true;

    // Keep stock VRM hair visible during async stream so Kimuki never flickers bald
    if (this.attachedVrm) {
      this.setStaticHairHidden(this.attachedVrm, false);
    }

    const nextSystem = this.createConfiguredSystem();
    try {
      await nextSystem.load(assetUrl(GROOM_URLS[mode]));
    } catch (err) {
      this.disposeSystemInstance(nextSystem);
      if (token === this.loadToken) {
        this.isLoading = false;
        this.currentMode = 'off';
        if (this.attachedVrm) {
          this.setStaticHairHidden(this.attachedVrm, false);
        }
      }
      console.warn(`[BetaHairAdapter] Failed to load groom "${mode}":`, err);
      return;
    }

    if (token !== this.loadToken || this.currentMode !== mode) {
      this.disposeSystemInstance(nextSystem);
      return;
    }

    this.disposeSystem();
    this.system = nextSystem;
    this.isLoading = false;
    this.hasLastHeadPos = false;

    if (this.attachedVrm) {
      this.attachSystemToCurrentVrm();
      this.setStaticHairHidden(this.attachedVrm, true);
    }
  }

  public async cycleMode(): Promise<BetaHairMode> {
    const idx = BETA_HAIR_MODE_ORDER.indexOf(this.currentMode);
    const next = BETA_HAIR_MODE_ORDER[(idx + 1) % BETA_HAIR_MODE_ORDER.length];
    await this.setMode(next);
    return this.currentMode;
  }

  public update(dt: number, ctx?: BetaHairFrameContext): void {
    if (this.currentMode === 'off' || !this.system?.groom || !this.attachedVrm) {
      return;
    }

    const cal = this.getOrComputeHeadCalibration(this.attachedVrm);
    if (!cal) return;

    if (this.system.root.parent !== cal.headBone) {
      this.attachSystemToCurrentVrm();
    }

    // Ensure avatar.root -> modelPivot -> vrm.scene -> headBone world matrices reflect this frame's pose before stepping
    cal.headBone.updateWorldMatrix(true, false);

    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.simClock += safeDt;

    cal.headBone.getWorldPosition(this.tmpHeadWorldPos);
    if (!this.hasLastHeadPos) {
      this.lastHeadWorldPos.copy(this.tmpHeadWorldPos);
      this.hasLastHeadPos = true;
    } else if (this.tmpHeadWorldPos.distanceToSquared(this.lastHeadWorldPos) > TELEPORT_RESET_DIST_SQ) {
      this.system.resetSimulation();
      this.lastHeadWorldPos.copy(this.tmpHeadWorldPos);
    } else {
      this.lastHeadWorldPos.copy(this.tmpHeadWorldPos);
    }

    this.applyFluidContext(ctx);
    if (ctx?.sunDir || ctx?.sunColor || ctx?.hemiSkyColor || ctx?.animeStyle !== undefined) {
      if (ctx.sunDir) this.tmpSunDir.copy(ctx.sunDir).normalize();
      if (ctx.sunColor) this.tmpKeyCol.copy(ctx.sunColor).multiplyScalar(0.95);
      if (ctx.hemiSkyColor) {
        this.tmpAmbCol.copy(ctx.hemiSkyColor);
        this.tmpFillCol.copy(ctx.hemiSkyColor).multiplyScalar(0.55);
      }
      this.system.setLighting({
        keyDir: this.tmpSunDir,
        keyColor: this.tmpKeyCol,
        fillColor: this.tmpFillCol,
        ambientColor: this.tmpAmbCol,
        ambientStrength: ctx.animeStyle ? 0.34 : 0.26,
        animeCel: ctx.animeStyle ? 1.0 : 0.0,
      });
    }

    const vw = Math.max(1, ctx?.viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280));
    const vh = Math.max(1, ctx?.viewportHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 720));
    this.system.update(safeDt, vw, vh);
  }

  public dispose(): void {
    this.loadToken += 1;
    this.isLoading = false;
    this.currentMode = 'off';
    this.hasLastHeadPos = false;
    this.disposeSystem();
    if (this.attachedVrm) {
      this.setStaticHairHidden(this.attachedVrm, false);
      this.attachedVrm = null;
    }
  }

  private readonly tmpSunDir = new THREE.Vector3(-0.6, 0.7, 0.65).normalize();
  private readonly tmpKeyCol = new THREE.Color(0xfff4e8);
  private readonly tmpFillCol = new THREE.Color(0xb8d4ff);
  private readonly tmpAmbCol = new THREE.Color(0x8899bb);

  private createConfiguredSystem(): HairFluidSystem {
    const sys = new HairFluidSystem();
    this.isCoarseMobile =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760);
    sys.lodId = this.isCoarseMobile ? 'low' : 'medium';
    sys.bodyType = 'anime_slim';
    sys.params.widthScale = this.isCoarseMobile ? 1.16 : 1.08;
    sys.applyMaterial(KIMUKI_PALETTE);
    return sys;
  }

  private disposeSystem(): void {
    if (!this.system) return;
    this.disposeSystemInstance(this.system);
    this.system = null;
  }

  private disposeSystemInstance(sys: HairFluidSystem): void {
    sys.root.removeFromParent();
    sys.disposeGroom();
    while (sys.colliderGroup.children.length > 0) {
      const child = sys.colliderGroup.children.pop();
      if (child && (child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    }
  }

  private attachSystemToCurrentVrm(): void {
    if (!this.system || !this.attachedVrm) return;
    const cal = this.getOrComputeHeadCalibration(this.attachedVrm);
    if (!cal) return;

    this.system.root.removeFromParent();
    this.system.root.position.copy(cal.localPosition);
    this.system.root.quaternion.copy(cal.localQuaternion);
    this.system.root.scale.copy(cal.localScale);
    cal.headBone.add(this.system.root);

    cal.headBone.updateWorldMatrix(true, false);
    this.system.root.updateMatrixWorld(true);
    this.system.resetSimulation();
    cal.headBone.getWorldPosition(this.lastHeadWorldPos);
    this.hasLastHeadPos = true;
  }

  private getOrComputeHeadCalibration(vrm: VRM): HeadCalibration | null {
    const cached = this.headCalibrations.get(vrm);
    if (cached) return cached;

    const headBone =
      vrm.humanoid?.getRawBoneNode('head') ??
      vrm.humanoid?.getNormalizedBoneNode('head') ??
      this.findFallbackHeadNode(vrm.scene);
    if (!headBone) return null;

    headBone.updateWorldMatrix(true, true);
    const yawOffset = this.measureHeadGroomYaw(vrm, headBone);
    const localQuaternion = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      yawOffset
    );
    const localPosition = KIMUKI_HEAD_OFFSET_MODEL.clone().applyQuaternion(localQuaternion);
    const localScale = KIMUKI_HEAD_SCALE.clone();

    const calibration: HeadCalibration = {
      headBone,
      localQuaternion,
      localPosition,
      localScale,
    };
    this.headCalibrations.set(vrm, calibration);
    return calibration;
  }

  private measureHeadGroomYaw(vrm: VRM, headBone: THREE.Object3D): number {
    // Eye bones are rigidly parented under the head bone, so transforming them into
    // head-bone local space gives an animation-invariant geometric face-forward vector.
    const leftEye = vrm.humanoid?.getRawBoneNode('leftEye');
    const rightEye = vrm.humanoid?.getRawBoneNode('rightEye');
    if (leftEye && rightEye) {
      const headInv = new THREE.Matrix4().copy(headBone.matrixWorld).invert();
      const lLocal = new THREE.Vector3().setFromMatrixPosition(leftEye.matrixWorld).applyMatrix4(headInv);
      const rLocal = new THREE.Vector3().setFromMatrixPosition(rightEye.matrixWorld).applyMatrix4(headInv);
      const avgX = 0.5 * (lLocal.x + rLocal.x);
      const avgZ = 0.5 * (lLocal.z + rLocal.z);
      if (avgX * avgX + avgZ * avgZ > 1e-6) {
        return Math.atan2(avgX, avgZ);
      }
    }

    const metaVersion = (vrm.meta as { metaVersion?: string } | undefined)?.metaVersion;
    return metaVersion === '0' ? Math.PI : 0;
  }

  private findFallbackHeadNode(root: THREE.Object3D): THREE.Object3D | null {
    let found: THREE.Object3D | null = null;
    root.traverse((obj) => {
      if (!found && /head/i.test(obj.name)) {
        found = obj;
      }
    });
    return found;
  }

  private getOrCollectVrmHairTargets(vrm: VRM): SavedVrmHairVisibility {
    const existing = this.savedVisibility.get(vrm);
    if (existing) return existing;

    const meshes = new Map<THREE.Mesh, boolean>();
    const materials = new Map<THREE.Material, boolean>();

    const isHairAncestor = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== vrm.scene) {
        if (HAIR_NODE_RE.test(cur.name) && !PROTECTED_MAT_RE.test(cur.name)) {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };

    const isHairMat = (mat: THREE.Material | null | undefined, underHairNode: boolean): boolean => {
      const name = mat?.name ?? '';
      if (PROTECTED_MAT_RE.test(name)) return false;
      return HAIR_MAT_RE.test(name) || underHairNode;
    };

    vrm.scene.traverse((obj) => {
      if (this.system && obj === this.system.root) return;
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (this.system && this.isDescendantOf(mesh, this.system.root)) return;

      const underHairNode = isHairAncestor(mesh);
      if (Array.isArray(mesh.material)) {
        const hairSlots = mesh.material.filter((m) => isHairMat(m, underHairNode));
        if (hairSlots.length === 0) return;
        if (hairSlots.length === mesh.material.length) {
          meshes.set(mesh, mesh.visible);
        } else {
          // Merged mesh with mixed face/body and hair material slots: toggle only hair slots
          for (const mat of hairSlots) {
            if (!materials.has(mat)) {
              materials.set(mat, mat.visible);
            }
          }
        }
      } else if (isHairMat(mesh.material, underHairNode)) {
        meshes.set(mesh, mesh.visible);
      }
    });

    const saved: SavedVrmHairVisibility = { meshes, materials };
    this.savedVisibility.set(vrm, saved);
    return saved;
  }

  private isDescendantOf(obj: THREE.Object3D, ancestor: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  }

  private setStaticHairHidden(vrm: VRM, hidden: boolean): void {
    const saved = this.getOrCollectVrmHairTargets(vrm);
    for (const [mesh, origVis] of saved.meshes) {
      mesh.visible = hidden ? false : origVis;
    }
    for (const [mat, origVis] of saved.materials) {
      mat.visible = hidden ? false : origVis;
    }
  }

  private applyFluidContext(ctx?: BetaHairFrameContext): void {
    if (!this.system) return;
    const p = this.system.params;
    const t = this.simClock;

    const vx = ctx?.velocityX ?? 0;
    const vy = ctx?.velocityY ?? 0;
    const vz = ctx?.velocityZ ?? 0;
    const speedXZ = Math.hypot(vx, vz);

    const widthScale = this.isCoarseMobile ? 1.16 : 1.08;

    if (ctx?.isSwimming) {
      p.gravity = 9.81;
      p.strandWeight = 1.65;
      p.buoyancy = 0.86;
      p.addedMass = 4.4;
      p.fluidDrag = 6.0;
      p.viscosity = 7.6;
      p.damping = 3.4;
      p.stiffness = 1.7;
      p.electrostatic = 0.16;
      p.dielectric = 80.0;
      p.capillary = 0.60;
      p.clumping = 0.22;
      p.frizz = 0.05;
      p.widthScale = widthScale;
      p.windX = THREE.MathUtils.clamp(-vx * 0.35, -2.0, 2.0) + Math.sin(t * 0.65) * 0.24;
      p.windY = THREE.MathUtils.clamp(-vy * 0.25 + 0.12, -1.0, 1.5);
      p.windZ = THREE.MathUtils.clamp(-vz * 0.35, -2.0, 2.0) + Math.cos(t * 0.52) * 0.22;
      p.turbulence = 0.32;
      p.vortex = 0.12;
      return;
    }

    if (ctx?.isSailing || ctx?.windWallsActive) {
      const gust = 1.0 + 0.30 * Math.sin(t * 1.15) + 0.14 * Math.cos(t * 2.3);
      const wallBoost = ctx.windWallsActive ? 0.95 : 0.0;
      p.gravity = 10.4;
      p.strandWeight = 1.85;
      p.buoyancy = 0.05;
      p.addedMass = 1.0;
      p.fluidDrag = ctx.windWallsActive ? 3.4 : 2.65;
      p.viscosity = 3.1;
      p.damping = 2.3;
      p.stiffness = this.currentMode === 'short_flow' ? 2.8 : 2.3;
      p.electrostatic = 0.22;
      p.dielectric = 1.0;
      p.capillary = 0.02;
      p.clumping = 0.11;
      p.frizz = 0.16;
      p.widthScale = widthScale;
      p.windX = THREE.MathUtils.clamp(-vx * 0.45, -2.4, 2.4) + (1.35 + wallBoost) * gust;
      p.windY = THREE.MathUtils.clamp(-vy * 0.28, -1.5, 1.5) + 0.16 + wallBoost * 0.20;
      p.windZ = THREE.MathUtils.clamp(-vz * 0.45, -2.4, 2.4) - (0.85 + wallBoost * 0.55) * Math.cos(t * 0.75);
      p.turbulence = ctx.windWallsActive ? 0.85 : 0.46;
      p.vortex = ctx.windWallsActive ? 0.95 : 0.20;
      return;
    }

    // Normal air locomotion: silky heavy-hang StrandFluid 3D dynamics + aura ki updraft when active
    const breezeX = Math.sin(t * 0.55) * 0.05;
    const breezeZ = Math.cos(t * 0.45) * 0.04;
    const auraBoost = ctx?.auraActive ? 1 : 0;
    const isLong = this.currentMode === 'long_silk' || this.currentMode === 'wavy_flow';
    p.gravity = isLong ? 11.2 : 10.6;
    p.strandWeight = auraBoost ? 1.35 : isLong ? 2.15 : 1.90;
    p.buoyancy = auraBoost ? 0.16 : 0.04;
    p.addedMass = 1.0;
    p.fluidDrag = auraBoost ? 1.95 : 1.45;
    p.viscosity = 3.2;
    p.damping = this.currentMode === 'short_flow' ? 2.9 : 3.2;
    p.stiffness =
      this.currentMode === 'short_flow'
        ? auraBoost
          ? 2.8
          : 3.2
        : this.currentMode === 'bob_cut'
          ? auraBoost
            ? 2.0
            : 2.4
          : auraBoost
            ? 1.45
            : 1.75;
    p.electrostatic = auraBoost ? 0.18 : 0.09;
    p.dielectric = 1.0;
    p.capillary = 0.05;
    const baseClump =
      this.currentMode === 'long_silk' ? 0.26 : this.currentMode === 'wavy_flow' ? 0.22 : 0.16;
    p.clumping = ctx?.animeStyle ? Math.min(0.40, baseClump + 0.14) : baseClump;
    p.frizz = auraBoost ? 0.08 : 0.03;
    p.widthScale = widthScale;
    p.windX = THREE.MathUtils.clamp(-vx * 0.075, -0.65, 0.65) + breezeX;
    p.windY =
      THREE.MathUtils.clamp(-vy * 0.12, -0.8, 0.8) +
      Math.sin(t * 0.8) * 0.02 +
      (auraBoost ? 0.72 + Math.sin(t * 2.4) * 0.18 : 0.0);
    p.windZ = THREE.MathUtils.clamp(-vz * 0.075, -0.65, 0.65) + breezeZ;
    p.turbulence = (auraBoost ? 0.28 : 0.12) + Math.min(0.14, speedXZ * 0.015);
    p.vortex = auraBoost ? 0.35 : 0.0;
  }
}
