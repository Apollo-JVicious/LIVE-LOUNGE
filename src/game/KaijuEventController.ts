import * as THREE from 'three';
import type { KaijuHudState, NpcState, WorldCollision } from '../types.ts';

interface KaijuVariantDef {
  name: string;
  district: string;
  spawn: [number, number, number];
  maxHp: number;
  bodyHex: string;
  glowHex: string;
  ringHex: string;
}

const KAIJU_VARIANTS: KaijuVariantDef[] = [
  {
    name: 'CRIMSON BEHEMOTH',
    district: 'Harbor South Avenue',
    spawn: [2.0, 0.05, 19.5],
    maxHp: 650,
    bodyHex: '#1c101b',
    glowHex: '#ff2b4e',
    ringHex: '#ff6e40',
  },
  {
    name: 'ABYSSAL LEVIATHAN',
    district: 'Sakura Waterfront Breach',
    spawn: [28.0, 0.15, 14.0],
    maxHp: 720,
    bodyHex: '#13162b',
    glowHex: '#a338ff',
    ringHex: '#4ef2ff',
  },
  {
    name: 'STORM TITAN-IX',
    district: 'North Park Plaza',
    spawn: [15.5, 0.08, -7.5],
    maxHp: 680,
    bodyHex: '#211815',
    glowHex: '#ff7d1f',
    ringHex: '#ff3352',
  },
];

interface KaijuOrb {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fromAlly: boolean;
  damage: number;
  ttl: number;
}

interface KaijuEffect {
  mesh: THREE.Object3D;
  ttl: number;
  maxTtl: number;
  update: (p: number, dt: number) => void;
}

const KAIJU_CALM_MIN_SEC = 190;
const KAIJU_CALM_MAX_SEC = 240;

export interface KaijuEventCallbacks {
  onAlertStart: (name: string, district: string) => void;
  onKaijuSpawn: (name: string) => void;
  onKaijuDefeated: (name: string, sparks: number, xp: number) => void;
  onKaijuDefeatedCutscene?: (name: string, defeatedCount: number) => void;
  onReward: (sparks: number, msg: string) => void;
  onDamagePlayer: (dmg: number) => void;
  onDamageEvent: (worldPos: THREE.Vector3, amount: number, label?: string) => void;
  onCombatHit: (resonanceGain: number) => void;
  onShake: (amount: number) => void;
  onStylePoints: (pts: number, label: string) => void;
}

export class KaijuEventController {
  public phase: 'calm' | 'warning' | 'active' | 'cleared' = 'calm';
  public alertIntensity = 0;
  public hp = 0;
  public maxHp = 650;
  public defeatedCount = 0;
  public chillMode = false;
  /** Optional standalone hook fired right when a Kaiju 1v1 duel is won (e.g. to trigger a Victory cutscene). */
  public onKaijuDefeated?: (name: string, defeatedCount: number) => void;

  public readonly evacPos = new THREE.Vector3(5.2, 0.06, 5.2);
  public readonly kaijuPos = new THREE.Vector3(2.0, 0.05, 19.5);

  private activeVariant = KAIJU_VARIANTS[0];
  private phaseTimer = 210.0; // Calm 190-240s interval between solitary 1v1 Kaiju duels (or [T] anytime)
  private evacuatedSet = new Set<string>();
  private evacBonusPaid = false;
  private evacIndex = 0;
  private defenderNpc: NpcState | null = null;
  private kaijuSlamCooldown = 5.4;
  private kaijuVolleyCooldown = 3.2;
  private hitFlashTimer = 0;
  private slamTelegraph: { innerRing: THREE.Mesh; outerRing: THREE.Mesh; timer: number; duration: number } | null =
    null;
  private volleyTelegraph: { halo: THREE.Mesh; timer: number; duration: number } | null = null;
  private bannerText = '';

  private readonly shelterGroup = new THREE.Group();
  private readonly shelterDomeMat: THREE.MeshBasicMaterial;
  private readonly shelterRingMat: THREE.MeshBasicMaterial;

  get introModel() { return this.kaijuGroup; }
  private readonly kaijuGroup = new THREE.Group();
  private readonly kaijuArmorMat: THREE.MeshStandardMaterial;
  private readonly kaijuGlowMat: THREE.MeshStandardMaterial;
  private kaijuTailPivot = new THREE.Group();
  private kaijuArmL = new THREE.Group();
  private kaijuArmR = new THREE.Group();
  private kaijuRingOuter = new THREE.Group();
  private kaijuRingInner = new THREE.Group();
  private kaijuCore = new THREE.Mesh();

