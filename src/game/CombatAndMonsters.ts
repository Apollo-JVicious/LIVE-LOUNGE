import * as THREE from 'three';
import type { MonsterArchetype, MonsterHUDTarget } from '../types.ts';
import { getUnlockedSwordsForLevel } from './StoryCampaign.ts';

export { getUnlockedSwordsForLevel };

const MAX_ACTIVE_DUELISTS = 2;

export interface SlashExecutionResult {
  didSlash: boolean;
  queued: boolean;
  stage: 1 | 2 | 3;
  aimYawRad: number;
  hitCount: number;
  killedCount: number;
  lungeSpeed: number;
  message: string;
}

export interface MartialExecutionResult {
  didStrike: boolean;
  queued: boolean;
  stage: 1 | 2 | 3 | 4;
  aimYawRad: number;
  hitCount: number;
  killedCount: number;
  lungeSpeed: number;
  isCounterKick?: boolean;
  message: string;
}

export interface PerfectDodgeResult {
  triggered: boolean;
  sourceLabel: string;
}

interface MonsterActor {
  id: string;
  name: string;
  district: string;
  archetype: MonsterArchetype;
  spawn: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  rewardSparks: number;
  alive: boolean;
  respawnTimer: number;
  attackCooldown: number;
  telegraphTimer: number;
  windupTimer: number;
  staggerTimer: number;
  hitFlashTimer: number;
  isActiveDuelist: boolean;
  circleDir: 1 | -1;
  baseScale: number;
  mesh: THREE.Group;
  phase: number;
}

interface ActiveProjectile {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fromEnemy: boolean;
  damage: number;
  ttl: number;
  maxTtl: number;
  label?: string;
  hitSet?: Set<string>;
}

interface ActiveEffect {
  mesh: THREE.Object3D;
  ttl: number;
  maxTtl: number;
  update: (t: number, dt: number) => void;
}

export class CombatAndMonstersController {
  public swordEquipped = false;
  public slashStage = 0; // 1, 2, 3
  public windWallsActive = false;
  public windWallTtl = 0;

  public railGrinding = false;
  public railAngle = 0;
  public chillMode = false;
  public auraEmpower = false;
  public auraColorHex = '#5cf2ff';

  public playerHp = 100;
  public playerMaxHp = 100;
  public playerLevel = 1;
  public damageMultiplier = 1.0;
  public unlockedSwords = 1;
  public unlockedOrbs = 0;
  public combatStanceTtl = 0;
  private manualSheatheGrace = 0;
  public pulseCooldown = 0;
  public vortexCooldown = 0;
  public starfallCooldown = 0;
  public slainCount = 0;
  public styleScore = 0;
  public styleLabel = '';

  public bossHp = 1000;
  public readonly bossMaxHp = 1000;
  public bossAlive = true;

  public readonly safeZonePos = new THREE.Vector3(5.2, 0.06, 5.2);
  public readonly safeZoneRadius = 3.7;
  private lastSafeZonePlayer = false;
  private readonly hordeClearedAt = new Map<string, number>();

  public onDamageEvent?: (worldPos: THREE.Vector3, amount: number, label?: string) => void;
  public onBufferedSlash?: (res: SlashExecutionResult) => void;
  public onBufferedMartial?: (res: MartialExecutionResult) => void;
  public onMonsterSlain?: (archetype: MonsterArchetype | 'boss', name: string, pos: THREE.Vector3) => void;
  public onHordeCleared?: (groupKey: string, label: string) => void;
  public onCombatHit?: (resonanceGain: number) => void;
  public onPlayerDowned?: () => void;
  public externalBossHook?: {
    getPos: () => THREE.Vector3 | null;
    getRadius: () => number;
    damage: (dmg: number, label?: string) => boolean;
  };

  public readonly monsters: MonsterActor[] = [];
  public bossGroup: THREE.Group;
  public readonly bossSpawn = new THREE.Vector3(-32, 0.25, 52);

  // Interactive Rooftop Sky Dojo Wing-Chun Training Dummy (Muk Yan Jong)
  public readonly dojoDummyPos = new THREE.Vector3(0, 17.6, 2.6);
  private dojoDummyGroup!: THREE.Group;
  private dojoDummyPivot!: THREE.Group;
  private dojoTelegraphRing!: THREE.Mesh;
  private dojoRockX = 0;
  private dojoRockZ = 0;
  private dojoRockVelX = 0;
  private dojoRockVelZ = 0;
  private dojoHitFlashTimer = 0;
  private dojoComboHits = 0;
  private dojoComboDmg = 0;
  private dojoComboResetTtl = 0;
  private dojoTelegraphCycle = 2.6;
  private dojoTelegraphTimer = 0;

  // Perfect Dodge Slow-Mo & Flash Counter-Kick state
  public perfectDodgeSlowTimer = 0;
  public dodgeInvulnTimer = 0;
  public counterKickWindow = 0;
  private perfectDodgeCooldown = 0;

  private readonly psychicRoot = new THREE.Group();
  private readonly bladeMesh: THREE.Group;
  private readonly remoteModel: THREE.Group;
  private readonly katanaModel: THREE.Group;
  private readonly bladeMeshes: THREE.Group[] = [];
  private readonly bladeOffsetsCur: THREE.Vector3[] = [];
  private readonly gravityOrbs: THREE.Group[] = [];
  private gravityOrbCooldown = 0.8;
  private gravityOrbShotIdx = 0;
  private readonly haloRing: THREE.Mesh;
  private readonly orbitTrailMesh: THREE.Mesh;
  private readonly windWallMeshes: THREE.Mesh[] = [];
  private readonly windWallLight: THREE.PointLight;

  private readonly tkProps: Array<{ mesh: THREE.Mesh; home: THREE.Vector3; vel: THREE.Vector3; held: boolean }> = [];
  private heldTkProp: { mesh: THREE.Mesh; home: THREE.Vector3; vel: THREE.Vector3; held: boolean } | null = null;

  private readonly projectiles: ActiveProjectile[] = [];
  private readonly effects: ActiveEffect[] = [];

  private orbitAngle = 0;
  private orbitSparkTimer = 0;
  // Combo flow builds Resonance surge without mutating unlocked weapon counts mid-fight.
  private streak = 0;
  private focusTime = 0;
  private countedWaves = new WeakSet<Set<string>>();
  private landedSwing(ids: Set<string>) {
    if (this.countedWaves.has(ids)) return;
    this.countedWaves.add(ids);
    this.focusTime = 5.5;
    this.streak = Math.min(20, this.streak + 1);
  }
  public get liveBlades() { return Math.max(1, Math.min(3, this.unlockedSwords)); }
  public get liveOrbs() { return 0; }
  private orbitPassiveTimer = 0.25;
  private styleDecay = 0;
  private lastAttackTtl = 0;

