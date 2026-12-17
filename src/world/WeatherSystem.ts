import * as THREE from 'three';
import type { WeatherKind, WeatherMode } from '../types.ts';

const WEATHER_STORAGE_KEY = 'kimuki_weather_mode_v1';

const WEATHER_MODES: readonly WeatherMode[] = ['auto', 'rain', 'storm', 'snow', 'clear'];

const OBSIDIAN_MOUNTAIN = { x: -32, z: 52, innerR: 22, outerR: 42 };
const SOLSTICE_SPIRE = { x: 18, z: -74, innerR: 16, outerR: 30 };

export interface WeatherFrameState {
  mode: WeatherMode;
  activeKind: WeatherKind;
  label: string;
  icon: string;
  rainIntensity: number;
  snowIntensity: number;
  stormIntensity: number;
  lightningFlash: number;
  mountainSnowFactor: number;
  isIndoors: boolean;
  thunderTriggered: boolean;
}

function createSoftSnowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(232,246,255,0.88)');
  g.addColorStop(1, 'rgba(210,235,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function isInsideLoftInterior(x: number, y: number, z: number): boolean {
  return x >= -5.75 && x <= 5.75 && z >= -5.15 && z <= 5.12 && y >= 12.6 && y <= 17.45;
}

export class WeatherSystem {
  public mode: WeatherMode = 'auto';

  private readonly group = new THREE.Group();
  private readonly rainCount: number;
  private readonly rainPositions: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly rainGeo: THREE.BufferGeometry;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly rainLines: THREE.LineSegments;

  private readonly snowCount: number;
  private readonly snowPositions: Float32Array;
  private readonly snowSeeds: Float32Array;
  private readonly snowGeo: THREE.BufferGeometry;
  private readonly snowMat: THREE.PointsMaterial;
  private readonly snowPoints: THREE.Points;

  private readonly splashCount = 28;
  private readonly splashMesh: THREE.InstancedMesh;
  private readonly splashMat: THREE.MeshBasicMaterial;
  private readonly splashStates: Array<{ x: number; y: number; z: number; age: number; life: number }>;
  private readonly tmpObj = new THREE.Object3D();

  // Auto weather schedule: starts clear briefly, then gently cycles into Rain -> Storm -> Rain -> Clear
  private readonly autoSchedule: Array<{ kind: 'clear' | 'rain' | 'storm'; duration: number }> = [
    { kind: 'clear', duration: 24 },
    { kind: 'rain', duration: 54 },
    { kind: 'storm', duration: 30 },
    { kind: 'rain', duration: 32 },
    { kind: 'clear', duration: 48 },
  ];
  private autoIndex = 0;
  private autoTimer = 0;

  private rainIntensity = 0;
  private snowIntensity = 0;
  private stormIntensity = 0;
  private lightningFlash = 0;
  private nextLightningTtl = 8.5;

  private readonly volumeHalfXZ = 18;
  private readonly volumeHeight = 16;