  private readonly orbs: KaijuOrb[] = [];
  private readonly effects: KaijuEffect[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly npcs: NpcState[],
    private readonly world: WorldCollision,
    private readonly cb: KaijuEventCallbacks
  ) {
    // 1. Permanent Emerald Shelter Safe Zone at Bean There Plaza
    this.shelterGroup.position.copy(this.evacPos);
    this.shelterRingMat = new THREE.MeshBasicMaterial({
      color: '#4ef59f',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const baseRing = new THREE.Mesh(new THREE.RingGeometry(3.15, 3.65, 36), this.shelterRingMat);
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.04;
    this.shelterGroup.add(baseRing);

    this.shelterDomeMat = new THREE.MeshBasicMaterial({
      color: '#4bf5a3',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      wireframe: true,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(3.6, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      this.shelterDomeMat
    );
    this.shelterGroup.add(dome);

    const pylonMat = new THREE.MeshStandardMaterial({
      color: '#38ffb0',
      emissive: '#1fe88c',
      emissiveIntensity: 1.5,
      roughness: 0.3,
    });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const py = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 1.35, 8), pylonMat);
      py.position.set(Math.cos(a) * 3.55, 0.67, Math.sin(a) * 3.55);
      this.shelterGroup.add(py);
    }
    this.scene.add(this.shelterGroup);

    // 2. Sculpt Towering 7.4m Kaiju Mesh (recolored per variant)
    this.kaijuArmorMat = new THREE.MeshStandardMaterial({
      color: '#1c101b',
      emissive: '#38091a',
      emissiveIntensity: 0.45,
      roughness: 0.36,
      metalness: 0.52,
    });
    this.kaijuGlowMat = new THREE.MeshStandardMaterial({
      color: '#ff2b4e',
      emissive: '#ff1f45',
      emissiveIntensity: 2.5,
      roughness: 0.18,
    });
    this.buildKaijuMesh();
    this.kaijuGroup.visible = false;
    this.scene.add(this.kaijuGroup);
  }

  private buildKaijuMesh(): void {
    const legGeo = new THREE.BoxGeometry(0.95, 1.9, 1.15);
    const footGeo = new THREE.ConeGeometry(0.42, 0.75, 5);
    for (const side of [-1, 1] as const) {
      const leg = new THREE.Mesh(legGeo, this.kaijuArmorMat);
      leg.position.set(side * 1.05, 0.95, 0);
      const kneeGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), this.kaijuGlowMat);
      kneeGlow.position.set(side * 1.05, 1.25, 0.62);
      const foot = new THREE.Mesh(footGeo, this.kaijuGlowMat);
      foot.position.set(side * 1.05, 0.28, 0.65);
      foot.rotation.x = Math.PI * 0.45;
      this.kaijuGroup.add(leg, kneeGlow, foot);
    }

    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 1.15, 7), this.kaijuArmorMat);
    pelvis.position.y = 2.2;
    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(1.88, 0), this.kaijuArmorMat);
    torso.scale.set(1.25, 1.24, 0.98);
    torso.position.set(0, 3.85, 0.1);
    this.kaijuCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), this.kaijuGlowMat);
    this.kaijuCore.position.set(0, 3.88, 1.18);

    // Towering horned kaiju skull & glowing fangs/eyes
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.92, 0.95, 7), this.kaijuArmorMat);
    neck.position.set(0, 5.45, 0.35);
    neck.rotation.x = 0.24;
    const skull = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.05, 1.45), this.kaijuArmorMat);
    skull.position.set(0, 6.18, 0.68);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.24, 1.52), this.kaijuArmorMat);
    brow.position.set(0, 6.56, 0.72);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.34, 1.22), this.kaijuGlowMat);
    jaw.position.set(0, 5.64, 0.78);
    for (const side of [-1, 1] as const) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), this.kaijuGlowMat);
      eye.position.set(side * 0.42, 6.26, 1.38);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.55, 5), this.kaijuGlowMat);
      horn.position.set(side * 0.68, 7.12, 0.25);
      horn.rotation.set(-0.32, 0, -side * 0.42);
      this.kaijuGroup.add(eye, horn);
    }

    // 5 Jagged Glowing Dorsal Spines
    for (let i = 0; i < 5; i++) {
      const fin = new THREE.Mesh(
        new THREE.ConeGeometry(0.28 - i * 0.025, 1.45 - i * 0.12, 4),
        this.kaijuGlowMat
      );
      fin.position.set(0, 5.4 - i * 0.56, -1.05 - i * 0.22);
      fin.rotation.x = -0.78;
      this.kaijuGroup.add(fin);
    }

    // Sweeping 3-segment spiked tail
    this.kaijuTailPivot.position.set(0, 2.25, -1.05);
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Mesh(
        new THREE.ConeGeometry(0.54 - i * 0.12, 1.55, 6),
        i === 2 ? this.kaijuGlowMat : this.kaijuArmorMat
      );
      seg.position.set(0, -0.35 + i * 0.18, -0.7 - i * 1.15);
      seg.rotation.x = -Math.PI * 0.48 + i * 0.18;
      this.kaijuTailPivot.add(seg);
    }

    // Swinging Clawed Arms + Shoulder Pauldrons
    const buildArm = (side: -1 | 1) => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 2.28, 4.75, 0.12);
      const pauldron = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.65, 5), this.kaijuArmorMat);
      pauldron.rotation.z = side * 0.55;
      const limb = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.35, 0.72), this.kaijuArmorMat);
      limb.position.set(side * 0.25, -1.25, 0.28);
      const gauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.85, 0.92), this.kaijuGlowMat);
      gauntlet.position.set(side * 0.28, -2.25, 0.45);
      armPivot.add(pauldron, limb, gauntlet);
      return armPivot;
    };
    this.kaijuArmL = buildArm(-1);
    this.kaijuArmR = buildArm(1);

    // Hazard Orbiting Rings
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ff6e40', transparent: true, opacity: 0.72 });
    this.kaijuRingOuter.add(new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.08, 8, 36), ringMat));
    this.kaijuRingOuter.position.y = 3.85;
    this.kaijuRingOuter.rotation.x = Math.PI / 2.6;

    this.kaijuRingInner.add(new THREE.Mesh(new THREE.TorusGeometry(2.65, 0.065, 8, 32), ringMat));
    this.kaijuRingInner.position.y = 4.15;
    this.kaijuRingInner.rotation.set(-Math.PI / 3, 0, 0.4);

    this.kaijuGroup.add(
      pelvis,
      torso,
      this.kaijuCore,
      neck,
      skull,
      brow,
      jaw,
      this.kaijuTailPivot,
      this.kaijuArmL,
      this.kaijuArmR,
      this.kaijuRingOuter,
      this.kaijuRingInner
    );
    this.kaijuGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  public getKaijuRaycastTarget(): THREE.Object3D | null {
    return this.phase === 'active' && this.kaijuGroup.visible ? this.kaijuGroup : null;
  }

  public getActivePosition(): THREE.Vector3 | null {
    return this.phase === 'active' && this.hp > 0 ? this.kaijuPos.clone() : null;
  }

  public isInsideSafeZone(pos: THREE.Vector3): boolean {
    if (pos.y > 4.0) return false;
    return Math.hypot(pos.x - this.evacPos.x, pos.z - this.evacPos.z) <= 3.7;
  }

  private rollCalmInterval(): number {
    return KAIJU_CALM_MIN_SEC + Math.random() * (KAIJU_CALM_MAX_SEC - KAIJU_CALM_MIN_SEC);
  }

  public setOnKaijuDefeated(fn?: (name: string, defeatedCount: number) => void): void {
    this.onKaijuDefeated = fn;
  }

  private clearTelegraphs(): void {
    if (this.slamTelegraph) {
      this.scene.remove(this.slamTelegraph.innerRing, this.slamTelegraph.outerRing);
      this.slamTelegraph.innerRing.geometry.dispose();
      (this.slamTelegraph.innerRing.material as THREE.Material).dispose();
      this.slamTelegraph.outerRing.geometry.dispose();
      (this.slamTelegraph.outerRing.material as THREE.Material).dispose();
      this.slamTelegraph = null;
    }
    if (this.volleyTelegraph) {
      this.scene.remove(this.volleyTelegraph.halo);
      this.volleyTelegraph.halo.geometry.dispose();
      (this.volleyTelegraph.halo.material as THREE.Material).dispose();
      this.volleyTelegraph = null;
    }
  }

  public setChillMode(chill: boolean): void {
    this.chillMode = chill;
    if (chill && this.phase !== 'calm') {
      this.phase = 'calm';
      this.phaseTimer = this.rollCalmInterval();
      this.hp = 0;
      this.kaijuGroup.visible = false;
      this.clearOrbs();
      this.clearTelegraphs();
      this.bannerText = '';
      this.releaseEvacuees();
    }
  }

  public triggerKaijuNow(variantIdx?: number): void {
    this.chillMode = false;
    const idx =
      variantIdx !== undefined
        ? variantIdx % KAIJU_VARIANTS.length
        : this.defeatedCount % KAIJU_VARIANTS.length;
    this.activeVariant = KAIJU_VARIANTS[idx];
    this.maxHp = this.activeVariant.maxHp;
    this.hp = this.activeVariant.maxHp;
    this.kaijuPos.set(...this.activeVariant.spawn);

    this.kaijuArmorMat.color.set(this.activeVariant.bodyHex);
    this.kaijuGlowMat.color.set(this.activeVariant.glowHex);
    this.kaijuGlowMat.emissive.set(this.activeVariant.glowHex);
    [this.kaijuRingOuter, this.kaijuRingInner].forEach((rg) =>
      rg.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m) m.color.set(this.activeVariant.ringHex);
      })
    );

    this.phase = 'warning';
    this.phaseTimer = 4.5;
    this.evacuatedSet.clear();
    this.evacBonusPaid = false;
    this.hitFlashTimer = 0;
    this.clearTelegraphs();
    this.kaijuSlamCooldown = 5.4;
    this.kaijuVolleyCooldown = 3.2;
    this.bannerText = `⚠ 1v1 KAIJU DUEL · ${this.activeVariant.name} approaching ${this.activeVariant.district}!`;

    // Assign 1 Vanguard Defender Ally (June / Spark alternating) & evacuate remaining 5 citizens
    const defChoice = this.defeatedCount % 2 === 0 ? 'June' : 'Spark';
    this.defenderNpc =
      this.npcs.find((n) => n.name === defChoice) ??
      this.npcs.find((n) => n.name === 'June' || n.name === 'Spark') ??
      null;

    this.evacIndex = 0;
    for (const npc of this.npcs) {
      npc.evacuating = true;
      const diamond = npc.group.children[3] as THREE.Mesh | undefined;
      if (diamond && 'material' in diamond) {
        const mat = diamond.material as THREE.MeshStandardMaterial;
        if (npc === this.defenderNpc) {
          mat.color.set('#ffd858');
          mat.emissive.set('#ffb82b');
        } else {
          mat.color.set('#5effb8');
          mat.emissive.set('#22e088');
        }
      }
    }

    this.cb.onAlertStart(this.activeVariant.name, this.activeVariant.district);
  }

  public damageKaiju(dmg: number, label?: string): boolean {
    if (this.phase !== 'active' || this.hp <= 0) return false;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitFlashTimer = 0.12;
    this.cb.onDamageEvent(
      new THREE.Vector3(this.kaijuPos.x, this.kaijuPos.y + 4.4, this.kaijuPos.z),
      dmg,
      label
    );
    this.cb.onCombatHit(label?.includes('Orbit') ? 4 : 9);
    this.cb.onStylePoints(dmg >= 60 ? 220 : 110, `${this.activeVariant.name} Hit!`);

    const killed = this.hp <= 0;
    if (killed) {
      this.handleKaijuDefeated();
    } else {
      this.kaijuGlowMat.emissiveIntensity = 4.5;
    }
    return killed;
  }

  private handleKaijuDefeated(): void {
    this.phase = 'cleared';
    this.phaseTimer = 5.0;
    this.defeatedCount += 1;
    this.kaijuGroup.visible = false;
    this.clearTelegraphs();
    this.clearOrbs();
    this.bannerText = `DUEL WON · ${this.activeVariant.name} Felled! Citizens returning to plaza.`;

    // Dramatic 26-shard crimson/gold shatter burst + double shockwave ring
    const burstOrigin = new THREE.Vector3(this.kaijuPos.x, this.kaijuPos.y + 3.2, this.kaijuPos.z);
    for (let i = 0; i < 26; i++) {
      const ang = (i / 26) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 6.5 + Math.random() * 6.8;
      const geo = new THREE.OctahedronGeometry(0.18 + Math.random() * 0.14, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#ffd76e' : this.activeVariant.glowHex,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(burstOrigin);
      this.scene.add(m);
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 4.5 + Math.random() * 5.8, Math.sin(ang) * spd);
      this.effects.push({
        mesh: m,
        ttl: 0.95,
        maxTtl: 0.95,
        update: (p, dt) => {
          vel.y -= 9.5 * dt;
          m.position.addScaledVector(vel, dt);
          m.rotation.y += dt * 9;
          mat.opacity = (1 - p) * 0.95;
          if (p >= 0.999) {
            geo.dispose();
            mat.dispose();
          }
        },
      });
    }

    this.spawnExpandingRing(this.kaijuPos.clone().setY(0.15), '#ffd978', 17.5, 0.78);
    this.spawnExpandingRing(this.kaijuPos.clone().setY(0.24), this.activeVariant.glowHex, 12.5, 0.56);
    this.cb.onShake(0.58);
    this.cb.onStylePoints(1400, 'KAIJU DUELIST!');
    this.cb.onKaijuDefeated(this.activeVariant.name, 260, 190);
    this.cb.onKaijuDefeatedCutscene?.(this.activeVariant.name, this.defeatedCount);
    this.onKaijuDefeated?.(this.activeVariant.name, this.defeatedCount);
  }

  private spawnExpandingRing(center: THREE.Vector3, colHex: string, maxScale: number, duration: number): void {
    const geo = new THREE.RingGeometry(0.45, 0.75, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: colHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(center);
    this.scene.add(ring);
    this.effects.push({
      mesh: ring,
      ttl: duration,
      maxTtl: duration,
      update: (p) => {
        ring.scale.setScalar(1 + p * maxScale);
        mat.opacity = (1 - p) * 0.9;
        if (p >= 0.999) {
          geo.dispose();
          mat.dispose();
        }
      },
    });
  }

  private clearOrbs(): void {
    for (const o of this.orbs) {
      this.scene.remove(o.mesh);
      o.mesh.geometry.dispose();
      (o.mesh.material as THREE.Material).dispose();
    }
    this.orbs.length = 0;
  }

  private releaseEvacuees(): void {
    for (const npc of this.npcs) {
      npc.evacuating = false;
      const diamond = npc.group.children[3] as THREE.Mesh | undefined;
      if (diamond && 'material' in diamond) {
        const mat = diamond.material as THREE.MeshStandardMaterial;
        mat.color.set('#58ffe8');
        mat.emissive.set('#3be3cf');
      }
    }
    this.defenderNpc = null;
  }

  private updateEvacuationAndAlly(dt: number, elapsed: number): void {
    const isEmergency = this.phase === 'warning' || this.phase === 'active';
    if (!isEmergency) return;

    let slotIdx = 0;
    for (const npc of this.npcs) {
      if (npc === this.defenderNpc) {
        // Vanguard Defender guards the Emerald Shelter perimeter so Kimuki fights a focused solitary 1v1 duel!
        const toKaiju = this.kaijuPos.clone().sub(this.evacPos).setY(0);
        const dir = toKaiju.lengthSq() > 0.1 ? toKaiju.normalize() : new THREE.Vector3(0, 0, 1);
        const guardTarget = new THREE.Vector3(
          this.evacPos.x + dir.x * 3.9,
          0,
          this.evacPos.z + dir.z * 3.9
        );
        const cx = npc.group.position.x;
        const cz = npc.group.position.z;
        const dx = guardTarget.x - cx;
        const dz = guardTarget.z - cz;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.55) {
          const spd = 6.0;
          const nx = cx + (dx / dist) * spd * dt;
          const nz = cz + (dz / dist) * spd * dt;
          const ny = this.world.getGroundHeight(nx, nz, npc.group.position.y);
          npc.group.position.set(nx, ny, nz);
          npc.group.rotation.y = Math.atan2(dx, dz);
        } else {
          npc.group.rotation.y = Math.atan2(this.kaijuPos.x - cx, this.kaijuPos.z - cz);
        }
        continue;
      }

      // Civilian Evacuation Sprinting to Emerald Shelter Pad
      const ang = (slotIdx / Math.max(1, this.npcs.length - 1)) * Math.PI * 1.4 - Math.PI * 0.7;
      slotIdx++;
      const slotX = this.evacPos.x + Math.cos(ang) * 1.65;
      const slotZ = this.evacPos.z + Math.sin(ang) * 1.65;
      const cx = npc.group.position.x;
      const cz = npc.group.position.z;

      // Route via Harbor Plaza waypoint if starting west of Alley wall (x < -1)
      let wpX = slotX;
      let wpZ = slotZ;
      if (cx < -1.0 && Math.hypot(slotX - cx, slotZ - cz) > 3.5) {
        wpX = 1.5;
        wpZ = 8.5;
      }

      const dx = wpX - cx;
      const dz = wpZ - cz;
      const dist = Math.hypot(dx, dz);
      const distToSafeCenter = Math.hypot(this.evacPos.x - cx, this.evacPos.z - cz);

      if (distToSafeCenter <= 2.75) {
        if (!this.evacuatedSet.has(npc.name)) {
          this.evacuatedSet.add(npc.name);
          if (this.evacuatedSet.size >= Math.max(1, this.npcs.length - 1) && !this.evacBonusPaid) {
            this.evacBonusPaid = true;
            this.cb.onReward(60, 'All Citizens Safely inside Emerald Shelter! +60✦');
          }
        }
        npc.group.rotation.y = Math.atan2(this.kaijuPos.x - cx, this.kaijuPos.z - cz);
      } else if (dist > 0.25) {
        const spd = 5.6;
        const nx = cx + (dx / dist) * spd * dt;
        const nz = cz + (dz / dist) * spd * dt;
        const ny = this.world.getGroundHeight(nx, nz, npc.group.position.y);
        npc.group.position.set(nx, ny + Math.abs(Math.sin(elapsed * 14 + npc.phase)) * 0.08, nz);
        npc.group.rotation.y = Math.atan2(dx, dz);
      }
    }
    this.evacIndex = this.evacuatedSet.size;
  }

  public getHudState(): KaijuHudState {
    const evacTotal = Math.max(1, this.npcs.length - (this.defenderNpc ? 1 : 0));
    return {
      phase: this.phase,
      alertIntensity: this.alertIntensity,
      kaijuName: this.activeVariant.name,
      district: this.activeVariant.district,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      evacuatedCount: Math.min(evacTotal, this.evacIndex),
      evacTotal,
      defenderName: this.defenderNpc?.name ?? 'June',
      nextAlertSec: this.phase === 'calm' ? Math.max(0, Math.ceil(this.phaseTimer)) : 0,
      defeatedCount: this.defeatedCount,
      bannerText: this.bannerText,
    };
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    windWallsActive: boolean
  ): void {
    // Smooth Red Alert & Shelter Dome power-up transition
    const playerInShelter = this.isInsideSafeZone(playerPos);
    const targetAlert = this.phase === 'warning' || this.phase === 'active' ? 1.0 : 0.0;
    this.alertIntensity += (targetAlert - this.alertIntensity) * Math.min(1, dt * 3.5);
    const shelterPulse = playerInShelter ? 0.16 + Math.sin(elapsed * 4.2) * 0.04 : 0.02;
    this.shelterDomeMat.opacity = Math.max(shelterPulse, 0.02 + this.alertIntensity * (0.28 + Math.sin(elapsed * 4.5) * 0.06));
    this.shelterRingMat.opacity = (playerInShelter ? 0.64 : 0.32) + this.alertIntensity * 0.58;

    // 1. Phase state machine
    if (this.phase === 'calm') {
      if (!this.chillMode) {
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) {
          this.triggerKaijuNow();
        }
      }
    } else if (this.phase === 'warning') {
      this.phaseTimer -= dt;
      this.updateEvacuationAndAlly(dt, elapsed);
      if (this.phaseTimer <= 0) {
        this.phase = 'active';
        this.kaijuGroup.position.copy(this.kaijuPos);
        this.kaijuGroup.visible = true;
        this.bannerText = `⚠ KAIJU BREACH · Fight ${this.activeVariant.name} at ${this.activeVariant.district}!`;
        this.spawnExpandingRing(this.kaijuPos.clone().setY(0.18), this.activeVariant.glowHex, 14.0, 0.55);
        this.cb.onShake(0.45);
        this.cb.onKaijuSpawn(this.activeVariant.name);
      }
    } else if (this.phase === 'active') {
      this.updateEvacuationAndAlly(dt, elapsed);

      // Kaiju idle + hit-flash + facing
      if (this.hitFlashTimer > 0) {
        this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
        if (this.hitFlashTimer <= 0) {
          this.kaijuGlowMat.emissiveIntensity = 2.5;
          this.kaijuGroup.scale.setScalar(1.0);
        } else {
          const punch = 1 + (this.hitFlashTimer / 0.12) * 0.08;
          this.kaijuGroup.scale.set(punch, 1 - (punch - 1) * 0.5, punch);
        }
      }

      const toP = playerPos.clone().sub(this.kaijuPos);
      const distP = Math.hypot(toP.x, toP.z);
      if (playerPos.y < 10.0 && distP < 42.0) {
        const targetYaw = Math.atan2(toP.x, toP.z);
        const diff = Math.atan2(
          Math.sin(targetYaw - this.kaijuGroup.rotation.y),
          Math.cos(targetYaw - this.kaijuGroup.rotation.y)
        );
        this.kaijuGroup.rotation.y += diff * Math.min(1, 2.4 * dt);
      }
      this.kaijuTailPivot.rotation.y = Math.sin(elapsed * 2.4) * 0.34;
      if (this.slamTelegraph) {
        // Dramatic overhead arm-raise telegraph before Seismic Slam!
        const slamProg = 1 - Math.max(0, this.slamTelegraph.timer) / this.slamTelegraph.duration;
        const raiseX = -0.25 - Math.sin(Math.min(1, slamProg) * Math.PI * 0.65) * 1.95;
        this.kaijuArmL.rotation.x = raiseX;
        this.kaijuArmR.rotation.x = raiseX;
        this.kaijuGlowMat.emissiveIntensity = 3.2 + slamProg * 1.8;
      } else {
        this.kaijuArmL.rotation.x = Math.sin(elapsed * 2.2) * 0.28 - 0.15;
        this.kaijuArmR.rotation.x = -Math.sin(elapsed * 2.2) * 0.28 - 0.15;
      }
      this.kaijuRingOuter.rotation.z += dt * (this.slamTelegraph ? 2.4 : 1.1);
      this.kaijuRingInner.rotation.z -= dt * (this.volleyTelegraph ? 3.2 : 1.5);
      this.kaijuCore.scale.setScalar(
        (this.volleyTelegraph ? 1.22 : 0.95) + Math.sin(elapsed * (this.volleyTelegraph ? 14.0 : 3.8)) * 0.12
      );

      // Seismic Slam with clear 1.35s dual-ring telegraph (exact danger perimeter + filling ring; jumpable!)
      if (this.slamTelegraph) {
        this.slamTelegraph.timer -= dt;
        const p = 1 - Math.max(0, this.slamTelegraph.timer) / this.slamTelegraph.duration;
        this.slamTelegraph.innerRing.scale.setScalar(0.8 + p * 8.4);
        (this.slamTelegraph.outerRing.material as THREE.MeshBasicMaterial).opacity =
          0.45 + Math.sin(elapsed * 18) * 0.25;
        if (this.slamTelegraph.timer <= 0) {
          this.scene.remove(this.slamTelegraph.innerRing, this.slamTelegraph.outerRing);
          this.slamTelegraph.innerRing.geometry.dispose();
          (this.slamTelegraph.innerRing.material as THREE.Material).dispose();
          this.slamTelegraph.outerRing.geometry.dispose();
          (this.slamTelegraph.outerRing.material as THREE.Material).dispose();
          this.slamTelegraph = null;
          this.kaijuGlowMat.emissiveIntensity = 2.5;
          this.spawnExpandingRing(this.kaijuPos.clone().setY(0.18), '#ff3858', 11.8, 0.48);
          this.cb.onShake(0.42);
          if (playerPos.y < this.kaijuPos.y + 1.05 && distP < 9.2) {
            this.cb.onDamagePlayer(18);
          }
        }
      } else if (!this.volleyTelegraph && playerPos.y < 10.0 && distP < 16.5) {
        this.kaijuSlamCooldown -= dt;
        if (this.kaijuSlamCooldown <= 0) {
          this.kaijuSlamCooldown = 6.8;
          const innerGeo = new THREE.RingGeometry(0.92, 1.15, 36);
          const innerMat = new THREE.MeshBasicMaterial({
            color: '#ff2848',
            transparent: true,
            opacity: 0.82,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const innerRing = new THREE.Mesh(innerGeo, innerMat);
          innerRing.rotation.x = -Math.PI / 2;
          innerRing.position.set(this.kaijuPos.x, this.kaijuPos.y + 0.12, this.kaijuPos.z);

          const outerGeo = new THREE.RingGeometry(8.95, 9.3, 48);
          const outerMat = new THREE.MeshBasicMaterial({
            color: '#ff6a7e',
            transparent: true,
            opacity: 0.65,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const outerRing = new THREE.Mesh(outerGeo, outerMat);
          outerRing.rotation.x = -Math.PI / 2;
          outerRing.position.set(this.kaijuPos.x, this.kaijuPos.y + 0.11, this.kaijuPos.z);

          this.scene.add(innerRing, outerRing);
          this.slamTelegraph = { innerRing, outerRing, timer: 1.35, duration: 1.35 };
        }
      }

      // Focused Kaiju Plasma Orb with 0.65s glowing chest charge telegraph (deflectable by Wind Walls!)
      if (this.volleyTelegraph) {
        this.volleyTelegraph.timer -= dt;
        const vp = 1 - Math.max(0, this.volleyTelegraph.timer) / this.volleyTelegraph.duration;
        this.volleyTelegraph.halo.scale.setScalar(1.8 - vp * 1.15);
        this.volleyTelegraph.halo.rotation.z += dt * 7.5;
        if (this.volleyTelegraph.timer <= 0) {
          this.scene.remove(this.volleyTelegraph.halo);
          this.volleyTelegraph.halo.geometry.dispose();
          (this.volleyTelegraph.halo.material as THREE.Material).dispose();
          this.volleyTelegraph = null;

          const origin = new THREE.Vector3(this.kaijuPos.x, this.kaijuPos.y + 4.2, this.kaijuPos.z);
          const aim = playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)).sub(origin).normalize();
          const mesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.4, 10, 10),
            new THREE.MeshBasicMaterial({ color: this.activeVariant.glowHex })
          );
          mesh.position.copy(origin);
          this.scene.add(mesh);
          this.orbs.push({
            mesh,
            pos: origin,
            vel: aim.multiplyScalar(15.2),
            fromAlly: false,
            damage: 14,
            ttl: 3.4,
          });
        }
      } else if (!this.slamTelegraph && playerPos.y < 10.0 && distP < 32.0) {
        this.kaijuVolleyCooldown -= dt;
        if (this.kaijuVolleyCooldown <= 0) {
          this.kaijuVolleyCooldown = 3.9;
          const haloGeo = new THREE.TorusGeometry(0.85, 0.08, 8, 24);
          const haloMat = new THREE.MeshBasicMaterial({
            color: this.activeVariant.glowHex,
            transparent: true,
            opacity: 0.92,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const halo = new THREE.Mesh(haloGeo, haloMat);
          halo.position.set(this.kaijuPos.x, this.kaijuPos.y + 4.2, this.kaijuPos.z);
          halo.lookAt(playerPos.x, playerPos.y + 1.1, playerPos.z);
          this.scene.add(halo);
          this.volleyTelegraph = { halo, timer: 0.65, duration: 0.65 };
        }
      }
    } else if (this.phase === 'cleared') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'calm';
        this.phaseTimer = this.rollCalmInterval();
        this.bannerText = '';
        this.releaseEvacuees();
      }
    }

    // 2. Active Projectiles (Defender Ally plasma + Deflectable Kaiju orbs)
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      o.ttl -= dt;
      o.pos.addScaledVector(o.vel, dt);
      o.mesh.position.copy(o.pos);
      let remove = o.ttl <= 0;

      if (o.fromAlly) {
        if (this.phase === 'active' && o.pos.distanceTo(this.kaijuPos.clone().setY(3.2)) < 2.8) {
          this.hitFlashTimer = 0.22;
          this.damageKaiju(o.damage, 'DEFLECT COUNTER!');
          remove = true;
        }
      } else {
        const distShelter = Math.hypot(o.pos.x - this.evacPos.x, o.pos.z - this.evacPos.z);
        const dPlayer = o.pos.distanceTo(new THREE.Vector3(playerPos.x, playerPos.y + 1.0, playerPos.z));
        if (distShelter < 3.85 && o.pos.y < 4.5) {
          this.spawnExpandingRing(o.pos.clone().setY(1.2), '#5effb8', 1.4, 0.25);
          remove = true;
        } else if (windWallsActive && dPlayer < 2.75) {
          o.fromAlly = true;
          o.vel.copy(this.kaijuPos.clone().setY(3.5).sub(o.pos).normalize().multiplyScalar(25.5));
          o.damage = 115;
          (o.mesh.material as THREE.MeshBasicMaterial).color.set('#63ffea');
          this.spawnExpandingRing(o.pos.clone(), '#63ffea', 2.4, 0.28);
          this.cb.onDamageEvent(o.pos.clone(), 0, 'KAIJU DEFLECT!');
          this.cb.onStylePoints(480, 'Kaiju Orb Deflect!');
          this.cb.onShake(0.26);
        } else if (dPlayer < 0.95) {
          this.cb.onDamagePlayer(o.damage);
          remove = true;
        }
      }

      if (remove) {
        this.scene.remove(o.mesh);
        o.mesh.geometry.dispose();
        (o.mesh.material as THREE.Material).dispose();
        this.orbs.splice(i, 1);
      }
    }

    // 3. Burst Effects cleanup
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.ttl -= dt;
      const p = 1 - Math.max(0, fx.ttl) / fx.maxTtl;
      fx.update(p, dt);
      if (fx.ttl <= 0) {
        this.scene.remove(fx.mesh);
        this.effects.splice(i, 1);
      }
    }
  }
}