  private slashCooldown = 0;
  private comboResetTtl = 0;
  private queuedSlash = false;
  private queuedTargetPos: THREE.Vector3 | null = null;
  private martialStage: 1 | 2 | 3 | 4 = 1;
  private martialCooldown = 0;
  private martialComboResetTtl = 0;
  private queuedMartial = false;
  private queuedMartialTargetPos: THREE.Vector3 | null = null;
  private slashSwingT = 1;
  private slashSwingDuration = 0.24;
  private slashAimYaw = 0;
  private slashTilt = 0.4;
  private slashDirSign = 1;
  private readonly bladeOffsetCur = new THREE.Vector3(0.92, 1.25, 0);
  private hitstopTimer = 0;
  private lastCamYawDeg = 180;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly onReward: (sparks: number, msg: string) => void,
    private readonly onShake: (amount: number) => void
  ) {
    // 1. Psychic Floating Primary Weapon (Lv.1 Psychic Remote -> Lv.2+ Astral Katanas up to 3 MAX)
    this.bladeMesh = new THREE.Group();
    this.remoteModel = this.buildPsychicRemoteMesh();
    this.katanaModel = this.buildPsychicKatanaMesh();
    this.katanaModel.visible = false;
    this.bladeMesh.add(this.remoteModel, this.katanaModel);
    this.bladeMeshes.push(this.bladeMesh);
    this.bladeOffsetsCur.push(new THREE.Vector3(0.92, 1.25, 0));
    for (let i = 1; i < 5; i++) {
      const extra = this.buildPsychicKatanaMesh();
      extra.visible = false;
      this.bladeMeshes.push(extra);
      this.bladeOffsetsCur.push(new THREE.Vector3(Math.cos(i) * 0.96, 1.25, Math.sin(i) * 0.96));
    }
    for (let i = 0; i < 3; i++) {
      const orb = this.buildGravityOrbMesh();
      orb.visible = false;
      this.gravityOrbs.push(orb);
    }
    this.haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.006, 8, 64),
      new THREE.MeshBasicMaterial({
        color: '#6df5ff',
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.haloRing.rotation.x = Math.PI / 2;

    const orbitTrailGeo = new THREE.RingGeometry(0.84, 1.06, 28, 1, 0, Math.PI * 0.72);
    const orbitTrailMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uBoost: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBoost;
        varying vec2 vUv;
        void main() {
          float head = pow(clamp(vUv.x, 0.0, 1.0), 2.1);
          float radial = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159);
          float alpha = head * radial * (0.42 + uBoost * 0.42);
          vec3 col = mix(vec3(0.22, 0.76, 1.0), vec3(0.82, 0.99, 1.0), head);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.orbitTrailMesh = new THREE.Mesh(orbitTrailGeo, orbitTrailMat);
    this.orbitTrailMesh.rotation.x = -Math.PI / 2;
    this.orbitTrailMesh.position.y = 1.24;

    this.psychicRoot.add(...this.bladeMeshes, ...this.gravityOrbs, this.haloRing, this.orbitTrailMesh);

    const wallGeo = new THREE.CylinderGeometry(1.95, 2.12, 1.32, 22, 1, true, -Math.PI * 0.24, Math.PI * 0.48);
    const windMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float edgeX = sin(vUv.x * 3.14159);
          float edgeY = sin(vUv.y * 3.14159);
          float w1 = 0.5 + 0.5 * sin(vUv.y * 22.0 + vUv.x * 12.0 - uTime * 13.0);
          float w2 = 0.5 + 0.5 * sin(vUv.y * 38.0 - vUv.x * 18.0 - uTime * 19.0);
          float ribbon = smoothstep(0.46, 0.96, w1 * 0.62 + w2 * 0.46);
          float streaks = 0.12 + 0.88 * ribbon;
          float alpha = pow(max(edgeX * edgeY, 0.0), 1.65) * streaks * 0.24;
          vec3 col = mix(vec3(0.16, 0.78, 0.84), vec3(0.68, 0.96, 0.98), ribbon);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    for (let i = 0; i < 2; i++) {
      const wm = new THREE.Mesh(wallGeo, windMat);
      wm.visible = false;
      this.psychicRoot.add(wm);
      this.windWallMeshes.push(wm);
    }

    this.windWallLight = new THREE.PointLight('#6bf7ea', 0, 8);
    this.psychicRoot.add(this.windWallLight);
    this.psychicRoot.visible = false;
    this.scene.add(this.psychicRoot);

    // 2. Telekinesis Interactive Crates / Spheres around Downtown & Alley
    for (const [tx, ty, tz, col] of [
      [-5.2, 0.5, 6.2, '#b8763e'],
      [-5.6, 0.5, 11.5, '#6a96a8'],
      [6.06, 0.5, 9.15, '#c78c46'],
      [25.5, 0.6, 12.2, '#8cb87a'],
    ] as Array<[number, number, number, string]>) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.75, 0.75),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.65 })
      );
      m.position.set(tx, ty, tz);
      m.castShadow = true;
      this.scene.add(m);
      this.tkProps.push({ mesh: m, home: m.position.clone(), vel: new THREE.Vector3(), held: false });
    }

    // 3. 12 Canonical Wild Alley & Frontier Monsters
    this.spawnCanonicalWildMonsters();

    // 4. Obsidian Titan Boss in Cavern
    this.bossGroup = this.buildObsidianTitan();
    this.bossGroup.position.copy(this.bossSpawn);
    this.scene.add(this.bossGroup);

    // 5. Interactive Rooftop Sky Dojo Wooden Dummy (Muk Yan Jong)
    this.buildDojoTrainingDummy();
  }

  private buildDojoTrainingDummy(): void {
    const g = new THREE.Group();
    g.position.copy(this.dojoDummyPos);

    const darkIron = new THREE.MeshStandardMaterial({ color: '#1b202d', roughness: 0.45, metalness: 0.72 });
    const teakWood = new THREE.MeshStandardMaterial({ color: '#9c6838', roughness: 0.62, metalness: 0.08 });
    const wrapBand = new THREE.MeshStandardMaterial({
      color: '#e6c57a',
      emissive: '#75480d',
      emissiveIntensity: 0.28,
      roughness: 0.45,
      metalness: 0.45,
    });
    const crimsonRope = new THREE.MeshStandardMaterial({ color: '#c43648', roughness: 0.72 });

    // Heavy octagonal iron base frame resting on tatami
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.14, 8), darkIron);
    ped.position.y = 0.07;
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);

    // Spring-mounted rocking pivot
    const pivot = new THREE.Group();
    pivot.position.y = 0.14;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.175, 1.56, 12), teakWood);
    trunk.position.y = 0.78;
    trunk.castShadow = true;
    const headCap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), teakWood);
    headCap.position.y = 1.56;
    const headband = new THREE.Mesh(new THREE.TorusGeometry(0.162, 0.025, 6, 16), crimsonRope);
    headband.rotation.x = Math.PI / 2;
    headband.position.y = 1.46;
    const chestBand = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.24, 12), wrapBand);
    chestBand.position.y = 1.06;
    const waistBand = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.172, 0.16, 12), crimsonRope);
    waistBand.position.y = 0.66;
    pivot.add(trunk, headCap, headband, chestBand, waistBand);

    // Classic 3 staggered Wing-Chun Muk Yan Jong wooden arms pointing toward player (-Z)
    const armGeo = new THREE.CylinderGeometry(0.032, 0.044, 0.46, 8);
    for (const [ax, ay, az, ry] of [
      [-0.08, 1.24, -0.22, 0.16],
      [0.08, 1.24, -0.22, -0.16],
      [0.0, 0.96, -0.24, 0.0],
    ] as Array<[number, number, number, number]>) {
      const arm = new THREE.Mesh(armGeo, teakWood);
      arm.position.set(ax, ay, az);
      arm.rotation.set(Math.PI / 2, ry, 0);
      arm.castShadow = true;
      pivot.add(arm);
    }
    // Lower angled wooden sweep leg
    const lowLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.56, 8), teakWood);
    lowLeg.position.set(0, 0.42, -0.24);
    lowLeg.rotation.x = 0.95;
    lowLeg.castShadow = true;
    pivot.add(lowLeg);

    // Golden Sparring Telegraph Ring (pulses periodically so player can practice Perfect Dodge -> Counter-Kick!)
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffd052',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.38, 32), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.visible = false;

    g.add(pivot, ring);
    this.dojoDummyGroup = g;
    this.dojoDummyPivot = pivot;
    this.dojoTelegraphRing = ring;
    this.scene.add(g);
  }

  private buildPsychicRemoteMesh(): THREE.Group {
    const g = new THREE.Group();
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.48, 0.068),
      new THREE.MeshStandardMaterial({
        color: '#191c26',
        emissive: '#0e1929',
        emissiveIntensity: 0.45,
        metalness: 0.5,
        roughness: 0.35,
      })
    );
    const metallicTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.175, 0.495, 0.045),
      new THREE.MeshStandardMaterial({ color: '#45e6ff', emissive: '#1ca8cc', emissiveIntensity: 0.75, metalness: 0.6, roughness: 0.25 })
    );
    metallicTrim.position.z = -0.008;

    const irGem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.055, 0),
      new THREE.MeshStandardMaterial({ color: '#a8ffff', emissive: '#5efaff', emissiveIntensity: 2.6 })
    );
    irGem.position.set(0, 0.28, 0);

    const pwrBtn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.026, 0.025, 10),
      new THREE.MeshStandardMaterial({ color: '#ff486a', emissive: '#ff244e', emissiveIntensity: 2.2 })
    );
    pwrBtn.rotation.x = Math.PI / 2;
    pwrBtn.position.set(-0.04, 0.16, 0.036);

    const dpad = new THREE.Mesh(
      new THREE.TorusGeometry(0.042, 0.012, 6, 16),
      new THREE.MeshStandardMaterial({ color: '#7af7ff', emissive: '#3ee8ff', emissiveIntensity: 1.9 })
    );
    dpad.position.set(0, 0.04, 0.038);

    const keyMat = new THREE.MeshStandardMaterial({ color: '#b4f9ff', emissive: '#55d8ff', emissiveIntensity: 1.6 });
    const k1 = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.02), keyMat);
    k1.position.set(-0.038, -0.08, 0.036);
    const k2 = k1.clone();
    k2.position.set(0.038, -0.08, 0.036);
    const k3 = k1.clone();
    k3.position.set(-0.038, -0.14, 0.036);
    const k4 = k1.clone();
    k4.position.set(0.038, -0.14, 0.036);

    g.add(chassis, metallicTrim, irGem, pwrBtn, dpad, k1, k2, k3, k4);
    g.scale.setScalar(1.45);
    g.rotation.z = Math.PI * 0.18;
    return g;
  }

  private buildPsychicKatanaMesh(): THREE.Group {
    const g = new THREE.Group();

    // 1. Diamond-wrapped Tsuka hilt + Gold Kashira pommel + Brass Fuchi collar
    const gripMat = new THREE.MeshStandardMaterial({ color: '#141722', roughness: 0.52, metalness: 0.2 });
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#f0be56',
      emissive: '#593b0b',
      emissiveIntensity: 0.25,
      metalness: 0.88,
      roughness: 0.22,
    });
    const wrapMat = new THREE.MeshStandardMaterial({
      color: '#20c4e8',
      emissive: '#107898',
      emissiveIntensity: 0.55,
      roughness: 0.35,
    });

    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.31, 8), gripMat);
    hilt.scale.set(0.85, 1.0, 1.18);
    const kashira = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.032, 8), goldMat);
    kashira.position.y = -0.165;
    const fuchi = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.025, 0.028, 8), goldMat);
    fuchi.position.y = 0.145;
    g.add(hilt, kashira, fuchi);

    // Tsuka-ito diamond wrap bands
    for (let i = 0; i < 5; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0045, 5, 8), wrapMat);
      band.position.y = -0.11 + i * 0.052;
      band.rotation.x = Math.PI / 2 + (i % 2 === 0 ? 0.24 : -0.24);
      g.add(band);
    }

    // 2. Sculpted Octagonal Tsuba handguard + luminous inner ring + Habaki blade collar
    const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.092, 0.022, 8), goldMat);
    tsuba.position.y = 0.168;
    const tsubaRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.082, 0.008, 6, 8),
      new THREE.MeshBasicMaterial({ color: '#78f7ff', transparent: true, opacity: 0.85 })
    );
    tsubaRim.rotation.x = Math.PI / 2;
    tsubaRim.position.y = 0.168;
    const habaki = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.056, 0.068), goldMat);
    habaki.position.y = 0.205;
    g.add(tsuba, tsubaRim, habaki);

    // 3. Curved, Tapered Anime Katana Blade (ExtrudeGeometry with authentic sori curve & kissaki tip)
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0.0, 0.0);
    bladeShape.quadraticCurveTo(-0.018, 0.56, -0.058, 1.06); // dark spine (mune) curve
    bladeShape.lineTo(-0.015, 1.19); // razor kissaki tip
    bladeShape.lineTo(0.022, 1.05); // yokote transition
    bladeShape.quadraticCurveTo(0.044, 0.54, 0.054, 0.0); // luminous cutting edge (ha)
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.007,
      bevelSize: 0.006,
      bevelSegments: 2,
      curveSegments: 10,
    });
    bladeGeo.translate(0, 0, -0.008);
    // Rotate so width faces Z and thickness faces X (matching original blade orientation)
    bladeGeo.rotateY(Math.PI / 2);

    const bladeCore = new THREE.Mesh(
      bladeGeo,
      new THREE.MeshStandardMaterial({
        color: '#d8fbff',
        emissive: '#3fe0ff',
        emissiveIntensity: 1.75,
        metalness: 0.62,
        roughness: 0.12,
      })
    );
    bladeCore.position.y = 0.21;
    g.add(bladeCore);

    // Dark obsidian dorsal fuller (mune) along the blade spine for high-contrast anime silhouette
    const spineShape = new THREE.Shape();
    spineShape.moveTo(0.0, 0.0);
    spineShape.quadraticCurveTo(-0.018, 0.56, -0.056, 1.05);
    spineShape.lineTo(-0.036, 1.03);
    spineShape.quadraticCurveTo(-0.002, 0.55, 0.016, 0.0);
    spineShape.closePath();
    const spineGeo = new THREE.ExtrudeGeometry(spineShape, { depth: 0.022, bevelEnabled: false, curveSegments: 10 });
    spineGeo.translate(0, 0, -0.011);
    spineGeo.rotateY(Math.PI / 2);
    const spineMesh = new THREE.Mesh(
      spineGeo,
      new THREE.MeshStandardMaterial({
        color: '#121828',
        emissive: '#0c2742',
        emissiveIntensity: 0.4,
        metalness: 0.78,
        roughness: 0.25,
      })
    );
    spineMesh.position.y = 0.21;
    g.add(spineMesh);

    // Translucent Ethereal Energy Edge Aura Sheath
    const auraMesh = new THREE.Mesh(
      bladeGeo,
      new THREE.MeshBasicMaterial({
        color: '#7ef8ff',
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    auraMesh.position.y = 0.20;
    auraMesh.scale.set(2.1, 1.03, 1.38);
    g.add(auraMesh);

    g.rotation.z = Math.PI / 3;
    return g;
  }

  private buildGravityOrbMesh(): THREE.Group {
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 14, 14),
      new THREE.MeshStandardMaterial({
        color: '#0e071a',
        emissive: '#3e1278',
        emissiveIntensity: 0.9,
        roughness: 0.15,
        metalness: 0.8,
      })
    );
    const corona = new THREE.Mesh(
      new THREE.SphereGeometry(0.19, 14, 14),
      new THREE.MeshBasicMaterial({
        color: '#b46cff',
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.25, 0.014, 6, 28),
      new THREE.MeshBasicMaterial({
        color: '#df9cff',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
      })
    );
    ring.rotation.x = Math.PI * 0.36;
    g.add(core, corona, ring);
    g.userData.ring = ring;
    return g;
  }

  private buildMonsterMesh(arch: MonsterArchetype): THREE.Group {
    const g = new THREE.Group();
    if (arch === 'shadow_stalker') {
      const bodyPivot = new THREE.Group();
      const obsidianMat = new THREE.MeshStandardMaterial({
        color: '#171122',
        emissive: '#380f3c',
        emissiveIntensity: 0.5,
        roughness: 0.34,
        metalness: 0.45,
      });
      const hornMat = new THREE.MeshStandardMaterial({
        color: '#ff2b5c',
        emissive: '#ff174d',
        emissiveIntensity: 2.3,
        roughness: 0.2,
      });
      const clawMat = new THREE.MeshStandardMaterial({
        color: '#2b1936',
        emissive: '#941c49',
        emissiveIntensity: 0.9,
        roughness: 0.28,
        metalness: 0.65,
      });

      // Hunched prowling torso & haunch
      const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.44, 0), obsidianMat);
      torso.scale.set(0.88, 1.02, 1.38);
      torso.position.set(0, 0.92, -0.04);
      torso.rotation.x = 0.44;
      const haunch = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.72, 6), obsidianMat);
      haunch.position.set(0, 0.66, -0.38);
      haunch.rotation.x = -0.62;
      bodyPivot.add(torso, haunch);

      // Dorsal spine fins
      for (let i = 0; i < 3; i++) {
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34 - i * 0.05, 4), clawMat);
        fin.position.set(0, 1.24 - i * 0.14, -0.05 - i * 0.22);
        fin.rotation.x = -0.45;
        bodyPivot.add(fin);
      }

      // Predator skull, crimson eyes & swept glowing horns
      const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 0), obsidianMat);
      head.scale.set(0.86, 0.76, 1.28);
      head.position.set(0, 1.24, 0.44);
      bodyPivot.add(head);

      const spikeGeo = new THREE.ConeGeometry(0.10, 0.46, 5);
      const hornGeo = new THREE.ConeGeometry(0.072, 0.64, 5);
      const upperArmGeo = new THREE.BoxGeometry(0.14, 0.52, 0.16);
      const foreArmGeo = new THREE.BoxGeometry(0.11, 0.46, 0.13);
      const clawGeo = new THREE.ConeGeometry(0.028, 0.22, 4);
      const hindLegGeo = new THREE.BoxGeometry(0.15, 0.56, 0.18);

      for (const side of [-1, 1] as const) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 6, 6), hornMat);
        eye.position.set(side * 0.105, 1.26, 0.66);
        const horn = new THREE.Mesh(hornGeo, hornMat);
        horn.position.set(side * 0.16, 1.46, 0.24);
        horn.rotation.set(-0.98, 0, -side * 0.34);
        const spike = new THREE.Mesh(spikeGeo, clawMat);
        spike.position.set(side * 0.40, 1.24, 0.12);
        spike.rotation.set(-0.28, 0, -side * 0.58);

        const uArm = new THREE.Mesh(upperArmGeo, obsidianMat);
        uArm.position.set(side * 0.36, 0.84, 0.24);
        uArm.rotation.set(0.36, 0, side * 0.18);
        const fArm = new THREE.Mesh(foreArmGeo, clawMat);
        fArm.position.set(side * 0.42, 0.44, 0.42);
        fArm.rotation.set(-0.35, 0, 0);
        for (let c = -1; c <= 1; c++) {
          const claw = new THREE.Mesh(clawGeo, hornMat);
          claw.position.set(side * 0.42 + c * 0.04, 0.20, 0.54);
          claw.rotation.x = Math.PI * 0.65;
          bodyPivot.add(claw);
        }

        const hind = new THREE.Mesh(hindLegGeo, obsidianMat);
        hind.position.set(side * 0.26, 0.36, -0.36);
        hind.rotation.x = -0.25;
        bodyPivot.add(eye, horn, spike, uArm, fArm, hind);
      }

      // Floating shadow wispy aura
      const aura = new THREE.Group();
      const auraMat = new THREE.MeshBasicMaterial({
        color: '#8e2eff',
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const wispRing = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.028, 6, 22), auraMat);
      wispRing.rotation.x = Math.PI / 2;
      wispRing.position.y = 0.22;
      aura.add(wispRing);
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2;
        const wisp = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), auraMat);
        wisp.position.set(Math.cos(ang) * 0.68, 0.55 + (i % 2) * 0.35, Math.sin(ang) * 0.68);
        aura.add(wisp);
      }

      g.add(bodyPivot, aura);
      g.userData = { bodyPivot, aura };
    } else if (arch === 'tempest_wisp') {
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.38, 0),
        new THREE.MeshStandardMaterial({
          color: '#c2ecff',
          emissive: '#3da8ff',
          emissiveIntensity: 2.2,
          roughness: 0.14,
          metalness: 0.3,
        })
      );
      core.position.y = 1.45;
      const innerPrism = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.20, 0),
        new THREE.MeshBasicMaterial({ color: '#e6fbff' })
      );
      core.add(innerPrism);

      const ring1 = new THREE.Mesh(
        new THREE.TorusGeometry(0.68, 0.032, 8, 28),
        new THREE.MeshBasicMaterial({ color: '#7ae6ff' })
      );
      ring1.position.y = 1.45;
      ring1.rotation.x = Math.PI / 2;

      const ring2 = new THREE.Mesh(
        new THREE.TorusGeometry(0.84, 0.026, 8, 28),
        new THREE.MeshBasicMaterial({ color: '#8f9dff' })
      );
      ring2.position.y = 1.45;
      ring2.rotation.set(Math.PI / 6, Math.PI / 3, 0);

      const ring3 = new THREE.Mesh(
        new THREE.TorusGeometry(0.54, 0.024, 8, 24),
        new THREE.MeshBasicMaterial({ color: '#a8fff4' })
      );
      ring3.position.y = 1.45;
      ring3.rotation.set(0, 0, Math.PI / 3);

      const shardsPivot = new THREE.Group();
      shardsPivot.position.y = 1.45;
      const shardMat = new THREE.MeshStandardMaterial({
        color: '#a8efff',
        emissive: '#45caff',
        emissiveIntensity: 1.9,
        roughness: 0.18,
      });
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2;
        const shard = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.36, 4), shardMat);
        shard.position.set(Math.cos(ang) * 0.98, Math.sin(ang * 2) * 0.12, Math.sin(ang) * 0.98);
        shard.rotation.set(Math.PI / 2, 0, -ang);
        shardsPivot.add(shard);
      }

      g.add(core, ring1, ring2, ring3, shardsPivot);
      g.userData = { core, ring1, ring2, ring3, shardsPivot };
    } else {
      // Armored Volcanic Basalt Golem (faceted samurai/guardian silhouette)
      const bodyPivot = new THREE.Group();
      const rockMat = new THREE.MeshStandardMaterial({
        color: '#251e22',
        emissive: '#38120c',
        emissiveIntensity: 0.28,
        roughness: 0.78,
        metalness: 0.28,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: '#46373f',
        roughness: 0.48,
        metalness: 0.52,
      });
      const magmaMat = new THREE.MeshStandardMaterial({
        color: '#ff7b29',
        emissive: '#ff521a',
        emissiveIntensity: 2.4,
        roughness: 0.22,
      });
      const visorMat = new THREE.MeshStandardMaterial({
        color: '#ffd966',
        emissive: '#ff9d1a',
        emissiveIntensity: 2.8,
        roughness: 0.14,
      });

      // Tapered armored torso + layered chest breastplate & volcanic rune core
      const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 0.42, 6), trimMat);
      waist.position.y = 0.88;
      const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.76, 0), rockMat);
      torso.scale.set(1.18, 1.04, 0.86);
      torso.position.y = 1.46;
      const breastplate = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.52, 0.68, 6), trimMat);
      breastplate.position.set(0, 1.54, 0.18);
      breastplate.scale.set(1.14, 1.0, 0.62);
      const magmaCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), magmaMat);
      magmaCore.position.set(0, 1.52, 0.56);
      const coreFrame = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.045, 6, 6), magmaMat);
      coreFrame.position.set(0, 1.52, 0.52);

      // Sculpted horned volcanic helm + slanted glowing visor
      const helm = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), rockMat);
      helm.scale.set(1.12, 0.96, 1.06);
      helm.position.set(0, 2.26, 0.12);
      const helmCrest = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.48, 4), trimMat);
      helmCrest.position.set(0, 2.58, 0.08);
      helmCrest.rotation.x = -0.35;
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.085, 0.12), visorMat);
      visor.position.set(0, 2.25, 0.42);
      bodyPivot.add(waist, torso, breastplate, magmaCore, coreFrame, helm, helmCrest, visor);

      const thighGeo = new THREE.CylinderGeometry(0.24, 0.19, 0.52, 6);
      const greaveGeo = new THREE.CylinderGeometry(0.22, 0.28, 0.56, 6);
      const kneeGeo = new THREE.OctahedronGeometry(0.16, 0);
      const pauldronOuterGeo = new THREE.ConeGeometry(0.46, 0.78, 5);
      const uArmGeo = new THREE.CylinderGeometry(0.18, 0.15, 0.58, 6);
      const gauntletGeo = new THREE.CylinderGeometry(0.24, 0.28, 0.72, 6);
      const hornGeo = new THREE.ConeGeometry(0.085, 0.48, 4);

      for (const side of [-1, 1] as const) {
        const thigh = new THREE.Mesh(thighGeo, rockMat);
        thigh.position.set(side * 0.38, 0.68, 0);
        const greave = new THREE.Mesh(greaveGeo, trimMat);
        greave.position.set(side * 0.40, 0.28, 0.04);
        const knee = new THREE.Mesh(kneeGeo, magmaMat);
        knee.position.set(side * 0.40, 0.52, 0.22);

        const gHorn = new THREE.Mesh(hornGeo, magmaMat);
        gHorn.position.set(side * 0.28, 2.46, 0.16);
        gHorn.rotation.set(0.22, 0, -side * 0.48);

        // Floating layered obsidian shoulder pauldrons + magma vents
        const shoulder = new THREE.Mesh(pauldronOuterGeo, trimMat);
        shoulder.position.set(side * 1.04, 1.98, 0.04);
        shoulder.rotation.z = side * 0.52;
        const shVent = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), magmaMat);
        shVent.position.set(side * 0.94, 1.84, 0.28);

        const uArm = new THREE.Mesh(uArmGeo, rockMat);
        uArm.position.set(side * 1.02, 1.36, 0.10);
        const gauntlet = new THREE.Mesh(gauntletGeo, trimMat);
        gauntlet.position.set(side * 1.06, 0.76, 0.24);
        const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.042, 6, 6), magmaMat);
        cuff.rotation.x = Math.PI / 2;
        cuff.position.set(side * 1.06, 0.56, 0.26);

        bodyPivot.add(thigh, greave, knee, gHorn, shoulder, shVent, uArm, gauntlet, cuff);
      }

      g.add(bodyPivot);
      g.userData = { bodyPivot, magmaCore };
    }
    this.enableOpaqueShadows(g);
    return g;
  }

  private enableOpaqueShadows(group: THREE.Group): void {
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      m.castShadow = !(mat && mat.transparent);
    });
  }

  private buildObsidianTitan(): THREE.Group {
    const g = new THREE.Group();
    const obsidianBody = new THREE.MeshStandardMaterial({
      color: '#15101d',
      emissive: '#340b1d',
      emissiveIntensity: 0.42,
      roughness: 0.34,
      metalness: 0.64,
    });
    const armorPlate = new THREE.MeshStandardMaterial({
      color: '#261c34',
      emissive: '#220b28',
      emissiveIntensity: 0.32,
      roughness: 0.26,
      metalness: 0.78,
    });
    const goldTrim = new THREE.MeshStandardMaterial({
      color: '#e6a844',
      emissive: '#753c0b',
      emissiveIntensity: 0.35,
      roughness: 0.24,
      metalness: 0.88,
    });
    const magmaFissure = new THREE.MeshStandardMaterial({
      color: '#ff5d38',
      emissive: '#ff3414',
      emissiveIntensity: 2.75,
      roughness: 0.18,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: '#ff3666',
      emissive: '#ff123d',
      emissiveIntensity: 3.1,
    });

    // Armored waist, tasset plates & colossal tapered greaves
    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 1.08, 0.96, 6), obsidianBody);
    waist.position.y = 1.82;
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.085, 6, 6), goldTrim);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 2.04;
    const frontTasset = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.92, 4), armorPlate);
    frontTasset.position.set(0, 1.54, 0.88);
    frontTasset.rotation.x = Math.PI;
    g.add(waist, belt, frontTasset);

    const thighGeo = new THREE.CylinderGeometry(0.42, 0.34, 0.94, 6);
    const greaveGeo = new THREE.CylinderGeometry(0.38, 0.48, 0.96, 6);
    const kneePlateGeo = new THREE.OctahedronGeometry(0.28, 0);
    const pauldronGeo = new THREE.ConeGeometry(0.96, 1.88, 5);
    const pauldronCapGeo = new THREE.DodecahedronGeometry(0.82, 0);
    const uArmGeo = new THREE.CylinderGeometry(0.32, 0.26, 1.24, 6);
    const fArmGeo = new THREE.CylinderGeometry(0.38, 0.46, 1.38, 6);
    const bladeFinGeo = new THREE.ConeGeometry(0.18, 1.15, 4);
    const hornGeo = new THREE.ConeGeometry(0.18, 1.52, 5);
    const subHornGeo = new THREE.ConeGeometry(0.11, 0.96, 4);

    for (const side of [-1, 1] as const) {
      const thigh = new THREE.Mesh(thighGeo, obsidianBody);
      thigh.position.set(side * 0.76, 1.28, 0);
      const greave = new THREE.Mesh(greaveGeo, armorPlate);
      greave.position.set(side * 0.78, 0.48, 0.08);
      const knee = new THREE.Mesh(kneePlateGeo, magmaFissure);
      knee.position.set(side * 0.78, 0.96, 0.42);
      const ankleRing = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.055, 6, 6), goldTrim);
      ankleRing.rotation.x = Math.PI / 2;
      ankleRing.position.set(side * 0.78, 0.22, 0.08);

      // Floating detached armored shoulder pauldrons + glowing shoulder cores
      const pauldron = new THREE.Mesh(pauldronGeo, armorPlate);
      pauldron.position.set(side * 2.12, 4.02, 0);
      pauldron.rotation.z = side * 0.48;
      const pauldronRim = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.06, 6, 6), goldTrim);
      pauldronRim.position.set(side * 1.98, 3.74, 0);
      pauldronRim.rotation.set(Math.PI / 2, 0, side * 0.48);
      const pauldronCap = new THREE.Mesh(pauldronCapGeo, obsidianBody);
      pauldronCap.position.set(side * 1.84, 3.72, 0.06);
      const shoulderVent = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), magmaFissure);
      shoulderVent.position.set(side * 1.78, 3.64, 0.56);

      // Articulated armored arms + glowing forearm energy blades
      const uArm = new THREE.Mesh(uArmGeo, obsidianBody);
      uArm.position.set(side * 2.04, 2.78, 0.12);
      const fArm = new THREE.Mesh(fArmGeo, armorPlate);
      fArm.position.set(side * 2.14, 1.56, 0.34);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.07, 6, 6), magmaFissure);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(side * 2.14, 1.18, 0.36);
      const armBlade = new THREE.Mesh(bladeFinGeo, magmaFissure);
      armBlade.position.set(side * 2.48, 1.52, 0.28);
      armBlade.rotation.z = -side * 0.38;

      // Dual swept volcanic oni horns on crown helm
      const horn = new THREE.Mesh(hornGeo, magmaFissure);
      horn.position.set(side * 0.58, 5.34, 0.04);
      horn.rotation.set(0.28, 0, -side * 0.42);
      const subHorn = new THREE.Mesh(subHornGeo, goldTrim);
      subHorn.position.set(side * 0.42, 4.92, 0.32);
      subHorn.rotation.set(0.52, 0, -side * 0.58);

      g.add(
        thigh,
        greave,
        knee,
        ankleRing,
        pauldron,
        pauldronRim,
        pauldronCap,
        shoulderVent,
        uArm,
        fArm,
        cuff,
        armBlade,
        horn,
        subHorn
      );
    }

    // Towering sculpted obsidian breastplate, rib vents & burning heart core
    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(1.48, 0), obsidianBody);
    torso.scale.set(1.26, 1.16, 0.92);
    torso.position.y = 3.04;
    const chestArmor = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 0.96, 1.48, 6), armorPlate);
    chestArmor.position.set(0, 3.16, 0.24);
    chestArmor.scale.set(1.18, 1.0, 0.68);
    const magmaCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.76, 0), magmaFissure);
    magmaCore.position.set(0, 3.16, 0.92);
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.075, 6, 6), goldTrim);
    coreRing.position.set(0, 3.16, 0.88);
    const fissure1 = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 1.38), magmaFissure);
    fissure1.position.set(0, 3.12, 0.18);
    fissure1.rotation.z = 0.48;
    const fissure2 = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 1.38), magmaFissure);
    fissure2.position.set(0, 3.12, 0.18);
    fissure2.rotation.z = -0.48;

    // Sculpted Armored Oni / Mecha Crown Helm + Glowing Slanted Visor
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), armorPlate);
    head.scale.set(0.96, 1.18, 0.98);
    head.position.set(0, 4.58, 0.16);
    const browPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.56, 0.22, 6), goldTrim);
    browPlate.position.set(0, 4.86, 0.24);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.13, 0.16), visorMat);
    visor.position.set(0, 4.60, 0.68);
    const centerCrest = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.84, 4), goldTrim);
    centerCrest.position.set(0, 5.28, 0.32);
    centerCrest.rotation.x = 0.28;

    // Orbiting counter-rotating runic rings with diamond nodes + dorsal volcanic halo
    const makeRunicRing = (radius: number, tube: number, color: string, nodes: number) => {
      const rGroup = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92 });
      rGroup.add(new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 36), mat));
      const nodeGeo = new THREE.OctahedronGeometry(tube * 2.4, 0);
      for (let i = 0; i < nodes; i++) {
        const a = (i / nodes) * Math.PI * 2;
        const n = new THREE.Mesh(nodeGeo, mat);
        n.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
        rGroup.add(n);
      }
      return rGroup;
    };

    const ringOuter = makeRunicRing(2.82, 0.08, '#ff7340', 8);
    ringOuter.position.y = 3.05;
    ringOuter.rotation.x = Math.PI / 2.6;

    const ringInner = makeRunicRing(2.22, 0.065, '#ff3362', 6);
    ringInner.position.y = 3.24;
    ringInner.rotation.set(-Math.PI / 3.0, 0, 0.36);

    const dorsalHalo = makeRunicRing(1.65, 0.06, '#ffbd4a', 6);
    dorsalHalo.position.set(0, 4.25, -0.82);

    g.add(
      torso,
      chestArmor,
      magmaCore,
      coreRing,
      fissure1,
      fissure2,
      head,
      browPlate,
      visor,
      centerCrest,
      ringOuter,
      ringInner,
      dorsalHalo
    );
    this.enableOpaqueShadows(g);
    g.userData = { ringOuter, ringInner, magmaCore };
    return g;
  }

  private spawnCanonicalWildMonsters(): void {
    const defs: Array<[string, MonsterArchetype, string, number, number, number]> = [
      ['Shadow Stalker #1', 'shadow_stalker', 'Midtown North Alley', -9.2, 0.0, 2.5],
      ['Shadow Stalker #2', 'shadow_stalker', 'Midtown North Alley', -8.5, 0.0, 10.5],
      ['Shadow Stalker #3', 'shadow_stalker', 'Bean There Alley', 6.5, 0.0, -13.5],
      ['Shadow Stalker #4', 'shadow_stalker', 'Neon Arcade Alley', -10.5, 0.0, 21.0],
      ['Tempest Wisp #1', 'tempest_wisp', 'Sakura Blvd Grove', 35.0, 0.15, 14.0],
      ['Tempest Wisp #2', 'tempest_wisp', 'Sakura Blvd Pier', 56.0, 0.15, 14.0],
      ['Tempest Wisp #3', 'tempest_wisp', 'Torii Sanctuary', 58.0, 0.45, -42.0],
      ['Tempest Wisp #4', 'tempest_wisp', 'Solstice Spire', 21.0, 0.5, -70.0],
      ['Basalt Golem #1', 'basalt_golem', 'North Park Gate', 18.0, 0.08, -11.5],
      ['Basalt Golem #2', 'basalt_golem', 'Coral Atoll Shore', -40.0, 0.4, -47.0],
      ['Basalt Golem #3', 'basalt_golem', 'Windmill Meadow', -62.0, 0.55, 16.0],
      ['Basalt Golem #4', 'basalt_golem', 'Cavern Approach', -26.0, 0.25, 44.0],
    ];

    defs.forEach(([name, arch, district, x, y, z], idx) => {
      const stats =
        arch === 'shadow_stalker'
          ? { hp: 200, sparks: 45 }
          : arch === 'tempest_wisp'
            ? { hp: 165, sparks: 40 }
            : { hp: 420, sparks: 85 };
      const mesh = this.buildMonsterMesh(arch);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      this.monsters.push({
        id: `mon_${idx}`,
        name,
        district,
        archetype: arch,
        spawn: new THREE.Vector3(x, y, z),
        pos: new THREE.Vector3(x, y, z),
        vel: new THREE.Vector3(),
        hp: stats.hp,
        maxHp: stats.hp,
        rewardSparks: stats.sparks,
        alive: true,
        respawnTimer: 0,
        attackCooldown: 1.5,
        telegraphTimer: 0,
        windupTimer: 0,
        staggerTimer: 0,
        hitFlashTimer: 0,
        isActiveDuelist: false,
        circleDir: idx % 2 === 0 ? 1 : -1,
        baseScale: 1,
        mesh,
        phase: idx * 0.9,
      });
    });
  }

  public getStyleRank(): { rank: string; mult: number; score: number } {
    if (this.styleScore >= 4500) return { rank: 'SS', mult: 3.0, score: Math.round(this.styleScore) };
    if (this.styleScore >= 2600) return { rank: 'S', mult: 2.5, score: Math.round(this.styleScore) };
    if (this.styleScore >= 1400) return { rank: 'A', mult: 2.0, score: Math.round(this.styleScore) };
    if (this.styleScore >= 600) return { rank: 'B', mult: 1.5, score: Math.round(this.styleScore) };
    if (this.styleScore >= 200) return { rank: 'C', mult: 1.2, score: Math.round(this.styleScore) };
    return { rank: 'D', mult: 1.0, score: Math.round(this.styleScore) };
  }

  private addStyle(pts: number, label: string): void {
    this.styleScore += pts;
    this.styleLabel = label;
    this.styleDecay = 4.5;
  }

  public getNearestMonsterPos(playerPos: THREE.Vector3, maxRange = 65): THREE.Vector3 | null {
    let bestD = maxRange;
    let best: THREE.Vector3 | null = null;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const d = m.pos.distanceTo(playerPos);
      if (d < bestD) {
        bestD = d;
        best = m.pos.clone();
      }
    }
    if (this.bossAlive && this.bossSpawn.distanceTo(playerPos) < bestD) {
      bestD = this.bossSpawn.distanceTo(playerPos);
      best = this.bossSpawn.clone();
    }
    const extPos = this.externalBossHook?.getPos();
    if (extPos && extPos.distanceTo(playerPos) < bestD) {
      return extPos.clone();
    }
    return best;
  }

  public getHudTarget(playerPos: THREE.Vector3): MonsterHUDTarget | null {
    // Calm penthouse zones (Floor 5 Loft & Rooftop) never show street monster aggro bars
    if (playerPos.y > 10.0) return null;

    // Show Boss bar when near Obsidian Cavern
    if (this.bossSpawn.distanceTo(playerPos) < 26) {
      return {
        name: this.bossAlive ? 'OBSIDIAN TITAN · PHASE 1' : 'OBSIDIAN TITAN · DEFEATED',
        district: 'Obsidian Cavern',
        archetype: 'boss',
        hp: this.bossHp,
        maxHp: this.bossMaxHp,
        stateLabel: this.bossAlive ? 'BOSS ARENA · ENGAGED' : 'CAVERN CLEARED',
        playerHp: Math.round(this.playerHp),
        playerMaxHp: this.playerMaxHp,
        slainCount: this.slainCount,
      };
    }

    let closest: MonsterActor | null = null;
    let bestD = 20.0;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const d = m.pos.distanceTo(playerPos);
      if (d < bestD) {
        bestD = d;
        closest = m;
      }
    }
    if (!closest) return null;

    const stateLabel =
      closest.staggerTimer > 0
        ? 'MONSTER TARGET · STAGGER'
        : closest.telegraphTimer > 0
          ? 'MONSTER TARGET · TELEGRAPH'
          : closest.isActiveDuelist
            ? 'MONSTER TARGET · DUELING'
            : 'MONSTER TARGET · CIRCLING';

    return {
      name: `${closest.name.replace(/ #\d+/, '')} · ${closest.district} · ${Math.round(closest.hp)}/${closest.maxHp} HP`,
      district: closest.district,
      archetype: closest.archetype,
      hp: closest.hp,
      maxHp: closest.maxHp,
      stateLabel,
      playerHp: Math.round(this.playerHp),
      playerMaxHp: this.playerMaxHp,
      slainCount: this.slainCount,
    };
  }

  public enterCombatStance(duration = 5.0): void {
    this.combatStanceTtl = Math.max(this.combatStanceTtl, duration);
    if (!this.swordEquipped) {
      this.swordEquipped = true;
      this.psychicRoot.visible = true;
    }
  }

  public toggleSword(): boolean {
    if (this.swordEquipped) {
      this.swordEquipped = false;
      this.psychicRoot.visible = false;
      this.combatStanceTtl = 0;
      this.windWallsActive = false;
      this.windWallTtl = 0;
      this.manualSheatheGrace = 7.0;
    } else {
      this.manualSheatheGrace = 0;
      this.enterCombatStance(10.0);
    }
    return this.swordEquipped;
  }

  public isInsideSafeRing(pos: THREE.Vector3): boolean {
    if (pos.y > 3.5) return false;
    return Math.hypot(pos.x - this.safeZonePos.x, pos.z - this.safeZonePos.z) <= this.safeZoneRadius;
  }

  public isPlayerSafe(pos: THREE.Vector3): boolean {
    return pos.y > 10.0 || this.isInsideSafeRing(pos);
  }

  public getSlashArtName(): string {
    if (this.playerLevel >= 8) return 'Tri-Blade Sovereign';
    if (this.playerLevel >= 5) return 'Dual-Wield Earned';
    if (this.playerLevel >= 4) return 'Resonance Overdrive';
    if (this.playerLevel >= 3) return 'Astral Wave Mastery';
    if (this.playerLevel >= 2) return 'Astral Katana';
    return 'Psychic Remote';
  }

  public setProgressionStats(
    maxHp: number,
    damageMultiplier: number,
    swords = this.unlockedSwords,
    _orbs = 0,
    level = this.playerLevel
  ): void {
    const prevMax = this.playerMaxHp;
    this.playerLevel = Math.max(1, level);
    this.remoteModel.visible = this.playerLevel < 2;
    this.katanaModel.visible = this.playerLevel >= 2;
    this.playerMaxHp = Math.max(100, Math.round(maxHp));
    this.damageMultiplier = Math.max(1, damageMultiplier);
    this.unlockedSwords = Math.max(1, Math.min(3, swords));
    this.unlockedOrbs = 0;
    if (this.playerMaxHp > prevMax) {
      this.playerHp = Math.min(this.playerMaxHp, this.playerHp + (this.playerMaxHp - prevMax));
    } else {
      this.playerHp = Math.min(this.playerMaxHp, this.playerHp);
    }
  }

  public healPlayer(amount: number): number {
    const before = this.playerHp;
    this.playerHp = Math.min(this.playerMaxHp, this.playerHp + Math.max(0, amount));
    return Math.round(this.playerHp - before);
  }

  private spawnImpactShockwave(origin: THREE.Vector3, colorHex: string, maxRadius: number): void {
    const grp = new THREE.Group();
    grp.position.set(origin.x, origin.y + 0.16, origin.z);
    const ringGeo = new THREE.RingGeometry(0.55, 1.0, 28);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    const innerGeo = new THREE.TorusGeometry(0.72, 0.045, 6, 28);
    const innerMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.rotation.x = Math.PI / 2;
    grp.add(ring, inner);
    this.scene.add(grp);

    const dur = 0.34;
    this.effects.push({
      mesh: grp,
      ttl: dur,
      maxTtl: dur,
      update: (p) => {
        const ease = 1 - Math.pow(1 - p, 2.5);
        const s = 0.35 + ease * maxRadius;
        grp.scale.set(s, 1, s);
        ringMat.opacity = (1 - p) * 0.82;
        innerMat.opacity = (1 - p) * 0.72;
        if (p >= 0.999) {
          ringGeo.dispose();
          ringMat.dispose();
          innerGeo.dispose();
          innerMat.dispose();
        }
      },
    });
  }

  private triggerHitstop(durationSec: number): void {
    this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
  }

  private emitCombatHit(baseResonance: number): void {
    // Lv.3 Astral Wave Mastery grants +30% faster Spirit Resonance gain
    const mult = this.playerLevel >= 3 ? 1.3 : 1.0;
    this.onCombatHit?.(Math.round(baseResonance * mult));
  }

  private rollSlashStrike(baseDmg: number, isFinisher: boolean): { dmg: number; isCrit: boolean; label?: string } {
    const overdrive = this.playerLevel >= 4;
    let dmg = isFinisher && overdrive ? Math.round(baseDmg * 1.2) : baseDmg;
    const critChance = isFinisher
      ? overdrive
        ? this.streak >= 3
          ? 1.0
          : 0.52
        : 0.32
      : overdrive
        ? 0.24
        : 0.14;
    const isCrit = Math.random() < critChance;
    if (isCrit) {
      // Lv.4 Resonance Overdrive adds +20% extra crit/finisher punch
      dmg = Math.round(dmg * (overdrive ? 1.65 : 1.4));
      return { dmg, isCrit: true, label: overdrive ? 'OVERDRIVE CRIT!' : 'CRIT!' };
    }
    return { dmg, isCrit: false };
  }

  public consumeTimeScale(realDt: number): number {
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - realDt);
      return 0.14;
    }
    if (this.perfectDodgeSlowTimer > 0) {
      this.perfectDodgeSlowTimer = Math.max(0, this.perfectDodgeSlowTimer - realDt);
      const frac = this.perfectDodgeSlowTimer / 0.68;
      // Smooth Witch-Time curve: crisp 0.26x slow-mo easing back up to 1.0x
      return THREE.MathUtils.lerp(1.0, 0.26, Math.min(1, frac * 1.35));
    }
    return 1.0;
  }

  public tryTriggerPerfectDodge(playerPos: THREE.Vector3): PerfectDodgeResult {
    if (this.perfectDodgeCooldown > 0) return { triggered: false, sourceLabel: '' };
    let sourceLabel = '';

    // 1. Rooftop Dojo Sparring Dummy telegraph pulse
    if (
      this.dojoTelegraphTimer > 0 &&
      Math.abs(playerPos.y - this.dojoDummyPos.y) < 2.2 &&
      Math.hypot(playerPos.x - this.dojoDummyPos.x, playerPos.z - this.dojoDummyPos.z) <= 5.8
    ) {
      sourceLabel = 'Dojo Sparring Strike';
      this.dojoTelegraphTimer = 0;
    }

    // 2. Wild monster telegraph / windup within 7.5m
    if (!sourceLabel) {
      for (const m of this.monsters) {
        if (!m.alive) continue;
        if ((m.telegraphTimer > 0 || m.windupTimer > 0) && m.pos.distanceTo(playerPos) <= 7.5) {
          sourceLabel = m.name;
          break;
        }
      }
    }

    // 3. Incoming enemy projectile within 4.4m
    if (!sourceLabel) {
      for (const pr of this.projectiles) {
        if (pr.fromEnemy && pr.pos.distanceTo(playerPos) <= 4.4) {
          sourceLabel = 'Enemy Volley';
          break;
        }
      }
    }

    // 4. Obsidian Titan or Kaiju close-range clash window
    if (!sourceLabel && this.bossAlive && this.bossSpawn.distanceTo(playerPos) <= 10.5) {
      sourceLabel = 'Obsidian Titan';
    } else if (!sourceLabel) {
      const extPos = this.externalBossHook?.getPos();
      if (extPos && extPos.distanceTo(playerPos) <= 12.5) {
        sourceLabel = 'Harbor Kaiju';
      }
    }

    if (!sourceLabel) return { triggered: false, sourceLabel: '' };

    this.perfectDodgeCooldown = 1.65;
    this.perfectDodgeSlowTimer = 0.68;
    this.dodgeInvulnTimer = 0.88;
    this.counterKickWindow = 2.4;
    this.emitCombatHit(25);
    this.addStyle(350, 'PERFECT DODGE!');
    this.onShake(0.18);
    this.spawnImpactShockwave(playerPos, '#6cf7ff', 4.8);
    this.spawnHitCrossVfx(new THREE.Vector3(playerPos.x, playerPos.y + 1.1, playerPos.z), true, '#7ef8ff');
    return { triggered: true, sourceLabel };
  }

  public getMonsterRaycastTargets(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const m of this.monsters) {
      if (m.alive) out.push(m.mesh);
    }
    if (this.bossAlive) out.push(this.bossGroup);
    if (this.dojoDummyGroup) out.push(this.dojoDummyGroup);
    return out;
  }

  public findMonsterWorldPosFromHit(obj: THREE.Object3D): THREE.Vector3 | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (this.dojoDummyGroup && cur === this.dojoDummyGroup) {
        return new THREE.Vector3(this.dojoDummyPos.x, this.dojoDummyPos.y + 1.0, this.dojoDummyPos.z);
      }
      if (this.bossAlive && cur === this.bossGroup) {
        return new THREE.Vector3(this.bossSpawn.x, this.bossSpawn.y + 1.5, this.bossSpawn.z);
      }
      for (const m of this.monsters) {
        if (m.alive && cur === m.mesh) {
          return m.pos.clone();
        }
      }
      cur = cur.parent;
    }
    return null;
  }

  public requestSwordSlash(
    playerPos: THREE.Vector3,
    playerYawDeg: number,
    camYawDeg: number,
    explicitTarget?: THREE.Vector3 | null
  ): SlashExecutionResult {
    this.lastCamYawDeg = camYawDeg;
    if (this.slashCooldown > 0) {
      // Buffer every rapid tap during cooldown so fast clicking/tapping never drops a swing
      this.queuedSlash = true;
      this.queuedTargetPos = explicitTarget ? explicitTarget.clone() : null;
      return {
        didSlash: false,
        queued: true,
        stage: (Math.max(1, this.slashStage || 1) as 1 | 2 | 3),
        aimYawRad: this.slashAimYaw,
        hitCount: 0,
        killedCount: 0,
        lungeSpeed: 0,
        message: '',
      };
    }
    return this.executeSlash(playerPos, playerYawDeg, camYawDeg, explicitTarget);
  }

  public swordSlash(playerPos: THREE.Vector3, playerYawDeg: number, camYawDeg: number): string {
    return this.requestSwordSlash(playerPos, playerYawDeg, camYawDeg).message;
  }

  private executeSlash(
    playerPos: THREE.Vector3,
    _playerYawDeg: number,
    camYawDeg: number,
    explicitTarget?: THREE.Vector3 | null
  ): SlashExecutionResult {
    this.manualSheatheGrace = 0;
    this.enterCombatStance(5.2);
    const nextStage = (this.comboResetTtl > 0 ? (this.slashStage % 3) + 1 : 1) as 1 | 2 | 3;
    this.slashStage = nextStage;
    this.slashCooldown = nextStage === 3 ? 0.22 : 0.15;
    this.comboResetTtl = 1.05;
    this.windWallsActive = true;
    this.windWallTtl = 3.2;
    this.lastAttackTtl = 0.48;

    const aimYaw = this.resolveSmartAimYaw(playerPos, camYawDeg, explicitTarget);
    const dir = new THREE.Vector3(Math.sin(aimYaw), 0, Math.cos(aimYaw)).normalize();

    this.slashSwingT = 0;
    this.slashSwingDuration = nextStage === 3 ? 0.24 : 0.18;
    this.slashAimYaw = aimYaw;
    this.slashTilt = nextStage === 1 ? 0.36 : nextStage === 2 ? -0.38 : 0.08;
    this.slashDirSign = nextStage === 2 ? -1 : 1;

    // Tapered additive anime sword slash ribbon following the katana arc
    this.spawnSlashRibbon(playerPos, aimYaw, nextStage);

    // Sleek layered Wind Wave crescent (no blocky torus!)
    const wave = this.buildSleekWindWave(nextStage);
    wave.position.set(playerPos.x + dir.x * 1.15, playerPos.y + 1.08, playerPos.z + dir.z * 1.15);
    wave.rotation.y = aimYaw;
    wave.rotation.z = this.slashTilt * 0.45;
    this.scene.add(wave);

    // Rebalanced tactical base slash damage + Lv.3 Wave Reach (+15%) + Lv.4 Resonance Overdrive Crits (+20%)
    const baseDmg = nextStage === 1 ? 10 : nextStage === 2 ? 14 : 22;
    const strike = this.rollSlashStrike(baseDmg, nextStage === 3);
    const dmg = strike.dmg;
    const reachMult = this.playerLevel >= 3 ? 1.15 : 1.0;
    const hitSet = new Set<string>();
    const cleaveRange = (nextStage === 3 ? 5.6 : 4.5) * reachMult;
    const minDot = nextStage === 3 ? -1.0 : 0.18;
    const cleave = this.damageInCone(
      playerPos,
      dir,
      cleaveRange,
      dmg,
      minDot,
      hitSet,
      strike.isCrit,
      strike.label,
      nextStage === 3 || strike.isCrit ? 11.2 : 7.4
    );
    if (cleave.hits) this.landedSwing(hitSet);

    const waveSpd = (nextStage === 3 ? 27.0 : 24.0) * (this.playerLevel >= 3 ? 1.08 : 1.0);
    const waveTtl = 0.78 * (this.playerLevel >= 3 ? 1.12 : 1.0);
    this.projectiles.push({
      mesh: wave,
      pos: wave.position.clone(),
      vel: dir.clone().multiplyScalar(waveSpd),
      fromEnemy: false,
      damage: dmg,
      ttl: waveTtl,
      maxTtl: waveTtl,
      label: strike.isCrit ? strike.label : undefined,
      hitSet,
    });

    // Level 2+ ability evolution: Single Cut -> Double Slash (twin staggered cross crescent)
    if (this.playerLevel >= 2) {
      const crossYaw = aimYaw + (nextStage === 2 ? -0.14 : 0.14);
      const crossDir = new THREE.Vector3(Math.sin(crossYaw), 0, Math.cos(crossYaw)).normalize();
      const doubleWave = this.buildSleekWindWave(nextStage);
      doubleWave.scale.setScalar(0.84);
      doubleWave.position.set(
        playerPos.x + crossDir.x * 0.72,
        playerPos.y + 1.16,
        playerPos.z + crossDir.z * 0.72
      );
      doubleWave.rotation.y = crossYaw;
      doubleWave.rotation.z = -this.slashTilt * 0.58;
      this.scene.add(doubleWave);
      const doubleTtl = 0.72 * (this.playerLevel >= 3 ? 1.12 : 1.0);
      this.projectiles.push({
        mesh: doubleWave,
        pos: doubleWave.position.clone(),
        vel: crossDir.multiplyScalar(25.5 * (this.playerLevel >= 3 ? 1.08 : 1.0)),
        fromEnemy: false,
        damage: Math.max(5, Math.round(baseDmg * (this.playerLevel >= 4 && nextStage === 3 ? 0.54 : 0.45))),
        ttl: doubleTtl,
        maxTtl: doubleTtl,
        label: 'Double Slash',
        hitSet: new Set<string>(),
      });
    }

    // Unlocked extra floating swords (2⚔ at Lv.5 Dual-Wield, 3⚔ MAX at Lv.8 Tri-Blade Sovereign)
    const extraCount = Math.max(0, this.liveBlades - 1);
    for (let i = 1; i <= extraCount; i++) {
      const sign = i % 2 === 1 ? 1 : -1;
      const tier = Math.ceil(i / 2);
      const fanYaw = aimYaw + sign * tier * 0.18;
      const fanDir = new THREE.Vector3(Math.sin(fanYaw), 0, Math.cos(fanYaw)).normalize();
      const extraWave = this.buildSleekWindWave(nextStage);
      extraWave.scale.setScalar(0.72);
      extraWave.position.set(
        playerPos.x + fanDir.x * 1.1,
        playerPos.y + 1.02 + tier * 0.08,
        playerPos.z + fanDir.z * 1.1
      );
      extraWave.rotation.y = fanYaw;
      extraWave.rotation.z = this.slashTilt * 0.35 * sign;
      this.scene.add(extraWave);
      const extraTtl = 0.70 * (this.playerLevel >= 3 ? 1.12 : 1.0);
      this.projectiles.push({
        mesh: extraWave,
        pos: extraWave.position.clone(),
        vel: fanDir.multiplyScalar(26.0 * (this.playerLevel >= 3 ? 1.08 : 1.0)),
        fromEnemy: false,
        damage: Math.max(5, Math.round(baseDmg * (this.playerLevel >= 4 && nextStage === 3 ? 0.42 : 0.35))),
        ttl: extraTtl,
        maxTtl: extraTtl,
        label: this.liveBlades >= 3 ? 'Tri-Echo Blade' : 'Twin Blade',
        hitSet: new Set<string>(),
      });
    }

    const baseName =
      this.playerLevel < 2
        ? nextStage === 1
          ? 'Signal Zap I'
          : nextStage === 2
            ? 'Channel Break II'
            : 'Overdrive Surge III!'
        : nextStage === 1
          ? 'Gale Cut I'
          : nextStage === 2
            ? 'Cross Rend II'
            : 'Astral Cyclone III!';
    const artSuffix =
      this.liveBlades > 1
        ? ` (${this.liveBlades}⚔)`
        : this.playerLevel >= 2
          ? ' · Double'
          : '';
    const stageName = `${baseName}${artSuffix}`;
    this.addStyle(
      cleave.hits > 0 ? 180 + cleave.kills * 160 + (strike.isCrit ? 90 : 0) : 55,
      strike.isCrit && cleave.hits > 0 ? `${stageName} · CRIT!` : stageName
    );
    if (cleave.hits > 0) {
      // Crisp 26-48ms hitstop & tactile micro-shake scaled by hit/crit/kill weight
      const hs = cleave.kills > 0 ? 0.048 : strike.isCrit || nextStage === 3 ? 0.036 : 0.026;
      this.triggerHitstop(hs);
      this.onShake(cleave.kills > 0 ? 0.28 : strike.isCrit || nextStage === 3 ? 0.21 : 0.13);
      if (nextStage === 3 || strike.isCrit || cleave.kills > 0) {
        const ringPos = playerPos.clone().addScaledVector(dir, 1.85);
        this.spawnImpactShockwave(
          ringPos,
          cleave.kills > 0 || strike.isCrit ? '#ffd97a' : '#6cf4ff',
          nextStage === 3 ? 4.8 : 3.2
        );
      }
    } else {
      this.onShake(nextStage === 3 ? 0.085 : 0.045);
      if (nextStage === 3) {
        this.spawnImpactShockwave(playerPos, '#5eeeff', 3.4);
      }
    }

    // Subtle magnet gap-close step toward target along slash vector
    let lungeSpeed = nextStage === 3 ? 4.8 : 3.4;
    const aheadTarget = this.findTargetAlongDir(playerPos, dir, 10.0);
    if (aheadTarget) {
      const dist = aheadTarget.distanceTo(playerPos);
      if (dist > 2.2) lungeSpeed = nextStage === 3 ? 10.5 : 8.6;
      else lungeSpeed = 1.6;
    }

    return {
      didSlash: true,
      queued: false,
      stage: nextStage,
      aimYawRad: aimYaw,
      hitCount: cleave.hits,
      killedCount: cleave.kills,
      lungeSpeed,
      message: `${stageName}${cleave.hits > 0 ? ` · ${dmg} dmg` : ''}`,
    };
  }

  public requestMartialStrike(
    playerPos: THREE.Vector3,
    playerYawDeg: number,
    camYawDeg: number,
    explicitTarget?: THREE.Vector3 | null
  ): MartialExecutionResult {
    this.lastCamYawDeg = camYawDeg;
    if (this.martialCooldown > 0.005) {
      this.queuedMartial = true;
      this.queuedMartialTargetPos = explicitTarget ? explicitTarget.clone() : null;
      return {
        didStrike: false,
        queued: true,
        stage: this.martialStage,
        aimYawRad: THREE.MathUtils.degToRad(playerYawDeg),
        hitCount: 0,
        killedCount: 0,
        lungeSpeed: 0,
        message: '',
      };
    }

    this.queuedMartial = false;
    this.queuedMartialTargetPos = null;
    const isCounterKick = this.counterKickWindow > 0;
    if (isCounterKick) {
      this.counterKickWindow = 0;
      this.perfectDodgeSlowTimer = Math.min(this.perfectDodgeSlowTimer, 0.12);
    }
    const nextStage = isCounterKick
      ? (4 as const)
      : ((this.martialComboResetTtl > 0 ? (this.martialStage % 4) + 1 : 1) as 1 | 2 | 3 | 4);
    this.martialStage = nextStage;
    this.martialCooldown = nextStage === 4 ? 0.26 : nextStage === 3 ? 0.19 : 0.15;
    this.martialComboResetTtl = 1.25;
    this.lastAttackTtl = 0.5;

    const aimYaw = this.resolveSmartAimYaw(playerPos, camYawDeg, explicitTarget);
    const dir = new THREE.Vector3(Math.sin(aimYaw), 0, Math.cos(aimYaw)).normalize();

    this.spawnChiStrikeArc(playerPos, aimYaw, nextStage);

    const baseDmg = isCounterKick
      ? 48
      : nextStage === 1
        ? 11
        : nextStage === 2
          ? 15
          : nextStage === 3
            ? 20
            : 30;
    const strike = isCounterKick
      ? { dmg: Math.round(baseDmg * 1.45), isCrit: true, label: 'FLASH COUNTER-KICK!' }
      : this.rollSlashStrike(baseDmg, nextStage >= 3);
    const hitSet = new Set<string>();
    const range = isCounterKick ? 5.6 : nextStage === 4 ? 4.8 : nextStage === 3 ? 4.2 : 3.6;
    const minDot = nextStage === 4 || isCounterKick ? -1.0 : 0.12;
    const kb = isCounterKick ? 18.0 : nextStage === 4 ? 15.5 : nextStage === 3 ? 11.8 : 7.8;

    const cleave = this.damageInCone(
      playerPos,
      dir,
      range,
      strike.dmg,
      minDot,
      hitSet,
      strike.isCrit,
      strike.label ?? (nextStage === 4 ? 'TORNADO!' : nextStage === 3 ? 'WHIP KICK!' : undefined),
      kb
    );
    if (cleave.hits > 0) {
      this.landedSwing(hitSet);
      // Martial Arts generates bonus Spirit Resonance (+60%) to rapidly fuel Pulse / Vortex / Starfall
      this.emitCombatHit(isCounterKick ? 24 : nextStage === 4 ? 18 : 11);
    }

    const stageLabel = isCounterKick
      ? '⚡ FLASH COUNTER-KICK!'
      : nextStage === 1
        ? 'Flash Jab I'
        : nextStage === 2
          ? 'Dragon Knee II'
          : nextStage === 3
            ? 'Mawashi Whip Kick III!'
            : 'HURRICANE TORNADO KICK IV!';

    this.addStyle(
      cleave.hits > 0
        ? (isCounterKick ? 460 : 200) + cleave.kills * 180 + (nextStage === 4 ? 140 : 0)
        : isCounterKick
          ? 180
          : 65,
      strike.isCrit && cleave.hits > 0 && !isCounterKick ? `${stageLabel} · CRIT!` : stageLabel
    );

    if (cleave.hits > 0) {
      const hs = isCounterKick || cleave.kills > 0 || nextStage === 4 ? 0.056 : nextStage === 3 || strike.isCrit ? 0.038 : 0.028;
      this.triggerHitstop(hs);
      this.onShake(isCounterKick || nextStage === 4 || cleave.kills > 0 ? 0.34 : nextStage === 3 ? 0.22 : 0.14);
      const ringPos = playerPos.clone().addScaledVector(dir, nextStage === 4 ? 0.4 : 1.55);
      if (isCounterKick || nextStage >= 3 || strike.isCrit || cleave.kills > 0) {
        this.spawnImpactShockwave(
          ringPos,
          isCounterKick ? '#7ef8ff' : nextStage === 4 ? '#ffcf54' : '#6cf7ff',
          isCounterKick ? 5.8 : nextStage === 4 ? 5.2 : 3.4
        );
      }
    } else {
      this.onShake(nextStage === 4 ? 0.10 : 0.05);
      if (nextStage === 4 || isCounterKick) {
        this.spawnImpactShockwave(playerPos, isCounterKick ? '#7ef8ff' : '#ffcf54', 3.8);
      }
    }

    let lungeSpeed = isCounterKick ? 9.5 : nextStage === 4 ? 6.4 : nextStage === 3 ? 5.2 : 4.2;
    const aheadTarget = this.findTargetAlongDir(playerPos, dir, 9.5);
    if (aheadTarget) {
      const dist = aheadTarget.distanceTo(playerPos);
      if (dist > 2.0) lungeSpeed = isCounterKick ? 13.5 : nextStage === 4 ? 11.4 : 9.4;
      else lungeSpeed = 1.4;
    }

    return {
      didStrike: true,
      queued: false,
      stage: nextStage,
      aimYawRad: aimYaw,
      hitCount: cleave.hits,
      killedCount: cleave.kills,
      lungeSpeed,
      isCounterKick,
      message: `${stageLabel}${cleave.hits > 0 ? ` · ${strike.dmg} dmg` : ''}`,
    };
  }

  private spawnChiStrikeArc(origin: THREE.Vector3, aimYaw: number, stage: 1 | 2 | 3 | 4): void {
    const grp = new THREE.Group();
    const yH = stage === 2 ? 1.28 : stage === 3 ? 1.32 : stage === 4 ? 1.15 : 1.16;
    grp.position.set(origin.x, origin.y + yH, origin.z);
    grp.rotation.y = aimYaw;

    const radius = stage === 4 ? 2.45 : stage === 3 ? 2.05 : 1.55;
    const span = stage === 4 ? Math.PI * 1.85 : stage === 3 ? Math.PI * 1.15 : Math.PI * 0.72;
    const arcGeo = new THREE.RingGeometry(radius * 0.56, radius, 26, 1, -span * 0.5, span);
    const primCol = stage === 4 ? '#ffd052' : stage === 3 ? '#ff9d42' : '#64f5ff';
    const arcMat = new THREE.MeshBasicMaterial({
      color: primCol,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    arcMesh.rotation.x = stage === 2 ? -Math.PI * 0.18 : -Math.PI * 0.5;
    if (stage === 1) arcMesh.rotation.z = 0.28;
    else if (stage === 2) arcMesh.rotation.y = 0.55;
    else if (stage === 3) arcMesh.rotation.z = -0.18;

    const coreGeo = new THREE.TorusGeometry(radius * 0.82, stage === 4 ? 0.055 : 0.036, 6, 28, span);
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.rotation.copy(arcMesh.rotation);
    grp.add(arcMesh, coreMesh);
    this.scene.add(grp);

    const dur = stage === 4 ? 0.34 : 0.22;
    this.effects.push({
      mesh: grp,
      ttl: dur,
      maxTtl: dur,
      update: (p, dt) => {
        const s = 0.72 + p * 0.52;
        grp.scale.setScalar(s);
        grp.rotation.y += dt * (stage === 4 ? 14.0 : stage === 3 ? 7.5 : 4.2);
        arcMat.opacity = (1 - p) * 0.88;
        coreMat.opacity = (1 - p) * 0.9;
        if (p >= 0.999) {
          arcGeo.dispose();
          arcMat.dispose();
          coreGeo.dispose();
          coreMat.dispose();
        }
      },
    });
  }

  private buildSleekWindWave(stage: 1 | 2 | 3): THREE.Group {
    const g = new THREE.Group();
    const outerCol = stage === 3 ? '#ffd978' : stage === 2 ? '#b68dff' : '#4ff2ff';
    const makeCrescent = (radius: number, thickness: number, color: string, opacity: number) => {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(radius - thickness, radius, 22, 1, -Math.PI * 0.42, Math.PI * 0.84),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = Math.PI / 2;
      return m;
    };

    const addSingleBlade = (tiltZ: number) => {
      const sub = new THREE.Group();
      sub.add(
        makeCrescent(1.02, 0.22, outerCol, 0.62),
        makeCrescent(0.98, 0.08, '#f0ffff', 0.94)
      );
      sub.rotation.z = tiltZ;
      g.add(sub);
    };

    if (stage === 3) {
      addSingleBlade(0.42);
      addSingleBlade(-0.42);
    } else {
      addSingleBlade(0);
    }
    return g;
  }

  private spawnSlashRibbon(playerPos: THREE.Vector3, aimYaw: number, stage: 1 | 2 | 3): void {
    const reachScale = this.playerLevel >= 3 ? 1.12 : 1.0;
    const outerR = (stage === 3 ? 2.65 : 2.25) * reachScale;
    const innerR = 0.88;
    const arcSpan = stage === 3 ? Math.PI * 1.9 : Math.PI * 0.96;
    const geo = new THREE.RingGeometry(innerR, outerR, 30, 1, 0, arcSpan);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uProgress: { value: 0 },
        uColorA: {
          value: new THREE.Color(stage === 3 ? '#ffda79' : stage === 2 ? '#a482ff' : '#39ebff'),
        },
        uColorB: { value: new THREE.Color('#f2ffff') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uProgress;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          float s = clamp(vUv.x, 0.0, 1.0);
          float r = clamp(vUv.y, 0.0, 1.0);
          float lead = smoothstep(0.0, 0.22, uProgress - s + 0.26) * (1.0 - smoothstep(0.02, 0.36, s - uProgress));
          float radial = pow(sin(r * 3.14159), 0.72);
          float core = smoothstep(0.55, 0.95, r);
          float fade = 1.0 - smoothstep(0.45, 1.0, uProgress);
          float alpha = lead * radial * fade * 0.85;
          vec3 col = mix(uColorA, uColorB, core);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const ribbon = new THREE.Mesh(geo, mat);
    ribbon.position.set(playerPos.x, playerPos.y + 1.12, playerPos.z);
    ribbon.rotation.order = 'YXZ';
    ribbon.rotation.y = aimYaw + (stage === 3 ? 0 : stage === 2 ? Math.PI * 0.45 : -Math.PI * 0.45);
    ribbon.rotation.x = Math.PI / 2;
    ribbon.rotation.z = this.slashTilt;
    this.scene.add(ribbon);

    const ttl = stage === 3 ? 0.34 : 0.25;
    this.effects.push({
      mesh: ribbon,
      ttl,
      maxTtl: ttl,
      update: (p) => {
        mat.uniforms.uProgress.value = p * 1.15;
        ribbon.scale.setScalar(0.95 + p * 0.16);
        if (ribbon.parent && p >= 0.999) {
          geo.dispose();
          mat.dispose();
        }
      },
    });
  }

  private spawnElectricalArc(fromWorld: THREE.Vector3, toWorld: THREE.Vector3, colorHex = '#72f6ff'): void {
    const pts: THREE.Vector3[] = [];
    const segs = 5;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const pt = fromWorld.clone().lerp(toWorld, t);
      if (i > 0 && i < segs) {
        pt.x += (Math.random() - 0.5) * 0.22;
        pt.y += (Math.random() - 0.5) * 0.18;
        pt.z += (Math.random() - 0.5) * 0.22;
      }
      pts.push(pt);
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.effects.push({
      mesh: line,
      ttl: 0.14,
      maxTtl: 0.14,
      update: (p) => {
        mat.opacity = (1 - p) * 0.92;
        if (p >= 0.999) {
          geo.dispose();
          mat.dispose();
        }
      },
    });
  }

  private spawnSparkMote(
    worldPos: THREE.Vector3,
    vel: THREE.Vector3,
    colorHex = '#7df8ff',
    scale = 0.06,
    ttl = 0.26
  ): void {
    const geo = new THREE.OctahedronGeometry(scale, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(worldPos);
    this.scene.add(m);
    const localVel = vel.clone();
    this.effects.push({
      mesh: m,
      ttl,
      maxTtl: ttl,
      update: (p, dt) => {
        localVel.y -= 7.2 * dt;
        m.position.addScaledVector(localVel, dt);
        m.rotation.y += dt * 11;
        m.scale.setScalar(Math.max(0.08, 1 - p * 0.85));
        mat.opacity = (1 - p) * 0.95;
        if (p >= 0.999) {
          geo.dispose();
          mat.dispose();
        }
      },
    });
  }

  private spawnHitCrossVfx(worldPos: THREE.Vector3, isKill: boolean, tintHex = '#88faff'): void {
    const g = new THREE.Group();
    g.position.copy(worldPos);
    const barGeo = new THREE.PlaneGeometry(0.11, isKill ? 1.55 : 1.05);
    const barMat = new THREE.MeshBasicMaterial({
      color: isKill ? '#ffe07a' : tintHex,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const b1 = new THREE.Mesh(barGeo, barMat);
    b1.rotation.set(Math.random() * 0.4, Math.random() * Math.PI, Math.PI * 0.25);
    const b2 = new THREE.Mesh(barGeo, barMat);
    b2.rotation.copy(b1.rotation);
    b2.rotation.z -= Math.PI * 0.5;
    g.add(b1, b2);
    this.scene.add(g);

    const ttl = isKill ? 0.34 : 0.2;
    this.effects.push({
      mesh: g,
      ttl,
      maxTtl: ttl,
      update: (p) => {
        g.scale.setScalar(0.85 + p * (isKill ? 1.4 : 0.75));
        barMat.opacity = (1 - p) * 0.95;
        if (p >= 0.999) {
          barGeo.dispose();
          barMat.dispose();
        }
      },
    });

    const count = isKill ? 14 : 6;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = (isKill ? 5.6 : 3.4) * (0.7 + Math.random() * 0.6);
      this.spawnSparkMote(
        worldPos,
        new THREE.Vector3(Math.cos(ang) * spd, (isKill ? 3.5 : 1.8) + Math.random() * 2.5, Math.sin(ang) * spd),
        i % 2 === 0 ? '#7df8ff' : isKill ? '#ffd56e' : '#c99eff',
        isKill ? 0.085 : 0.055,
        isKill ? 0.44 : 0.26
      );
    }

    if (isKill) {
      const ringGeo = new THREE.RingGeometry(0.25, 0.52, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#8ff9ff',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(worldPos.x, worldPos.y - 0.55, worldPos.z);
      this.scene.add(ring);
      this.effects.push({
        mesh: ring,
        ttl: 0.38,
        maxTtl: 0.38,
        update: (p) => {
          ring.scale.setScalar(1 + p * 6.5);
          ringMat.opacity = (1 - p) * 0.85;
          if (p >= 0.999) {
            ringGeo.dispose();
            ringMat.dispose();
          }
        },
      });
    }
  }

  public pulseBlast(playerPos: THREE.Vector3): string {
    if (this.pulseCooldown > 0) return `Pulse Blast recharging (${this.pulseCooldown.toFixed(1)}s)`;
    this.pulseCooldown = 5.5;
    this.enterCombatStance(4.8);

    const empowered = this.auraEmpower;
    const wavePrim = empowered ? this.auraColorHex : '#48f0ff';
    const waveSec = empowered ? '#ffffff' : '#b26bff';
    const radius = empowered ? 8.4 : 7.2;
    const baseDmg = empowered ? 48 : 38;
    const dur = 0.86;

    // 1. Expanding Wavy Magical Energy Dome
    const domeGeo = new THREE.SphereGeometry(1.0, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.58);
    const domeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uProg: { value: 0 },
        uColA: { value: new THREE.Color(wavePrim) },
        uColB: { value: new THREE.Color(waveSec) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uProg;
        varying vec2 vUv;
        varying float vWave;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          float ang = atan(position.z, position.x);
          float w =
            sin(ang * 7.0 + uTime * 9.0) * cos(position.y * 8.0 - uTime * 11.0) * 0.08 +
            sin(ang * 13.0 - uTime * 13.0) * 0.035;
          vWave = w;
          vec3 p = position + normalize(position) * (w * (1.0 - 0.35 * uProg));
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uProg;
        uniform vec3 uColA;
        uniform vec3 uColB;
        varying vec2 vUv;
        varying float vWave;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vec3 N = normalize(vNormalV);
          vec3 V = normalize(vViewPos);
          float fres = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 1.45);
          float crests = 0.5 + 0.5 * sin(vUv.x * 44.0 - uTime * 14.0 + vUv.y * 12.0);
          float rimAlpha = (fres * 0.78 + crests * 0.24) * (1.0 - smoothstep(0.55, 1.0, uProg));
          float groundEdge = smoothstep(0.02, 0.20, 1.0 - vUv.y);
          vec3 col = mix(uColB, uColA, clamp(fres * 0.8 + vWave * 4.0 + 0.35, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(rimAlpha * groundEdge * 0.88, 0.0, 0.92));
        }
      `,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(playerPos.x, playerPos.y + 0.14, playerPos.z);
    dome.scale.setScalar(0.6);
    this.scene.add(dome);

    // 2. Undulating 3-Crest Wavy Ground Magic Ripple
    const rippleGeo = new THREE.RingGeometry(0.18, 1.0, 56, 12);
    const rippleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uProg: { value: 0 },
        uColA: { value: new THREE.Color(wavePrim) },
        uColB: { value: new THREE.Color(waveSec) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uProg;
        varying float vRad;
        varying float vAng;
        void main() {
          vRad = length(position.xy);
          vAng = atan(position.y, position.x);
          float undulate =
            sin(vRad * 20.0 - uTime * 15.0 + sin(vAng * 5.0) * 1.4) * 0.045 * (1.0 - uProg * 0.5);
          vec3 p = vec3(position.x, position.y, position.z + undulate);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uProg;
        uniform vec3 uColA;
        uniform vec3 uColB;
        varying float vRad;
        varying float vAng;
        void main() {
          float w = 0.5 + 0.5 * sin(vRad * 22.0 - uTime * 16.0 + sin(vAng * 6.0 + uTime * 4.0) * 1.8);
          float band = pow(w, 2.2) * smoothstep(0.15, 0.42, vRad) * (1.0 - smoothstep(0.76, 1.0, vRad));
          float rays = 0.72 + 0.28 * sin(vAng * 12.0 - uTime * 8.0);
          float alpha = band * rays * (1.0 - smoothstep(0.45, 1.0, uProg));
          vec3 col = mix(uColB, uColA, clamp(w, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(alpha * 1.15, 0.0, 0.96));
        }
      `,
    });
    const ripple = new THREE.Mesh(rippleGeo, rippleMat);
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.set(playerPos.x, playerPos.y + 0.16, playerPos.z);
    ripple.scale.setScalar(0.8);
    this.scene.add(ripple);

    // 3. Three Helical Rising Arcane Arcs + Magic PointLight Flash
    const ribbonGroup = new THREE.Group();
    ribbonGroup.position.set(playerPos.x, playerPos.y + 0.35, playerPos.z);
    const arcGeo = new THREE.TorusGeometry(0.95, 0.032, 6, 28, Math.PI * 1.15);
    const arcMat = new THREE.MeshBasicMaterial({
      color: wavePrim,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 3; i++) {
      const arc = new THREE.Mesh(arcGeo, arcMat);
      arc.rotation.set(Math.PI * 0.44, (i / 3) * Math.PI * 2, 0.28);
      ribbonGroup.add(arc);
    }
    const burstLight = new THREE.PointLight(wavePrim, 3.2, 12);
    ribbonGroup.add(burstLight);
    this.scene.add(ribbonGroup);

    this.effects.push({
      mesh: dome,
      ttl: dur,
      maxTtl: dur,
      update: (p, dt) => {
        const easeOut = 1 - Math.pow(1 - p, 2.6);
        domeMat.uniforms.uTime.value += dt;
        domeMat.uniforms.uProg.value = p;
        dome.scale.set(
          0.6 + easeOut * (radius * 0.94),
          0.5 + easeOut * (radius * 0.56),
          0.6 + easeOut * (radius * 0.94)
        );
        if (p >= 0.999) {
          domeGeo.dispose();
          domeMat.dispose();
        }
      },
    });

    this.effects.push({
      mesh: ripple,
      ttl: dur,
      maxTtl: dur,
      update: (p, dt) => {
        const easeOut = 1 - Math.pow(1 - p, 2.2);
        rippleMat.uniforms.uTime.value += dt;
        rippleMat.uniforms.uProg.value = p;
        const s = 0.8 + easeOut * (radius + 1.0);
        ripple.scale.set(s, s, 1);
        ripple.rotation.z += dt * 1.8;
        if (p >= 0.999) {
          rippleGeo.dispose();
          rippleMat.dispose();
        }
      },
    });

    this.effects.push({
      mesh: ribbonGroup,
      ttl: dur * 0.82,
      maxTtl: dur * 0.82,
      update: (p, dt) => {
        const easeOut = 1 - Math.pow(1 - p, 2.0);
        const sc = 0.85 + easeOut * (radius * 0.62);
        ribbonGroup.scale.setScalar(sc);
        ribbonGroup.rotation.y += dt * 7.2;
        ribbonGroup.position.y = playerPos.y + 0.35 + p * 1.35;
        arcMat.opacity = (1 - p) * 0.92;
        burstLight.intensity = (1 - p) * 3.2;
        if (p >= 0.999) {
          arcGeo.dispose();
          arcMat.dispose();
        }
      },
    });

    // Upward spiraling magic embers (gentle zero-fall float)
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 4.2 + Math.random() * 3.4;
      this.spawnSparkMote(
        new THREE.Vector3(playerPos.x + Math.cos(ang) * 0.6, playerPos.y + 0.45, playerPos.z + Math.sin(ang) * 0.6),
        new THREE.Vector3(Math.cos(ang) * spd, 4.4 + Math.random() * 2.8, Math.sin(ang) * spd),
        i % 2 === 0 ? wavePrim : waveSec,
        0.075,
        0.58
      );
    }

    const hits = this.damageRadius(playerPos, radius, baseDmg, 11.2, empowered ? 'Aura Wave!' : 'Wave!');
    this.addStyle(hits > 0 ? 360 : 120, empowered ? 'Aura Magic Wave!' : 'Arcane Wave Surge!');
    this.onShake(0.32);
    return `${empowered ? 'Aura Magic Wave' : 'Arcane Wave'}${hits > 0 ? ` hit ${hits} target(s)!` : '!'}`;
  }

  public starfallStrike(playerPos: THREE.Vector3, playerYawDeg: number): string {
    if (this.starfallCooldown > 0) return `Starfall recharging (${this.starfallCooldown.toFixed(1)}s)`;
    this.starfallCooldown = 11.0;
    this.enterCombatStance(4.8);
    const yawRad = THREE.MathUtils.degToRad(playerYawDeg);
    const target = this.getNearestMonsterPos(playerPos, 18) ??
      new THREE.Vector3(playerPos.x + Math.sin(yawRad) * 6, playerPos.y, playerPos.z + Math.cos(yawRad) * 6);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 22, 16),
      new THREE.MeshBasicMaterial({ color: '#ffd966', transparent: true, opacity: 0.82 })
    );
    beam.position.set(target.x, target.y + 11, target.z);
    this.scene.add(beam);

    this.effects.push({
      mesh: beam,
      ttl: 0.72,
      maxTtl: 0.72,
      update: (p) => {
        const shrink = Math.max(0.1, 1 - p * 0.85);
        beam.scale.set(shrink, 1, shrink);
        (beam.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.85;
      },
    });

    const hits = this.damageRadius(target, 6.0, 58, 8.5, 'Starfall!');
    this.addStyle(400, 'Starfall Strike!');
    this.onShake(0.36);
    return `Starfall Meteor Strike!${hits > 0 ? ` (${hits} hit)` : ''}`;
  }

  public gravityVortex(playerPos: THREE.Vector3, playerYawDeg: number): string {
    if (this.vortexCooldown > 0) return `Gravity Vortex recharging (${this.vortexCooldown.toFixed(1)}s)`;
    this.vortexCooldown = 7.5;
    this.enterCombatStance(5.2);
    const yawRad = THREE.MathUtils.degToRad(playerYawDeg);
    const center = new THREE.Vector3(
      playerPos.x + Math.sin(yawRad) * 5.2,
      playerPos.y + 1.0,
      playerPos.z + Math.cos(yawRad) * 5.2
    );

    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 16, 16),
      new THREE.MeshBasicMaterial({ color: '#8f4fff', wireframe: true })
    );
    orb.position.copy(center);
    this.scene.add(orb);

    this.effects.push({
      mesh: orb,
      ttl: 2.2,
      maxTtl: 2.2,
      update: (p, dt) => {
        orb.rotation.y += dt * 7.5;
        orb.rotation.x += dt * 4.2;
        const s = 1 + Math.sin(p * Math.PI) * 1.4;
        orb.scale.setScalar(s);
        // Pull nearby monsters inward cleanly
        for (const m of this.monsters) {
          if (!m.alive) continue;
          const d = m.pos.distanceTo(center);
          if (d < 12.0 && d > 0.8) {
            const pull = center.clone().sub(m.pos).normalize();
            m.pos.addScaledVector(pull, 6.2 * dt);
            m.staggerTimer = Math.max(m.staggerTimer, 0.5);
          }
        }
      },
    });

    const vortexDmg = 32;
    const pullRadius = 11.5;
    this.damageRadius(center, 7.5, vortexDmg, -4.5, 'Vortex!');
    this.addStyle(320, 'Gravity Vortex!');
    return `Gravity Vortex (${pullRadius.toFixed(1)}m singularity pull)!`;
  }

  public toggleTelekinesis(playerPos: THREE.Vector3, camYawDeg: number): string {
    if (this.heldTkProp) {
      // Throw forward!
      const yr = THREE.MathUtils.degToRad(camYawDeg);
      const dir = new THREE.Vector3(-Math.sin(yr), 0.12, -Math.cos(yr)).normalize();
      this.heldTkProp.held = false;
      this.heldTkProp.vel.copy(dir.multiplyScalar(22.0));
      this.heldTkProp = null;
      this.addStyle(220, 'TK Launch!');
      return 'Telekinesis Launch!';
    }

    let nearest = this.tkProps[0];
    let bestD = 12.0;
    for (const prop of this.tkProps) {
      const d = prop.mesh.position.distanceTo(playerPos);
      if (d < bestD) {
        bestD = d;
        nearest = prop;
      }
    }
    if (!nearest || bestD > 12.0) return 'No crate nearby for Telekinesis';
    nearest.held = true;
    this.heldTkProp = nearest;
    return 'Telekinesis Grabbed Crate · Press G again to launch!';
  }

  private resolveSmartAimYaw(
    playerPos: THREE.Vector3,
    camYawDeg: number,
    explicitTarget?: THREE.Vector3 | null
  ): number {
    if (explicitTarget) {
      const dx = explicitTarget.x - playerPos.x;
      const dz = explicitTarget.z - playerPos.z;
      if (Math.hypot(dx, dz) > 0.15) return Math.atan2(dx, dz);
    }

    const camRad = THREE.MathUtils.degToRad(camYawDeg);
    const camFwdX = -Math.sin(camRad);
    const camFwdZ = -Math.cos(camRad);

    let bestPos: THREE.Vector3 | null = null;
    let bestScore = -Infinity;
    const consider = (pos: THREE.Vector3, bonus: number) => {
      const dx = pos.x - playerPos.x;
      const dz = pos.z - playerPos.z;
      const d = Math.hypot(dx, dz);
      if (d > 14.0) return;
      const dot = d > 0.1 ? (dx / d) * camFwdX + (dz / d) * camFwdZ : 1;
      if (d > 6.5 && dot < 0.25) return;
      const score = dot * 12.0 - d + bonus;
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    };

    for (const m of this.monsters) {
      if (m.alive) consider(m.pos, 0);
    }
    if (this.bossAlive) consider(this.bossSpawn, 1.5);
    if (Math.abs(playerPos.y - this.dojoDummyPos.y) < 2.2) consider(this.dojoDummyPos, 2.5);
    const extPos = this.externalBossHook?.getPos();
    if (extPos) consider(extPos, 2.0);

    if (bestPos) {
      const bp = bestPos as THREE.Vector3;
      return Math.atan2(bp.x - playerPos.x, bp.z - playerPos.z);
    }
    return Math.atan2(camFwdX, camFwdZ);
  }

  private findTargetAlongDir(playerPos: THREE.Vector3, dir: THREE.Vector3, maxRange: number): THREE.Vector3 | null {
    let bestD = maxRange;
    let best: THREE.Vector3 | null = null;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const toM = m.pos.clone().sub(playerPos);
      toM.y = 0;
      const d = toM.length();
      if (d > 0.1 && d < bestD && toM.normalize().dot(dir) > 0.45) {
        bestD = d;
        best = m.pos.clone();
      }
    }
    if (this.bossAlive) {
      const toB = this.bossSpawn.clone().sub(playerPos);
      toB.y = 0;
      const d = toB.length();
      if (d > 0.1 && d < bestD + 2.0 && toB.normalize().dot(dir) > 0.4) {
        best = this.bossSpawn.clone();
      }
    }
    const extPos = this.externalBossHook?.getPos();
    if (extPos) {
      const toK = extPos.clone().sub(playerPos);
      toK.y = 0;
      const d = toK.length();
      if (d > 0.1 && d < bestD + 3.0 && toK.normalize().dot(dir) > 0.35) {
        best = extPos.clone();
      }
    }
    return best;
  }

  private damageInCone(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    range: number,
    dmg: number,
    minDot = 0.2,
    hitSet?: Set<string>,
    isCrit = false,
    label?: string,
    knockStrength = 7.4
  ): { hits: number; kills: number } {
    let hits = 0;
    let kills = 0;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const toM = m.pos.clone().sub(origin);
      toM.y = 0;
      const dist = toM.length();
      if (dist <= range && (dist < 1.35 || toM.normalize().dot(dir) >= minDot)) {
        hitSet?.add(m.id);
        const killed = this.damageMonster(m, dmg, dir.clone().multiplyScalar(knockStrength), label, isCrit);
        hits++;
        if (killed) kills++;
      }
    }
    if (this.bossAlive && this.bossSpawn.distanceTo(origin) <= range + 2.2) {
      hitSet?.add('__boss__');
      const killed = this.damageBoss(dmg, label, isCrit);
      hits++;
      if (killed) kills++;
    }
    const extPos = this.externalBossHook?.getPos();
    const extR = this.externalBossHook?.getRadius() ?? 3.5;
    if (extPos && extPos.distanceTo(origin) <= range + extR) {
      hitSet?.add('__ext_kaiju__');
      const scaled = Math.max(1, Math.round(dmg * this.damageMultiplier * (this.auraEmpower ? 1.25 : 1.0)));
      const killed = this.externalBossHook!.damage(scaled, label);
      this.spawnHitCrossVfx(
        new THREE.Vector3(extPos.x, extPos.y + 3.0, extPos.z),
        killed || isCrit,
        isCrit ? '#ffe27a' : '#9ff8ff'
      );
      hits++;
      if (killed) kills++;
    }
    if (
      Math.abs(origin.y - this.dojoDummyPos.y) < 2.2 &&
      Math.hypot(this.dojoDummyPos.x - origin.x, this.dojoDummyPos.z - origin.z) <= range + 0.9
    ) {
      hitSet?.add('__dojo_dummy__');
      this.hitDojoDummy(dmg, dir, label, isCrit);
      hits++;
    }
    return { hits, kills };
  }

  private hitDojoDummy(dmg: number, dir: THREE.Vector3, label?: string, isCrit = false): void {
    const scaled = Math.max(1, Math.round(dmg * this.damageMultiplier * (this.auraEmpower ? 1.25 : 1.0)));
    this.dojoComboHits += 1;
    this.dojoComboDmg += scaled;
    this.dojoComboResetTtl = 3.2;
    this.dojoHitFlashTimer = 0.14;
    this.applyMeshHitTint(this.dojoDummyPivot, true);
    // Physical spring-back wobble impulse away from Kimuki's strike vector
    const impulse = isCrit ? 6.8 : 4.6;
    this.dojoRockVelX += dir.z * impulse;
    this.dojoRockVelZ -= dir.x * impulse;
    const hitPt = new THREE.Vector3(this.dojoDummyPos.x, this.dojoDummyPos.y + 1.15, this.dojoDummyPos.z);
    this.spawnHitCrossVfx(hitPt, isCrit, isCrit ? '#ffd052' : '#7ef8ff');
    this.emitCombatHit(10);
    const tag = label ? `${label} · x${this.dojoComboHits}` : `DOJO x${this.dojoComboHits}`;
    this.onDamageEvent?.(
      new THREE.Vector3(this.dojoDummyPos.x, this.dojoDummyPos.y + 1.72, this.dojoDummyPos.z),
      scaled,
      tag
    );
  }

  private damageRadius(center: THREE.Vector3, radius: number, dmg: number, knockSpeed: number, label?: string): number {
    let count = 0;
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const toM = m.pos.clone().sub(center);
      toM.y = 0;
      const d = toM.length();
      if (d <= radius) {
        const push = d > 0.1 ? toM.normalize().multiplyScalar(knockSpeed) : new THREE.Vector3(0, 0, knockSpeed);
        this.damageMonster(m, dmg, push, label);
        count++;
      }
    }
    if (this.bossAlive && this.bossSpawn.distanceTo(center) <= radius + 2.5) {
      this.damageBoss(dmg, label);
      count++;
    }
    const extPos = this.externalBossHook?.getPos();
    const extR = this.externalBossHook?.getRadius() ?? 3.5;
    if (extPos && extPos.distanceTo(center) <= radius + extR) {
      const scaled = Math.max(1, Math.round(dmg * this.damageMultiplier * (this.auraEmpower ? 1.25 : 1.0)));
      this.externalBossHook!.damage(scaled, label);
      count++;
    }
    if (
      Math.abs(center.y - this.dojoDummyPos.y) < 2.2 &&
      Math.hypot(this.dojoDummyPos.x - center.x, this.dojoDummyPos.z - center.z) <= radius + 0.9
    ) {
      const toD = this.dojoDummyPos.clone().sub(center);
      toD.y = 0;
      const dDir = toD.lengthSq() > 0.01 ? toD.normalize() : new THREE.Vector3(0, 0, 1);
      this.hitDojoDummy(dmg, dDir, label, true);
      count++;
    }
    return count;
  }

  private applyMeshHitTint(group: THREE.Object3D, active: boolean): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | undefined;
      if (!mat || !('emissive' in mat)) return;
      if (mat.userData.__origEmissiveHex === undefined) {
        mat.userData.__origEmissiveHex = mat.emissive.getHex();
        mat.userData.__origEmissiveIntensity = mat.emissiveIntensity;
      }
      if (active) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = Math.max(2.2, (mat.userData.__origEmissiveIntensity as number) + 1.4);
      } else {
        mat.emissive.setHex(mat.userData.__origEmissiveHex as number);
        mat.emissiveIntensity = mat.userData.__origEmissiveIntensity as number;
      }
    });
  }

  private damageMonster(
    m: MonsterActor,
    dmg: number,
    knock: THREE.Vector3,
    label?: string,
    isCrit = false
  ): boolean {
    if (!m.alive) return false;
    const isPassive = Boolean(label && (label.includes('Orbit') || label.includes('Static')));
    const interrupted = !isPassive && m.windupTimer > 0;
    const critHit = isCrit || Boolean(label && label.toUpperCase().includes('CRIT'));
    const interruptMult = interrupted ? 1.2 : 1.0;
    const scaledDmg = Math.max(
      1,
      Math.round(dmg * this.damageMultiplier * (this.auraEmpower ? 1.25 : 1.0) * interruptMult)
    );
    m.hp = Math.max(0, m.hp - scaledDmg);

    // Tactile knockback impulse on stagger (heavier poise on Basalt Golem)
    const poise = m.archetype === 'basalt_golem' ? 0.58 : m.archetype === 'tempest_wisp' ? 1.12 : 1.0;
    const knockBoost = interrupted ? 1.35 : critHit ? 1.22 : 1.0;
    m.vel.addScaledVector(knock, poise * knockBoost);
    m.staggerTimer = Math.max(m.staggerTimer, interrupted ? 0.78 : critHit ? 0.62 : 0.48);
    m.hitFlashTimer = critHit || interrupted ? 0.13 : 0.11;
    if (interrupted) {
      m.windupTimer = 0;
      m.telegraphTimer = 0;
      m.attackCooldown = Math.max(m.attackCooldown, 1.65);
      this.addStyle(240, 'Counter Interrupt!');
    }

    const displayLabel = interrupted && !label ? 'COUNTER!' : label;
    const hitWorld = new THREE.Vector3(m.pos.x, m.spawn.y + 1.15, m.pos.z);
    this.onDamageEvent?.(new THREE.Vector3(m.pos.x, m.spawn.y + 1.55, m.pos.z), scaledDmg, displayLabel);
    this.emitCombatHit(isPassive ? 4 : interrupted ? 13 : 9);
    const killed = m.hp <= 0;
    const sparkHex = interrupted
      ? '#ff85b3'
      : critHit
        ? '#ffe27a'
        : isPassive
          ? '#72f6ff'
          : '#9ff8ff';
    this.spawnHitCrossVfx(hitWorld, killed || critHit, sparkHex);

    if (!isPassive) {
      if (killed) {
        this.triggerHitstop(0.046);
        this.onShake(0.24);
      } else if (critHit || interrupted) {
        this.triggerHitstop(0.034);
        this.onShake(0.17);
      } else {
        this.triggerHitstop(0.025);
        this.onShake(0.08);
      }
    }

    if (killed) {
      m.alive = false;
      m.windupTimer = 0;
      m.telegraphTimer = 0;
      m.isActiveDuelist = false;
      m.mesh.visible = false;
      m.mesh.scale.setScalar(m.baseScale);
      this.applyMeshHitTint(m.mesh, false);
      m.respawnTimer = 26.0;
      this.slainCount += 1;
      this.onReward(m.rewardSparks, `Defeated ${m.name}! +${m.rewardSparks}✦`);
      this.onMonsterSlain?.(m.archetype, m.name, m.pos.clone());
      this.addStyle(650, `${m.name} Slain!`);

      const groupKey =
        m.archetype === 'shadow_stalker'
          ? 'alley'
          : m.archetype === 'tempest_wisp'
            ? 'coast'
            : 'golems';
      const remainingInGroup = this.monsters.some((other) => other.alive && other.archetype === m.archetype);
      const nowMs = performance.now();
      const lastCleared = this.hordeClearedAt.get(groupKey) ?? 0;
      if (!remainingInGroup && nowMs - lastCleared > 32000) {
        this.hordeClearedAt.set(groupKey, nowMs);
        const label =
          groupKey === 'alley'
            ? 'Midtown Stalker Horde'
            : groupKey === 'coast'
              ? 'Sakura Coast Wisp Pack'
              : 'Volcanic Basalt Vanguard';
        this.onHordeCleared?.(groupKey, label);
      }
    } else {
      this.applyMeshHitTint(m.mesh, true);
    }
    return killed;
  }

  private damageBoss(dmg: number, label?: string, isCrit = false): boolean {
    if (!this.bossAlive) return false;
    const isPassive = Boolean(label && (label.includes('Orbit') || label.includes('Static')));
    const critHit = isCrit || Boolean(label && label.toUpperCase().includes('CRIT'));
    const scaledDmg = Math.max(1, Math.round(dmg * this.damageMultiplier * (this.auraEmpower ? 1.25 : 1.0)));
    this.bossHp = Math.max(0, this.bossHp - scaledDmg);
    const hitPos = new THREE.Vector3(this.bossSpawn.x, this.bossSpawn.y + 2.6, this.bossSpawn.z);
    this.onDamageEvent?.(new THREE.Vector3(this.bossSpawn.x, this.bossSpawn.y + 3.4, this.bossSpawn.z), scaledDmg, label);
    this.emitCombatHit(isPassive ? 4 : 9);
    const killed = this.bossHp <= 0;
    this.spawnHitCrossVfx(hitPos, killed || critHit, critHit ? '#ffe27a' : '#ffb678');
    if (!isPassive) {
      if (killed) {
        this.triggerHitstop(0.048);
        this.onShake(0.38);
      } else if (critHit) {
        this.triggerHitstop(0.036);
        this.onShake(0.18);
      }
    }
    if (killed) {
      this.bossAlive = false;
      this.bossGroup.visible = false;
      this.onReward(250, 'OBSIDIAN TITAN DEFEATED! +250✦');
      this.onMonsterSlain?.('boss', 'Obsidian Titan', this.bossSpawn.clone());
      this.addStyle(1500, 'TITAN SLAYER!');
    }
    return killed;
  }

  public applyExternalDamage(dmg: number): void {
    this.applyIncomingDamage(dmg);
  }

  private applyIncomingDamage(dmg: number): void {
    if (this.dodgeInvulnTimer > 0) return;
    this.enterCombatStance(5.0);
    this.playerHp = Math.max(0, this.playerHp - dmg);
    this.onShake(0.2);
    if (this.playerHp <= 0) {
      this.streak=this.focusTime=0;
      this.playerHp = this.playerMaxHp;
      this.onPlayerDowned?.();
    }
  }

  public clearTransientCombatVfx(): void {
    this.streak=this.focusTime=0;
    this.windWallsActive = false;
    this.windWallTtl = 0;
    this.lastAttackTtl = 0;
    this.slashCooldown = 0;
    this.pulseCooldown = 0;
    this.vortexCooldown = 0;
    this.starfallCooldown = 0;
    this.comboResetTtl = 0;
    this.queuedSlash = false;
    this.slashSwingT = 1;
    this.hitstopTimer = 0;
    this.windWallLight.intensity = 0;
    for (const wm of this.windWallMeshes) wm.visible = false;
    for (const pr of this.projectiles) this.scene.remove(pr.mesh);
    this.projectiles.length = 0;
    for (const fx of this.effects) this.scene.remove(fx.mesh);
    this.effects.length = 0;
    if (this.heldTkProp) {
      this.heldTkProp.held = false;
      this.heldTkProp.vel.set(0, 0, 0);
      this.heldTkProp.mesh.position.copy(this.heldTkProp.home);
      this.heldTkProp = null;
    }
  }

  public rematchBoss(): void {
    this.bossHp = this.bossMaxHp;
    this.bossAlive = true;
    this.bossGroup.visible = true;
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYawDeg: number,
    camYawDeg = this.lastCamYawDeg
  ): void {
    this.lastCamYawDeg = camYawDeg;
    this.focusTime=Math.max(0,this.focusTime-dt);
    if(!this.focusTime || (playerPos.y>10 && playerPos.y<17.0))this.streak=0;
    if (this.dodgeInvulnTimer > 0) this.dodgeInvulnTimer = Math.max(0, this.dodgeInvulnTimer - dt);
    if (this.counterKickWindow > 0) this.counterKickWindow = Math.max(0, this.counterKickWindow - dt);
    if (this.perfectDodgeCooldown > 0) this.perfectDodgeCooldown = Math.max(0, this.perfectDodgeCooldown - dt);

    // Update Rooftop Sky Dojo Dummy damped spring oscillation & sparring telegraph pulse
    if (this.dojoDummyPivot) {
      const kSpring = 52.0;
      const damp = 6.4;
      this.dojoRockVelX += (-kSpring * this.dojoRockX - damp * this.dojoRockVelX) * dt;
      this.dojoRockVelZ += (-kSpring * this.dojoRockZ - damp * this.dojoRockVelZ) * dt;
      this.dojoRockX = THREE.MathUtils.clamp(this.dojoRockX + this.dojoRockVelX * dt, -0.58, 0.58);
      this.dojoRockZ = THREE.MathUtils.clamp(this.dojoRockZ + this.dojoRockVelZ * dt, -0.58, 0.58);
      this.dojoDummyPivot.rotation.set(this.dojoRockX, 0, this.dojoRockZ);

      if (this.dojoHitFlashTimer > 0) {
        this.dojoHitFlashTimer = Math.max(0, this.dojoHitFlashTimer - dt);
        if (this.dojoHitFlashTimer <= 0) this.applyMeshHitTint(this.dojoDummyPivot, false);
      }
      if (this.dojoComboResetTtl > 0) {
        this.dojoComboResetTtl = Math.max(0, this.dojoComboResetTtl - dt);
        if (this.dojoComboResetTtl <= 0) {
          this.dojoComboHits = 0;
          this.dojoComboDmg = 0;
        }
      }

      const nearDojo =
        Math.abs(playerPos.y - this.dojoDummyPos.y) < 2.2 &&
        Math.hypot(playerPos.x - this.dojoDummyPos.x, playerPos.z - this.dojoDummyPos.z) <= 6.2;
      if (nearDojo) {
        if (this.dojoTelegraphTimer > 0) {
          this.dojoTelegraphTimer = Math.max(0, this.dojoTelegraphTimer - dt);
        } else {
          this.dojoTelegraphCycle -= dt;
          if (this.dojoTelegraphCycle <= 0) {
            this.dojoTelegraphTimer = 1.25;
            this.dojoTelegraphCycle = 4.6;
          }
        }
      } else {
        this.dojoTelegraphTimer = 0;
        this.dojoTelegraphCycle = 2.0;
      }

      const ringMat = this.dojoTelegraphRing.material as THREE.MeshBasicMaterial;
      if (this.dojoTelegraphTimer > 0) {
        this.dojoTelegraphRing.visible = true;
        const p = 1 - this.dojoTelegraphTimer / 1.25;
        const sc = 0.72 + p * 1.15;
        this.dojoTelegraphRing.scale.set(sc, sc, 1);
        ringMat.opacity = Math.sin(p * Math.PI) * 0.92;
      } else {
        this.dojoTelegraphRing.visible = false;
        ringMat.opacity = 0;
      }
    }

    // 1. Style decay, combo window & buffered slash trigger
    if (this.styleDecay > 0) {
      this.styleDecay -= dt;
      if (this.styleDecay <= 0) this.styleScore = Math.max(0, this.styleScore - 420 * dt);
    }
    // Psychic regeneration (faster inside Emerald Safe Zone ring!)
    const inRing = this.isInsideSafeRing(playerPos);
    const regenRate = inRing ? 14.0 : 0.8;
    if (this.playerHp < this.playerMaxHp) {
      this.playerHp = Math.min(this.playerMaxHp, this.playerHp + regenRate * dt);
    }
    if (inRing && !this.lastSafeZonePlayer) {
      this.addStyle(60, 'Emerald Sanctuary');
    }
    this.lastSafeZonePlayer = inRing;
    if (this.slashCooldown > 0) this.slashCooldown = Math.max(0, this.slashCooldown - dt);
    if (this.pulseCooldown > 0) this.pulseCooldown = Math.max(0, this.pulseCooldown - dt);
    if (this.vortexCooldown > 0) this.vortexCooldown = Math.max(0, this.vortexCooldown - dt);
    if (this.starfallCooldown > 0) this.starfallCooldown = Math.max(0, this.starfallCooldown - dt);
    if (this.comboResetTtl > 0) {
      this.comboResetTtl = Math.max(0, this.comboResetTtl - dt);
      if (this.comboResetTtl <= 0) this.slashStage = 0;
    }
    if (this.queuedSlash && this.slashCooldown <= 0) {
      this.queuedSlash = false;
      const target = this.queuedTargetPos;
      this.queuedTargetPos = null;
      const buffered = this.executeSlash(playerPos, playerYawDeg, camYawDeg, target);
      this.onBufferedSlash?.(buffered);
    }

    if (this.martialCooldown > 0) this.martialCooldown = Math.max(0, this.martialCooldown - dt);
    if (this.martialComboResetTtl > 0) this.martialComboResetTtl = Math.max(0, this.martialComboResetTtl - dt);
    if (this.queuedMartial && this.martialCooldown <= 0.005) {
      const target = this.queuedMartialTargetPos;
      this.queuedMartial = false;
      this.queuedMartialTargetPos = null;
      const res = this.requestMartialStrike(playerPos, playerYawDeg, camYawDeg, target);
      if (res.didStrike) this.onBufferedMartial?.(res);
    }

    // 2. Auto-combat sheathing + Orbiting Katanas + Gravity Orbs + Passive Damage
    this.psychicRoot.position.copy(playerPos);
    const playerSafe = this.isPlayerSafe(playerPos);
    if (this.manualSheatheGrace > 0) this.manualSheatheGrace = Math.max(0, this.manualSheatheGrace - dt);
    if (this.combatStanceTtl > 0) this.combatStanceTtl = Math.max(0, this.combatStanceTtl - dt);

    if (!playerSafe && !this.chillMode && this.manualSheatheGrace <= 0) {
      let hostileNear = false;
      for (const m of this.monsters) {
        if (m.alive && m.pos.distanceTo(playerPos) < 10.5) {
          hostileNear = true;
          break;
        }
      }
      if (!hostileNear && this.bossAlive && this.bossSpawn.distanceTo(playerPos) < 20.0) hostileNear = true;
      const extPos = this.externalBossHook?.getPos();
      if (!hostileNear && extPos && extPos.distanceTo(playerPos) < 24.0) hostileNear = true;
      if (hostileNear) this.enterCombatStance(2.4);
    }

    if (this.swordEquipped && this.combatStanceTtl <= 0) {
      this.swordEquipped = false;
      this.psychicRoot.visible = false;
      this.windWallsActive = false;
      this.windWallTtl = 0;
    }

    if (this.swordEquipped) {
      if (this.lastAttackTtl > 0) this.lastAttackTtl = Math.max(0, this.lastAttackTtl - dt);
      const orbitSpd = this.lastAttackTtl > 0 ? 9.5 : 3.1;
      this.orbitAngle = (this.orbitAngle + orbitSpd * dt) % (Math.PI * 2);

      let desiredOffset: THREE.Vector3;
      let desiredYaw: number;
      let desiredPitch = 0;
      let desiredRoll = Math.PI / 3;

      if (this.slashSwingT < 1) {
        this.slashSwingT = Math.min(1, this.slashSwingT + dt / Math.max(0.05, this.slashSwingDuration));
        const eased = 1 - Math.pow(1 - this.slashSwingT, 4);
        const startOff = this.slashStage === 3 ? -Math.PI * 0.95 : -1.35 * this.slashDirSign;
        const endOff = this.slashStage === 3 ? Math.PI * 1.15 : 1.42 * this.slashDirSign;
        const sweepAng = startOff + (endOff - startOff) * eased;
        const worldAng = this.slashAimYaw + sweepAng;
        const swingR = this.slashStage === 3 ? 2.05 : 1.72;
        desiredOffset = new THREE.Vector3(
          Math.sin(worldAng) * swingR,
          1.14 + Math.sin(sweepAng * this.slashDirSign) * this.slashTilt * 0.85,
          Math.cos(worldAng) * swingR
        );
        desiredYaw = worldAng + (this.slashDirSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
        desiredPitch = 0.25;
        desiredRoll = Math.PI * 0.44 + this.slashTilt * 0.65;
        this.bladeOffsetCur.lerp(desiredOffset, Math.min(1, 28 * dt));
      } else {
        const r = 0.94;
        desiredOffset = new THREE.Vector3(
          Math.cos(this.orbitAngle) * r,
          1.25 + Math.sin(elapsed * 3.1) * 0.14,
          Math.sin(this.orbitAngle) * r
        );
        desiredYaw = -this.orbitAngle + Math.PI * 0.5;
        this.bladeOffsetCur.lerp(desiredOffset, 1 - Math.exp(-11 * dt));
      }

      // Keep primary weapon synced with level progression (Lv.1 Remote -> Lv.2+ Astral Katana)
      this.remoteModel.visible = this.playerLevel < 2;
      this.katanaModel.visible = this.playerLevel >= 2;

      // Position all unlocked orbiting weapons (1..3)
      for (let i = 0; i < this.bladeMeshes.length; i++) {
        const b = this.bladeMeshes[i];
        b.visible = i < this.liveBlades;
        if (!b.visible) continue;
        if (i === 0) {
          b.position.copy(this.bladeOffsetCur);
          b.rotation.set(desiredPitch, desiredYaw, desiredRoll);
        } else {
          const ang = this.orbitAngle + (i / this.liveBlades) * Math.PI * 2;
          const rExtra = 0.98 + (i % 2) * 0.15;
          const tgt = new THREE.Vector3(
            Math.cos(ang) * rExtra,
            1.16 + Math.sin(elapsed * 3.1 + i * 1.25) * 0.16,
            Math.sin(ang) * rExtra
          );
          this.bladeOffsetsCur[i].lerp(tgt, 1 - Math.exp(-10 * dt));
          b.position.copy(this.bladeOffsetsCur[i]);
          b.rotation.set(
            this.slashSwingT < 1 ? 0.35 : 0.08,
            -ang + Math.PI * 0.5,
            Math.PI * 0.34
          );
        }
      }
      this.haloRing.position.y = 1.25;
      this.haloRing.rotation.z = elapsed * 2.2;
      (this.haloRing.material as THREE.MeshBasicMaterial).color.set('#6df5ff');

      // Passive Gravity Orbs removed — keep orbs hidden to avoid OP auto-kills
      for (let i = 0; i < this.gravityOrbs.length; i++) {
        this.gravityOrbs[i].visible = false;
      }

      // Update Orbit Trail arc following the floating blade
      const trailMat = this.orbitTrailMesh.material as THREE.ShaderMaterial;
      trailMat.uniforms.uBoost.value = this.slashSwingT < 1 || this.lastAttackTtl > 0 ? 1.0 : 0.0;
      const bladeAngle = Math.atan2(this.bladeOffsetCur.x, this.bladeOffsetCur.z);
      this.orbitTrailMesh.rotation.z = bladeAngle - Math.PI * 0.68;
      this.orbitTrailMesh.position.y = this.bladeOffsetCur.y;
      const trailR = Math.max(0.85, Math.hypot(this.bladeOffsetCur.x, this.bladeOffsetCur.z)) / 0.95;
      this.orbitTrailMesh.scale.setScalar(trailR);

      // Orbiting electrical sparks & lightning arcs into the ground
      this.orbitSparkTimer -= dt;
      if (this.orbitSparkTimer <= 0) {
        this.orbitSparkTimer = playerSafe ? 0.26 : 0.095;
        const swordWorld = playerPos.clone().add(this.bladeOffsetCur);
        const tangentX = -Math.sin(bladeAngle);
        const tangentZ = -Math.cos(bladeAngle);
        this.spawnSparkMote(
          swordWorld,
          new THREE.Vector3(tangentX * 1.4 + (Math.random() - 0.5), 0.7 + Math.random() * 0.9, tangentZ * 1.4 + (Math.random() - 0.5)),
          Math.random() > 0.35 ? '#72f8ff' : '#c6a2ff',
          0.048,
          0.24
        );
        if (!playerSafe && Math.random() < 0.42) {
          const groundPt = new THREE.Vector3(
            swordWorld.x + (Math.random() - 0.5) * 0.55,
            Math.max(0.03, playerPos.y + 0.04),
            swordWorld.z + (Math.random() - 0.5) * 0.55
          );
          this.spawnElectricalArc(swordWorld, groundPt, '#6ef7ff');
          this.spawnSparkMote(
            groundPt,
            new THREE.Vector3((Math.random() - 0.5) * 2.2, 1.5 + Math.random(), (Math.random() - 0.5) * 2.2),
            '#9dfcff',
            0.045,
            0.22
          );
        }
      }

      // Static Auto-Defense: Orbiting weapon reliably zaps nearby creatures anytime active!
      if (!playerSafe && !this.chillMode) {
        this.orbitPassiveTimer -= dt;
        if (this.orbitPassiveTimer <= 0) {
          this.orbitPassiveTimer = 0.68;
          const swordWorld = playerPos.clone().add(this.bladeOffsetCur);
          let zapped: MonsterActor | null = null;
          let bestD = 3.2;
          for (const m of this.monsters) {
            if (!m.alive) continue;
            const d = m.pos.distanceTo(playerPos);
            if (d < bestD) {
              bestD = d;
              zapped = m;
            }
          }
          if (zapped) {
            const targetPos = new THREE.Vector3(zapped.pos.x, zapped.spawn.y + 1.15, zapped.pos.z);
            this.spawnElectricalArc(swordWorld, targetPos, '#7cf9ff');
            const push = zapped.pos.clone().sub(playerPos).setY(0);
            if (push.lengthSq() > 0.01) push.normalize().multiplyScalar(3.0);
            this.damageMonster(zapped, 7 + (this.liveBlades - 1) * 2, push, 'Static Arc');
            this.addStyle(25, 'Static Arc');
          } else if (this.bossAlive && this.bossSpawn.distanceTo(playerPos) < 4.2) {
            const bossHitPt = new THREE.Vector3(this.bossSpawn.x, this.bossSpawn.y + 2.2, this.bossSpawn.z);
            this.spawnElectricalArc(swordWorld, bossHitPt, '#ffaa6b');
            this.damageBoss(10, 'Static Arc');
            this.addStyle(30, 'Static Arc');
          } else {
            const extPos = this.externalBossHook?.getPos();
            if (extPos && extPos.distanceTo(playerPos) < (this.externalBossHook?.getRadius() ?? 3.5) + 2.8) {
              const kaijuPt = new THREE.Vector3(extPos.x, extPos.y + 3.2, extPos.z);
              this.spawnElectricalArc(swordWorld, kaijuPt, '#ff7898');
              const scaled = Math.max(1, Math.round(10 * this.damageMultiplier));
              this.externalBossHook!.damage(scaled, 'Static Arc');
              this.addStyle(35, 'Static Arc');
            }
          }
        }
      }
    }

    if (playerSafe && this.windWallsActive) {
      this.windWallTtl = Math.min(this.windWallTtl, 0.22) - dt * 3.0;
      if (this.windWallTtl <= 0) {
        this.windWallTtl = 0;
        this.windWallsActive = false;
      }
    } else if (this.windWallTtl > 0) {
      this.windWallTtl -= dt;
      if (this.windWallTtl <= 0) this.windWallsActive = false;
    }
    this.windWallLight.intensity = this.windWallsActive ? 0.55 : 0;
    this.windWallMeshes.forEach((wm, idx) => {
      wm.visible = this.windWallsActive;
      if (this.windWallsActive) {
        (wm.material as THREE.ShaderMaterial).uniforms.uTime.value = elapsed;
        wm.position.set(0, 1.05 + Math.sin(elapsed * 5.0 + idx) * 0.08, 0);
        wm.rotation.y = elapsed * 3.6 + idx * Math.PI;
      }
    });

    // 3. Telekinesis held prop float & collision impact
    for (const p of this.tkProps) {
      if (p.held) {
        const target = new THREE.Vector3(
          playerPos.x + Math.sin(THREE.MathUtils.degToRad(playerYawDeg)) * 2.2,
          playerPos.y + 1.5,
          playerPos.z + Math.cos(THREE.MathUtils.degToRad(playerYawDeg)) * 2.2
        );
        p.mesh.position.lerp(target, Math.min(1, 14 * dt));
        p.mesh.rotation.y += dt * 3.5;
      } else if (p.vel.lengthSq() > 0.1) {
        p.vel.y -= 9.8 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        for (const m of this.monsters) {
          if (m.alive && m.pos.distanceTo(p.mesh.position) < 1.6) {
            this.damageMonster(m, 48, p.vel.clone().multiplyScalar(0.4), 'TK Launch!');
            p.vel.multiplyScalar(-0.3);
          }
        }
        if (p.mesh.position.y < p.home.y) {
          p.mesh.position.y = p.home.y;
          p.vel.set(0, 0, 0);
        }
      }
    }

    // 4. Monsters AI (Intimate Duelist Cap = 2 active duelists; extras circle cautiously), Respawn & Enemy Bolts
    const activeKaijuPos = this.externalBossHook?.getPos() ?? null;
    const kaijuDuelActive = Boolean(activeKaijuPos && activeKaijuPos.distanceTo(playerPos) < 26.0);
    const suppressAggro = playerSafe || this.chillMode || kaijuDuelActive;

    const activeDuelistIds = new Set<string>();
    if (!suppressAggro) {
      const candidates: Array<{ m: MonsterActor; score: number }> = [];
      for (const m of this.monsters) {
        if (!m.alive) continue;
        const dist = m.pos.distanceTo(playerPos);
        if (dist < 15.5) {
          // Small hysteresis keeps current duelists committed instead of flickering
          candidates.push({ m, score: dist - (m.isActiveDuelist ? 1.8 : 0) });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      for (let i = 0; i < Math.min(MAX_ACTIVE_DUELISTS, candidates.length); i++) {
        activeDuelistIds.add(candidates[i].m.id);
      }
    }

    for (const m of this.monsters) {
      if (!m.alive) {
        m.respawnTimer -= dt;
        if (m.respawnTimer <= 0) {
          m.alive = true;
          m.hp = m.maxHp;
          m.windupTimer = 0;
          m.telegraphTimer = 0;
          m.isActiveDuelist = false;
          m.pos.copy(m.spawn);
          m.vel.set(0, 0, 0);
          m.mesh.position.copy(m.spawn);
          m.mesh.visible = true;
        }
        continue;
      }

      if (m.staggerTimer > 0) m.staggerTimer -= dt;
      if (m.attackCooldown > 0) m.attackCooldown -= dt;
      if (m.telegraphTimer > 0) m.telegraphTimer -= dt;
      if (m.hitFlashTimer > 0) {
        m.hitFlashTimer = Math.max(0, m.hitFlashTimer - dt);
        if (m.hitFlashTimer <= 0) {
          this.applyMeshHitTint(m.mesh, false);
          m.mesh.scale.setScalar(m.baseScale);
        } else {
          const punch = 1 + (m.hitFlashTimer / 0.13) * 0.16;
          m.mesh.scale.set(punch, 1 - (punch - 1) * 0.7, punch);
        }
      }

      // Knockback velocity decay + Emerald Safe Zone sanctuary pushback
      m.pos.addScaledVector(m.vel, dt);
      m.vel.multiplyScalar(Math.max(0, 1 - 6.8 * dt));

      const toSafeX = m.pos.x - this.safeZonePos.x;
      const toSafeZ = m.pos.z - this.safeZonePos.z;
      const distSafe = Math.hypot(toSafeX, toSafeZ);
      if (distSafe < 4.15) {
        const nx = distSafe > 0.01 ? toSafeX / distSafe : 0;
        const nz = distSafe > 0.01 ? toSafeZ / distSafe : 1;
        m.pos.x = this.safeZonePos.x + nx * 4.15;
        m.pos.z = this.safeZonePos.z + nz * 4.15;
      }

      const distToPlayer = m.pos.distanceTo(playerPos);
      m.isActiveDuelist = activeDuelistIds.has(m.id);

      if (!suppressAggro && distToPlayer < 15.5 && m.staggerTimer <= 0) {
        const toP = playerPos.clone().sub(m.pos);
        toP.y = 0;
        const d = toP.length();
        const dir = d > 0.01 ? toP.normalize() : new THREE.Vector3(0, 0, 1);
        m.mesh.rotation.y = Math.atan2(dir.x, dir.z);

        if (m.isActiveDuelist) {
          const desiredRange = m.archetype === 'tempest_wisp' ? 7.6 : 2.15;
          if (m.windupTimer > 0) {
            // Clear visual windup anticipation before strike lands (interruptible by slashing!)
            m.windupTimer -= dt;
            if (m.hitFlashTimer <= 0) {
              const coil = 1 + Math.sin(elapsed * 26) * 0.06;
              m.mesh.scale.set(m.baseScale * coil, m.baseScale * (2 - coil), m.baseScale * coil);
            }
            if (m.windupTimer <= 0) {
              m.mesh.scale.setScalar(m.baseScale);
              if (m.archetype === 'tempest_wisp') {
                // Fire Tempest Bolt (can be deflected by Wind Walls!)
                const bolt = new THREE.Mesh(
                  new THREE.SphereGeometry(0.2, 8, 8),
                  new THREE.MeshBasicMaterial({ color: '#78d5ff' })
                );
                bolt.position.set(m.pos.x, m.pos.y + 1.35, m.pos.z);
                this.scene.add(bolt);
                const boltDir = playerPos.clone().add(new THREE.Vector3(0, 1.0, 0)).sub(bolt.position).normalize();
                this.projectiles.push({
                  mesh: bolt,
                  pos: bolt.position.clone(),
                  vel: boltDir.multiplyScalar(13.5),
                  fromEnemy: true,
                  damage: 14,
                  ttl: 3.0,
                  maxTtl: 3.0,
                });
                m.attackCooldown = 2.9;
              } else if (d <= desiredRange + 1.45) {
                // Telegraphed melee strike lands if player didn't dodge or interrupt
                const dmg = m.archetype === 'basalt_golem' ? 18 : 10;
                this.applyIncomingDamage(dmg);
                m.attackCooldown = m.archetype === 'basalt_golem' ? 2.8 : 2.1;
              } else {
                m.attackCooldown = 1.1;
              }
            }
          } else if (d > desiredRange) {
            const spd = m.archetype === 'shadow_stalker' ? 3.8 : m.archetype === 'tempest_wisp' ? 3.2 : 2.2;
            m.pos.addScaledVector(dir, spd * dt);
          } else if (m.attackCooldown <= 0) {
            const windup =
              m.archetype === 'basalt_golem' ? 0.68 : m.archetype === 'tempest_wisp' ? 0.56 : 0.48;
            m.windupTimer = windup;
            m.telegraphTimer = windup;
          }
        } else {
          // Non-duelist nearby monsters hold perimeter & circle cautiously instead of dogpiling
          m.windupTimer = 0;
          const waitRadius = m.archetype === 'tempest_wisp' ? 9.4 : 7.8;
          const tangent = new THREE.Vector3(-dir.z * m.circleDir, 0, dir.x * m.circleDir);
          const radialAdjust = d < waitRadius - 0.8 ? -1.4 : d > waitRadius + 1.2 ? 1.2 : 0;
          m.pos.addScaledVector(tangent, 1.85 * dt);
          if (radialAdjust !== 0) {
            m.pos.addScaledVector(dir, radialAdjust * dt);
          }
        }
      } else {
        m.windupTimer = 0;
        // Gentle idle patrol around spawn
        m.pos.x = m.spawn.x + Math.sin(elapsed * 0.7 + m.phase) * 1.4;
        m.pos.z = m.spawn.z + Math.cos(elapsed * 0.6 + m.phase) * 1.4;
      }

      const hover = m.archetype === 'tempest_wisp' ? Math.sin(elapsed * 3.0 + m.phase) * 0.25 : 0;
      m.mesh.position.set(m.pos.x, m.spawn.y + hover, m.pos.z);

      const ud = m.mesh.userData;
      if (m.archetype === 'shadow_stalker' && ud.bodyPivot) {
        const crouchWave = Math.sin(elapsed * 4.4 + m.phase);
        (ud.bodyPivot as THREE.Group).position.y = crouchWave * 0.065;
        (ud.bodyPivot as THREE.Group).rotation.x = 0.08 + crouchWave * 0.05;
        if (ud.aura) {
          (ud.aura as THREE.Group).rotation.y = elapsed * 2.4 + m.phase;
          (ud.aura as THREE.Group).position.y = Math.sin(elapsed * 3.2 + m.phase) * 0.06;
        }
      } else if (m.archetype === 'tempest_wisp' && ud.core) {
        (ud.core as THREE.Mesh).rotation.y = elapsed * 1.8 + m.phase;
        (ud.ring1 as THREE.Mesh).rotation.z = elapsed * 2.4;
        (ud.ring1 as THREE.Mesh).rotation.x = Math.PI / 2 + Math.sin(elapsed * 1.4 + m.phase) * 0.24;
        (ud.ring2 as THREE.Mesh).rotation.x = -elapsed * 1.9;
        (ud.ring2 as THREE.Mesh).rotation.y = Math.PI / 3 + elapsed * 1.3;
        (ud.ring3 as THREE.Mesh).rotation.y = elapsed * 2.7;
        (ud.ring3 as THREE.Mesh).rotation.z = -elapsed * 1.5;
        (ud.shardsPivot as THREE.Group).rotation.y = -elapsed * 3.1 + m.phase;
      } else if (m.archetype === 'basalt_golem' && ud.bodyPivot) {
        const lumber = Math.sin(elapsed * 2.4 + m.phase);
        (ud.bodyPivot as THREE.Group).rotation.z = lumber * 0.035;
        if (ud.magmaCore) {
          const coreMesh = ud.magmaCore as THREE.Mesh;
          coreMesh.scale.setScalar(0.95 + Math.sin(elapsed * 3.2 + m.phase) * 0.09);
          (coreMesh.material as THREE.MeshStandardMaterial).emissiveIntensity =
            2.1 + Math.sin(elapsed * 3.2 + m.phase) * 0.45;
        }
      }
    }

    // 5. Boss idle/engaged animation & counter-rotating runic rings
    if (this.bossAlive) {
      const distBoss = this.bossSpawn.distanceTo(playerPos);
      if (playerPos.y < 10.0 && distBoss < 30.0) {
        const targetYaw = Math.atan2(playerPos.x - this.bossSpawn.x, playerPos.z - this.bossSpawn.z);
        const diff = Math.atan2(Math.sin(targetYaw - this.bossGroup.rotation.y), Math.cos(targetYaw - this.bossGroup.rotation.y));
        this.bossGroup.rotation.y += diff * Math.min(1, 2.2 * dt);
      } else {
        this.bossGroup.rotation.y = elapsed * 0.35;
      }
      const bud = this.bossGroup.userData;
      if (bud.ringOuter) {
        (bud.ringOuter as THREE.Group).rotation.z += dt * 0.95;
        (bud.ringOuter as THREE.Group).rotation.y = Math.sin(elapsed * 0.45) * 0.25;
      }
      if (bud.ringInner) {
        (bud.ringInner as THREE.Group).rotation.z -= dt * 1.35;
        (bud.ringInner as THREE.Group).rotation.y -= dt * 0.55;
      }
      if (bud.magmaCore) {
        (bud.magmaCore as THREE.Mesh).scale.setScalar(0.96 + Math.sin(elapsed * 2.6) * 0.08);
      }
    }

    // 6. Projectiles update & Wind Wall bolt deflection
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.ttl -= dt;
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);

      let remove = pr.ttl <= 0;
      if (pr.fromEnemy) {
        const distShelter = Math.hypot(pr.pos.x - this.safeZonePos.x, pr.pos.z - this.safeZonePos.z);
        const dPlayer = pr.pos.distanceTo(new THREE.Vector3(playerPos.x, playerPos.y + 1.0, playerPos.z));
        if (distShelter < 3.85 && pr.pos.y < 4.5) {
          remove = true;
        } else if (this.windWallsActive && dPlayer < 2.35) {
          // Deflect enemy bolt cleanly back with crisp hitstop, floating popup & 48 counter damage!
          pr.fromEnemy = false;
          pr.vel.negate().multiplyScalar(1.72);
          pr.damage = 48;
          pr.label = 'Wind Deflect!';
          pr.mesh.traverse((o) => {
            const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
            if (mat && 'color' in mat) mat.color.set('#5effea');
          });
          this.spawnHitCrossVfx(pr.pos.clone(), false, '#63ffea');
          this.onDamageEvent?.(pr.pos.clone(), 0, 'PERFECT DEFLECT!');
          this.emitCombatHit(10);
          this.triggerHitstop(0.034);
          this.addStyle(450, 'Wind Deflect!');
          this.onShake(0.24);
        } else if (dPlayer < 0.75) {
          this.applyIncomingDamage(pr.damage);
          remove = true;
        }
      } else {
        const lifeRatio = Math.max(0, Math.min(1, pr.ttl / Math.max(0.05, pr.maxTtl)));
        const fadeOut = Math.min(1, lifeRatio / 0.35);
        const grow = 1.0 + (1 - lifeRatio) * 0.55;
        pr.mesh.scale.setScalar(grow);
        pr.mesh.traverse((o) => {
          const mat = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
          if (mat && mat.transparent) mat.opacity = fadeOut * 0.85;
        });

        for (const m of this.monsters) {
          if (!m.alive || pr.hitSet?.has(m.id)) continue;
          if (pr.pos.distanceTo(new THREE.Vector3(m.pos.x, m.spawn.y + 1.0, m.pos.z)) < 1.75) {
            pr.hitSet?.add(m.id);
          if(!pr.label && pr.hitSet)this.landedSwing(pr.hitSet);
            const knock =
              pr.label === 'Gravity Orb'
                ? playerPos.clone().sub(m.pos).setY(0).normalize().multiplyScalar(2.2)
                : pr.vel.clone().setY(0).normalize().multiplyScalar(5.5);
            this.damageMonster(m, pr.damage, knock, pr.label);
            if (!pr.hitSet) {
              remove = true;
              break;
            }
          }
        }
        if (!remove && this.bossAlive && !pr.hitSet?.has('__boss__') && pr.pos.distanceTo(this.bossSpawn.clone().setY(2.2)) < 2.6) {
          pr.hitSet?.add('__boss__');
          if(!pr.label && pr.hitSet)this.landedSwing(pr.hitSet);
          this.damageBoss(pr.damage, pr.label);
          if (!pr.hitSet) remove = true;
        }
        const extPos = this.externalBossHook?.getPos();
        if (
          !remove &&
          extPos &&
          !pr.hitSet?.has('__ext_kaiju__') &&
          Math.hypot(pr.pos.x - extPos.x, pr.pos.z - extPos.z) < (this.externalBossHook?.getRadius() ?? 3.5) + 0.8
        ) {
          pr.hitSet?.add('__ext_kaiju__');
          if(!pr.label && pr.hitSet)this.landedSwing(pr.hitSet);
          const scaled = Math.max(1, Math.round(pr.damage * this.damageMultiplier));
          this.externalBossHook!.damage(scaled, pr.label);
          if (!pr.hitSet) remove = true;
        }
      }

      if (remove) {
        this.scene.remove(pr.mesh);
        this.projectiles.splice(i, 1);
      }
    }

    // 7. Temporary volumetric VFX cleanup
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