  constructor(private readonly scene: THREE.Scene) {
    const isMobile =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));

    try {
      const saved = localStorage.getItem(WEATHER_STORAGE_KEY) as WeatherMode | null;
      if (saved && WEATHER_MODES.includes(saved)) {
        this.mode = saved;
      }
    } catch {
      // ignore storage errors
    }

    // 1. Slanted Rain Streaks (single LineSegments draw call)
    this.rainCount = isMobile ? 560 : 1200;
    this.rainPositions = new Float32Array(this.rainCount * 2 * 3);
    this.rainSpeeds = new Float32Array(this.rainCount);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainSpeeds[i] = 17.5 + Math.random() * 8.5;
      this.respawnRainDrop(i, 0, 0, 0, true);
    }
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#bfe8ff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.group.add(this.rainLines);

    // 2. Swirling Soft Snowflakes (single Points draw call)
    this.snowCount = isMobile ? 420 : 900;
    this.snowPositions = new Float32Array(this.snowCount * 3);
    this.snowSeeds = new Float32Array(this.snowCount * 2);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowSeeds[i * 2] = Math.random() * Math.PI * 2;
      this.snowSeeds[i * 2 + 1] = 1.8 + Math.random() * 1.9;
      this.respawnSnowFlake(i, 0, 0, 0, true);
    }
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    this.snowMat = new THREE.PointsMaterial({
      map: createSoftSnowTexture(),
      color: '#f2f9ff',
      size: isMobile ? 0.24 : 0.22,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.snowPoints = new THREE.Points(this.snowGeo, this.snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.group.add(this.snowPoints);

    // 3. Raindrop Ground Splash Ripples (single InstancedMesh draw call)
    const ringGeo = new THREE.RingGeometry(0.06, 0.14, 14);
    ringGeo.rotateX(-Math.PI / 2);
    this.splashMat = new THREE.MeshBasicMaterial({
      color: '#cceeff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.splashMesh = new THREE.InstancedMesh(ringGeo, this.splashMat, this.splashCount);
    this.splashMesh.frustumCulled = false;
    this.splashMesh.visible = false;
    this.splashStates = [];
    for (let i = 0; i < this.splashCount; i++) {
      this.splashStates.push({
        x: 0,
        y: -999,
        z: 0,
        age: Math.random() * 0.45,
        life: 0.36 + Math.random() * 0.22,
      });
    }
    this.group.add(this.splashMesh);

    this.scene.add(this.group);
  }

  public setMode(mode: WeatherMode): WeatherMode {
    this.mode = mode;
    try {
      localStorage.setItem(WEATHER_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
    return this.mode;
  }

  public cycleMode(): WeatherMode {
    const idx = WEATHER_MODES.indexOf(this.mode);
    const next = WEATHER_MODES[(idx + 1) % WEATHER_MODES.length];
    return this.setMode(next);
  }

  private respawnRainDrop(i: number, cx: number, cy: number, cz: number, randomY: boolean): void {
    const x = cx + (Math.random() * 2 - 1) * this.volumeHalfXZ;
    const z = cz + (Math.random() * 2 - 1) * this.volumeHalfXZ;
    const y = randomY
      ? cy - 2 + Math.random() * this.volumeHeight
      : cy + this.volumeHeight - 2 + Math.random() * 3.5;
    const i6 = i * 6;
    this.rainPositions[i6] = x;
    this.rainPositions[i6 + 1] = y;
    this.rainPositions[i6 + 2] = z;
    this.rainPositions[i6 + 3] = x - 0.14;
    this.rainPositions[i6 + 4] = y - 0.72;
    this.rainPositions[i6 + 5] = z - 0.10;
  }

  private respawnSnowFlake(i: number, cx: number, cy: number, cz: number, randomY: boolean): void {
    const x = cx + (Math.random() * 2 - 1) * this.volumeHalfXZ;
    const z = cz + (Math.random() * 2 - 1) * this.volumeHalfXZ;
    const y = randomY
      ? cy - 1.5 + Math.random() * this.volumeHeight
      : cy + this.volumeHeight - 2.5 + Math.random() * 3.5;
    const i3 = i * 3;
    this.snowPositions[i3] = x;
    this.snowPositions[i3 + 1] = y;
    this.snowPositions[i3 + 2] = z;
  }

  private computeMountainSnowFactor(px: number, py: number, pz: number): number {
    const dMtn = Math.hypot(px - OBSIDIAN_MOUNTAIN.x, pz - OBSIDIAN_MOUNTAIN.z);
    const fMtn = THREE.MathUtils.clamp(
      (OBSIDIAN_MOUNTAIN.outerR - dMtn) / (OBSIDIAN_MOUNTAIN.outerR - OBSIDIAN_MOUNTAIN.innerR),
      0,
      1
    );
    const dSpire = Math.hypot(px - SOLSTICE_SPIRE.x, pz - SOLSTICE_SPIRE.z);
    const fSpire = THREE.MathUtils.clamp(
      (SOLSTICE_SPIRE.outerR - dSpire) / (SOLSTICE_SPIRE.outerR - SOLSTICE_SPIRE.innerR),
      0,
      1
    );
    // High altitude rooftop breeze also catches light flurries only near mountain/spire, never downtown roof
    const altBoost = py > 18 && Math.max(fMtn, fSpire) > 0.1 ? 0.25 : 0;
    return Math.min(1, Math.max(fMtn, fSpire * 0.85) + altBoost);
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    groundY: number,
    redAlertActive: boolean
  ): WeatherFrameState {
    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const isIndoors = isInsideLoftInterior(px, py + 0.5, pz);
    const mountainSnowFactor = this.computeMountainSnowFactor(px, py, pz);

    // Advance automated weather timeline
    if (this.mode === 'auto') {
      this.autoTimer += dt;
      const curSlot = this.autoSchedule[this.autoIndex];
      if (this.autoTimer >= curSlot.duration) {
        this.autoTimer = 0;
        this.autoIndex = (this.autoIndex + 1) % this.autoSchedule.length;
      }
    }

    // Resolve target precipitation intensities
    let targetRain = 0;
    let targetStorm = 0;
    let targetSnow = 0;
    let activeKind: WeatherKind = 'clear';

    if (this.mode === 'clear') {
      activeKind = 'clear';
    } else if (this.mode === 'rain') {
      targetRain = 0.82;
      activeKind = 'rain';
    } else if (this.mode === 'storm') {
      targetRain = 1.0;
      targetStorm = 1.0;
      activeKind = 'storm';
    } else if (this.mode === 'snow') {
      targetSnow = 0.95;
      activeKind = 'snow';
    } else {
      // Auto mode: harbor cycle + alpine mountain snow microclimate
      const autoSlot = this.autoSchedule[this.autoIndex].kind;
      const baseRain = autoSlot === 'storm' ? 1.0 : autoSlot === 'rain' ? 0.78 : 0.0;
      const baseStorm = autoSlot === 'storm' ? 1.0 : 0.0;

      if (mountainSnowFactor > 0.08) {
        // Near Obsidian Mountain / Solstice Spire, clear air turns to light snow & rain turns to heavy blizzard snow
        targetSnow = Math.min(1, mountainSnowFactor * (0.62 + baseRain * 0.45));
        targetRain = baseRain * (1 - mountainSnowFactor);
        targetStorm = baseStorm * (1 - mountainSnowFactor * 0.75);
      } else {
        targetRain = baseRain;
        targetStorm = baseStorm;
      }

      if (targetSnow >= 0.35 && targetSnow >= targetRain) activeKind = 'snow';
      else if (targetStorm >= 0.45) activeKind = 'storm';
      else if (targetRain >= 0.2) activeKind = 'rain';
      else activeKind = 'clear';
    }

    const blend = 1 - Math.exp(-1.4 * dt);
    this.rainIntensity += (targetRain - this.rainIntensity) * blend;
    this.snowIntensity += (targetSnow - this.snowIntensity) * blend;
    this.stormIntensity += (targetStorm - this.stormIntensity) * blend;

    // Distant atmospheric storm lightning
    let thunderTriggered = false;
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.2);
    }
    if (this.stormIntensity > 0.55 && !redAlertActive) {
      this.nextLightningTtl -= dt;
      if (this.nextLightningTtl <= 0) {
        this.nextLightningTtl = 10 + Math.random() * 11;
        this.lightningFlash = 0.75 + Math.random() * 0.25;
        thunderTriggered = true;
      }
    }

    // Update Rain Streaks
    const showRain = this.rainIntensity > 0.02;
    this.rainLines.visible = showRain;
    if (showRain) {
      const windX = -2.2 - this.stormIntensity * 3.4;
      const windZ = -1.4 - this.stormIntensity * 2.2;
      const streakScale = 0.036 + this.stormIntensity * 0.018;
      const activeDrops = Math.floor(this.rainCount * Math.min(1, 0.28 + this.rainIntensity * 0.72));
      this.rainGeo.setDrawRange(0, activeDrops * 2);
      this.rainMat.opacity = Math.min(0.62, this.rainIntensity * (0.44 + this.stormIntensity * 0.16));

      for (let i = 0; i < activeDrops; i++) {
        const i6 = i * 6;
        const spd = this.rainSpeeds[i] * (1 + this.stormIntensity * 0.32);
        let x = this.rainPositions[i6] + windX * dt;
        let y = this.rainPositions[i6 + 1] - spd * dt;
        let z = this.rainPositions[i6 + 2] + windZ * dt;

        // Keep rain volume wrapped around player & never render inside the sheltered Floor 5 Loft
        if (
          y < py - 3.5 ||
          Math.abs(x - px) > this.volumeHalfXZ + 1.5 ||
          Math.abs(z - pz) > this.volumeHalfXZ + 1.5
        ) {
          this.respawnRainDrop(i, px, py, pz, false);
          x = this.rainPositions[i6];
          y = this.rainPositions[i6 + 1];
          z = this.rainPositions[i6 + 2];
        }

        if (isInsideLoftInterior(x, y, z)) {
          // Collapse hidden indoor drop segment cleanly to zero length
          this.rainPositions[i6] = x;
          this.rainPositions[i6 + 1] = y;
          this.rainPositions[i6 + 2] = z;
          this.rainPositions[i6 + 3] = x;
          this.rainPositions[i6 + 4] = y;
          this.rainPositions[i6 + 5] = z;
        } else {
          this.rainPositions[i6] = x;
          this.rainPositions[i6 + 1] = y;
          this.rainPositions[i6 + 2] = z;
          this.rainPositions[i6 + 3] = x + windX * streakScale;
          this.rainPositions[i6 + 4] = y - spd * streakScale;
          this.rainPositions[i6 + 5] = z + windZ * streakScale;
        }
      }
      (this.rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update Ground Splash Ripples
    const showSplashes = this.rainIntensity > 0.16 && !isIndoors;
    this.splashMesh.visible = showSplashes;
    if (showSplashes) {
      this.splashMat.opacity = Math.min(0.45, this.rainIntensity * 0.42);
      for (let i = 0; i < this.splashCount; i++) {
        const s = this.splashStates[i];
        s.age += dt;
        if (s.age >= s.life) {
          s.age = 0;
          s.life = 0.28 + Math.random() * 0.26;
          const ang = Math.random() * Math.PI * 2;
          const rad = 1.4 + Math.random() * 11.5;
          s.x = px + Math.cos(ang) * rad;
          s.z = pz + Math.sin(ang) * rad;
          s.y = groundY + 0.04;
        }
        const p = s.age / s.life;
        const scale = isInsideLoftInterior(s.x, s.y + 0.3, s.z) ? 0.0001 : 0.35 + p * 2.1;
        this.tmpObj.position.set(s.x, s.y, s.z);
        this.tmpObj.scale.set(scale, 1, scale);
        this.tmpObj.updateMatrix();
        this.splashMesh.setMatrixAt(i, this.tmpObj.matrix);
      }
      this.splashMesh.instanceMatrix.needsUpdate = true;
    }

    // Update Drifting Snowflakes
    const showSnow = this.snowIntensity > 0.02;
    this.snowPoints.visible = showSnow;
    if (showSnow) {
      const activeFlakes = Math.floor(this.snowCount * Math.min(1, 0.22 + this.snowIntensity * 0.78));
      this.snowGeo.setDrawRange(0, activeFlakes);
      this.snowMat.opacity = Math.min(0.90, this.snowIntensity * 0.88);
      for (let i = 0; i < activeFlakes; i++) {
        const i3 = i * 3;
        const phase = this.snowSeeds[i * 2];
        const fallSpd = this.snowSeeds[i * 2 + 1];
        let x = this.snowPositions[i3] + (Math.sin(elapsed * 1.15 + phase) * 1.15 - 0.55) * dt;
        let y = this.snowPositions[i3 + 1] - fallSpd * dt;
        let z = this.snowPositions[i3 + 2] + Math.cos(elapsed * 0.95 + phase * 1.3) * 0.95 * dt;

        if (
          y < py - 2.5 ||
          Math.abs(x - px) > this.volumeHalfXZ + 1.5 ||
          Math.abs(z - pz) > this.volumeHalfXZ + 1.5
        ) {
          this.respawnSnowFlake(i, px, py, pz, false);
          x = this.snowPositions[i3];
          y = this.snowPositions[i3 + 1];
          z = this.snowPositions[i3 + 2];
        }
        if (isInsideLoftInterior(x, y, z)) {
          y = py + this.volumeHeight + 2;
        }
        this.snowPositions[i3] = x;
        this.snowPositions[i3 + 1] = y;
        this.snowPositions[i3 + 2] = z;
      }
      (this.snowGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    const label =
      activeKind === 'snow'
        ? mountainSnowFactor > 0.25 && this.mode === 'auto'
          ? 'Mountain Snow'
          : 'Snow'
        : activeKind === 'storm'
          ? 'Storm'
          : activeKind === 'rain'
            ? 'Rain'
            : 'Clear';
    const icon =
      activeKind === 'snow' ? '❄' : activeKind === 'storm' ? '⛈' : activeKind === 'rain' ? '🌧' : '☀';

    return {
      mode: this.mode,
      activeKind,
      label,
      icon,
      rainIntensity: this.rainIntensity,
      snowIntensity: this.snowIntensity,
      stormIntensity: this.stormIntensity,
      lightningFlash: this.lightningFlash,
      mountainSnowFactor,
      isIndoors,
      thunderTriggered,
    };
  }
}
