import {saveKey} from '../ui/TitleMenu.ts';
import * as THREE from 'three';
import type { BuildCatalogItem, IslandMeta, PlacedBuildRecord, WorldCollision } from '../types.ts';
import { WORLD_LOCATIONS } from '../types.ts';
import type { WorldMaterials } from '../world/materials.ts';

export const BUILD_CATALOG: BuildCatalogItem[] = [
  { id: 'harbor_dock', label: 'Harbor Pier Dock', category: 'structure', footprintRadius: 2.2, allowWater: true, costSparks: 0 },
  { id: 'sakura_pergola', label: 'Sakura Pergola', category: 'structure', footprintRadius: 2.4, allowWater: true, costSparks: 0 },
  { id: 'gazebo', label: 'Coastal Gazebo', category: 'structure', footprintRadius: 2.5, allowWater: true, costSparks: 0 },
  { id: 'torii_arch', label: 'Torii Garden Arch', category: 'structure', footprintRadius: 2.0, allowWater: true, costSparks: 0 },
  { id: 'sakura_tree', label: 'Sakura Tree', category: 'prop', footprintRadius: 1.5, allowWater: false, costSparks: 0 },
  { id: 'toro_lantern', label: 'Stone Toro Lantern', category: 'prop', footprintRadius: 0.7, allowWater: true, costSparks: 0 },
  { id: 'cafe_table', label: 'Bistro Cafe Table', category: 'prop', footprintRadius: 0.9, allowWater: true, costSparks: 0 },
  { id: 'park_bench', label: 'Teak Harbor Bench', category: 'prop', footprintRadius: 1.0, allowWater: true, costSparks: 0 },
];

const STORAGE_KEY = 'kimuki_threejs_sandbox_builds_v1';

export class SailingAndBuilderController {
  // ---- Sailing State ----
  public isSailing = false;
  public boatPos = new THREE.Vector3(24, -0.32, 24);
  public boatYawDeg = 135;
  public boatSpeed = 0;
  public autopilotTarget: IslandMeta | null = null;
  public readonly boatGroup: THREE.Group;
  private readonly sailPivot: THREE.Group;
  private readonly sailGeo: THREE.PlaneGeometry;
  private readonly sailBaseZ: Float32Array;
  private readonly wakePlumeMesh: THREE.Mesh;
  private readonly wakePlumeMat: THREE.ShaderMaterial;
  private readonly bowFoamMat: THREE.MeshBasicMaterial;
  private readonly bowFoamMesh: THREE.Mesh;
  private readonly seaBuoys: THREE.Mesh[] = [];
  private readonly sprayPool: Array<{
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    ttl: number;
    maxTtl: number;
    baseScale: number;
  }> = [];
  private readonly wakeRingPool: Array<{
    mesh: THREE.Mesh;
    ttl: number;
    maxTtl: number;
  }> = [];
  private sprayCursor = 0;
  private spraySpawnTtl = 0;
  private ringCursor = 0;
  private ringSpawnTtl = 0;
  private shoreNoticeTtl = 0;
  private hullRoll = 0;
  private hullPitch = 0;

  // ---- Sandbox Builder State ----
  public buildMode = false;
  public selectedItemId = 'harbor_dock';
  public gridSnap = true;
  public floorOffset = 0;
  public previewYawDeg = 0;
  public ghostPos = new THREE.Vector3(8, 0.08, 12);
  public readonly placed: Array<{ record: PlacedBuildRecord; group: THREE.Group }> = [];
  private ghostGroup: THREE.Group;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mats: WorldMaterials,
    private readonly onNotice: (msg: string) => void
  ) {
    // 1. Handcrafted Coastal Cutter + Wind-Billowed Sail + Animated GLSL V-Wake Plume
    this.boatGroup = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.54, 4.6), mats.teakDeck);
    hull.position.y = 0.25;
    hull.castShadow = true;
    const railGeo = new THREE.BoxGeometry(0.11, 0.14, 4.45);
    const railL = new THREE.Mesh(railGeo, mats.woodDark);
    railL.position.set(-0.85, 0.56, -0.04);
    const railR = new THREE.Mesh(railGeo, mats.woodDark);
    railR.position.set(0.85, 0.56, -0.04);

    const prow = new THREE.Mesh(new THREE.ConeGeometry(0.92, 1.45, 5), mats.teakDeck);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.y = Math.PI / 4;
    prow.position.set(0, 0.36, 2.86);

    const bowLantern = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.13, 0),
      mats.std({ color: '#ffeaad', emissive: '#ffaa38', emissiveIntensity: 2.2 })
    );
    bowLantern.position.set(0, 0.88, 3.05);
    const bowPost = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.38, 6), mats.brass);
    bowPost.position.set(0, 0.64, 3.05);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 4.5, 8), mats.woodDark);
    mast.position.set(0, 2.48, 0.15);

    this.sailPivot = new THREE.Group();
    this.sailPivot.position.set(0, 1.48, 0.12);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 2.35, 8), mats.woodDark);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 0.02, -1.12);

    // Curved billowing sail mesh
    this.sailGeo = new THREE.PlaneGeometry(2.15, 3.25, 8, 8);
    const sPos = this.sailGeo.attributes.position as THREE.BufferAttribute;
    this.sailBaseZ = new Float32Array(sPos.count);
    for (let i = 0; i < sPos.count; i++) {
      const nx = sPos.getX(i) / 1.075;
      const ny = sPos.getY(i) / 1.625;
      const billow = (1 - ny * ny * 0.72) * (1 - nx * nx * 0.6) * 0.42;
      sPos.setZ(i, billow);
      this.sailBaseZ[i] = billow;
    }
    this.sailGeo.computeVertexNormals();
    const sailMesh = new THREE.Mesh(
      this.sailGeo,
      mats.std({ color: '#fdf5e6', side: THREE.DoubleSide, roughness: 0.68 })
    );
    sailMesh.position.set(0.06, 1.56, -0.52);
    sailMesh.rotation.y = Math.PI * 0.14;
    sailMesh.castShadow = true;
    this.sailPivot.add(boom, sailMesh);

    const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.48), mats.woodDark);
    rudder.position.set(0, 0.18, -2.35);

    // Custom GLSL animated Kelvin V-wake & turquoise-white foam plume behind the stern
    this.wakePlumeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0.0 },
        uSpeed: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpeed;
        varying vec2 vUv;
        void main() {
          float speedNorm = clamp(uSpeed, 0.0, 1.0);
          if (speedNorm < 0.02) discard;

          float x = (vUv.x - 0.5) * 2.0;
          float zBack = 1.0 - vUv.y;
          float armCenter = 0.14 + zBack * 0.62;
          float dLeft = abs(abs(x) - armCenter);
          float armLine = exp(-pow(dLeft / (0.095 + zBack * 0.085), 2.0));

          float centerWash = exp(-pow(abs(x) / (0.14 + zBack * 0.22), 2.0)) * 0.72;
          float ripples = 0.55 + 0.45 * sin(zBack * 34.0 - uTime * 11.5 - abs(x) * 8.0);
          float streakNoise = 0.6 + 0.4 * sin((vUv.x * 28.0) + sin(zBack * 12.0 - uTime * 5.0));

          float fadeEnd = (1.0 - smoothstep(0.58, 1.0, zBack)) * smoothstep(0.0, 0.08, zBack);
          float foamMask = (armLine * ripples + centerWash * streakNoise) * fadeEnd * speedNorm;
          float alpha = clamp(foamMask * 0.78, 0.0, 0.85);
          if (alpha < 0.01) discard;

          vec3 aqua = vec3(0.46, 0.94, 0.98);
          vec3 whiteFoam = vec3(0.95, 0.99, 1.0);
          vec3 col = mix(aqua, whiteFoam, clamp(foamMask * 1.1, 0.0, 1.0));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.wakePlumeMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 11.5), this.wakePlumeMat);
    this.wakePlumeMesh.rotation.x = -Math.PI / 2;
    this.wakePlumeMesh.position.set(0, 0.29, -6.9);
    this.wakePlumeMesh.visible = false;

    // Translucent prow water-parting collar foam V
    this.bowFoamMat = new THREE.MeshBasicMaterial({
      color: '#d8fbff',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bowFoamMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.56, 0.82, 18, 1, -Math.PI * 0.36, Math.PI * 0.72),
      this.bowFoamMat
    );
    this.bowFoamMesh.rotation.x = -Math.PI / 2;
    this.bowFoamMesh.rotation.z = -Math.PI * 0.5;
    this.bowFoamMesh.position.set(0, 0.24, 2.05);
    this.bowFoamMesh.visible = false;

    this.boatGroup.add(
      hull,
      railL,
      railR,
      prow,
      bowPost,
      bowLantern,
      mast,
      this.sailPivot,
      rudder,
      this.wakePlumeMesh,
      this.bowFoamMesh
    );
    this.boatGroup.position.copy(this.boatPos);
    this.scene.add(this.boatGroup);

    // Fixed-size sea spray droplets & expanding stern surface rings
    const dropGeo = new THREE.OctahedronGeometry(0.085, 0);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(
        dropGeo,
        new THREE.MeshBasicMaterial({ color: '#effcff', transparent: true, opacity: 0.0, depthWrite: false })
      );
      m.visible = false;
      this.scene.add(m);
      this.sprayPool.push({ mesh: m, vel: new THREE.Vector3(), ttl: 0, maxTtl: 0.45, baseScale: 1 });
    }
    const ringGeo = new THREE.RingGeometry(0.45, 0.62, 22);
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#bcf8ff',
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      this.scene.add(m);
      this.wakeRingPool.push({ mesh: m, ttl: 0, maxTtl: 1.05 });
    }

    // 2. 6 Glowing Harbor Sea Buoys marking open-bay channels
    for (const [bx, bz] of [
      [34, 2],
      [48, -14],
      [10, -32],
      [-22, -28],
      [-45, -14],
      [-14, 34],
    ]) {
      const buoy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.42, 1.4, 10),
        mats.std({ color: '#ff6642', emissive: '#ff9642', emissiveIntensity: 0.9 })
      );
      buoy.position.set(bx, -0.05, bz);
      this.scene.add(buoy);
      this.seaBuoys.push(buoy);
    }

    // 3. Sandbox Builder Ghost Preview + Persisted Structures
    this.ghostGroup = this.createBuildMesh(this.selectedItemId, true);
    this.ghostGroup.visible = false;
    this.scene.add(this.ghostGroup);
    this.restorePersisted();
  }

  private createBuildMesh(itemId: string, isGhost: boolean): THREE.Group {
    const g = new THREE.Group();
    const matMain = isGhost
      ? new THREE.MeshBasicMaterial({ color: '#5effea', wireframe: true, transparent: true, opacity: 0.72 })
      : this.mats.teakDeck;
    const matAccent = isGhost
      ? new THREE.MeshBasicMaterial({ color: '#ffcb6b', wireframe: true, transparent: true, opacity: 0.72 })
      : this.mats.vermilion;

    if (itemId === 'harbor_dock') {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.28, 3.8), matMain);
      deck.position.y = 0.2;
      g.add(deck);
      for (const px of [-1.6, 1.6]) {
        for (const pz of [-1.6, 1.6]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.4, 8), matAccent);
          post.position.set(px, 0.45, pz);
          g.add(post);
        }
      }
    } else if (itemId === 'sakura_pergola' || itemId === 'gazebo') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.18, 3.8), matMain);
      base.position.y = 0.09;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.8, 1.2, 4), matAccent);
      roof.position.y = 3.1;
      roof.rotation.y = Math.PI / 4;
      g.add(base, roof);
      for (const px of [-1.5, 1.5]) {
        for (const pz of [-1.5, 1.5]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.7, 8), matMain);
          col.position.set(px, 1.4, pz);
          g.add(col);
        }
      }
    } else if (itemId === 'torii_arch') {
      const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 3.4, 10), matAccent);
      p1.position.set(-1.6, 1.7, 0);
      const p2 = p1.clone();
      p2.position.set(1.6, 1.7, 0);
      const top = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.26, 0.42), matAccent);
      top.position.set(0, 3.4, 0);
      g.add(p1, p2, top);
    } else if (itemId === 'sakura_tree') {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 2.6, 8), matMain);
      trunk.position.y = 1.3;
      const canopy = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 1), isGhost ? matAccent : this.mats.makeSakuraMaterial('#f8bfd4'));
      canopy.position.y = 3.1;
      canopy.scale.set(1.2, 0.72, 1.2);
      g.add(trunk, canopy);
    } else if (itemId === 'toro_lantern') {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.1, 8), matMain);
      post.position.y = 0.55;
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), matAccent);
      lamp.position.y = 1.22;
      g.add(post, lamp);
    } else {
      // cafe_table or park_bench
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.14, 0.7), matMain);
      seat.position.y = 0.55;
      const legs = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 0.45), matAccent);
      legs.position.y = 0.25;
      g.add(seat, legs);
    }

    if (!isGhost) {
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
    }
    return g;
  }

  public setSelectedItem(itemId: string): void {
    this.selectedItemId = itemId;
    this.scene.remove(this.ghostGroup);
    this.ghostGroup = this.createBuildMesh(itemId, true);
    this.ghostGroup.visible = this.buildMode;
    this.scene.add(this.ghostGroup);
  }

  public toggleBuildMode(force?: boolean): boolean {
    this.buildMode = force ?? !this.buildMode;
    this.ghostGroup.visible = this.buildMode;
    return this.buildMode;
  }

  public rotatePreview(deltaDeg = 45): number {
    this.previewYawDeg = (this.previewYawDeg + deltaDeg) % 360;
    return this.previewYawDeg;
  }

  public adjustFloor(delta: number): number {
    this.floorOffset = Math.max(-1, Math.min(8, this.floorOffset + delta));
    return this.floorOffset;
  }

  public updateGhostAim(playerPos: THREE.Vector3, camYawDeg: number, world: WorldCollision): void {
    if (!this.buildMode) return;
    const yr = THREE.MathUtils.degToRad(camYawDeg);
    let ax = playerPos.x - Math.sin(yr) * 3.4;
    let az = playerPos.z - Math.cos(yr) * 3.4;
    if (this.gridSnap) {
      ax = Math.round(ax * 2) / 2;
      az = Math.round(az * 2) / 2;
    }
    const baseG = world.getGroundHeight(ax, az, playerPos.y + 1.5);
    const ay = (baseG <= -0.3 && !world.isOpenWater(ax, az) ? 0 : Math.max(-0.2, baseG)) + this.floorOffset * 0.5;
    this.ghostPos.set(ax, ay, az);
    this.ghostGroup.position.copy(this.ghostPos);
    this.ghostGroup.rotation.y = THREE.MathUtils.degToRad(this.previewYawDeg);
  }

  public placeAtGhost(): PlacedBuildRecord {
    const rec: PlacedBuildRecord = {
      uid: `b_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      itemId: this.selectedItemId,
      x: Number(this.ghostPos.x.toFixed(2)),
      y: Number(this.ghostPos.y.toFixed(2)),
      z: Number(this.ghostPos.z.toFixed(2)),
      yawDeg: this.previewYawDeg,
    };
    const group = this.createBuildMesh(rec.itemId, false);
    group.position.set(rec.x, rec.y, rec.z);
    group.rotation.y = THREE.MathUtils.degToRad(rec.yawDeg);
    this.scene.add(group);
    this.placed.push({ record: rec, group });
    this.persist();
    const label = BUILD_CATALOG.find((c) => c.id === rec.itemId)?.label ?? rec.itemId;
    this.onNotice(`Built ${label} at (${rec.x}, ${rec.z})`);
    return rec;
  }

  public undoLastBuild(): boolean {
    const last = this.placed.pop();
    if (!last) return false;
    this.scene.remove(last.group);
    this.persist();
    this.onNotice('Removed last placed structure');
    return true;
  }

  private persist(): void {
    try {
      const data = this.placed.map((p) => p.record);
      localStorage.setItem(saveKey(STORAGE_KEY), JSON.stringify(data));
    } catch {
      // ignore storage limits
    }
  }

  private restorePersisted(): void {
    try {
      const raw = localStorage.getItem(saveKey(STORAGE_KEY));
      if (!raw) return;
      const list = JSON.parse(raw) as PlacedBuildRecord[];
      for (const rec of list.slice(0, 24)) {
        const group = this.createBuildMesh(rec.itemId, false);
        group.position.set(rec.x, rec.y, rec.z);
        group.rotation.y = THREE.MathUtils.degToRad(rec.yawDeg);
        this.scene.add(group);
        this.placed.push({ record: rec, group });
      }
    } catch {
      // ignore corrupt storage
    }
  }

  private isHullInOpenWater(x: number, z: number, world: WorldCollision): boolean {
    if (!world.isOpenWater(x, z)) return false;
    // Check wide hull + bowsprit envelope (3.5m) so prow never clips piers or land curbs
    const r = 3.5;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      if (!world.isOpenWater(x + Math.cos(a) * r, z + Math.sin(a) * r)) {
        return false;
      }
    }
    return true;
  }

  private findNearestOpenWater(x: number, z: number, world: WorldCollision): THREE.Vector3 {
    if (this.isHullInOpenWater(x, z, world)) return new THREE.Vector3(x, -0.32, z);
    for (const radius of [3.5, 6.5, 10.5, 15.5, 22.0, 30.0]) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const cx = x + Math.cos(a) * radius;
        const cz = z + Math.sin(a) * radius;
        if (this.isHullInOpenWater(cx, cz, world)) {
          return new THREE.Vector3(cx, -0.32, cz);
        }
      }
    }
    return new THREE.Vector3(28, -0.32, 28);
  }

  public toggleSailing(playerPos: THREE.Vector3, world?: WorldCollision): boolean {
    this.isSailing = !this.isSailing;
    if (this.isSailing) {
      // Launch from nearest open-bay water so the hull never spawns clipping onto land/piers
      if (world) {
        if (this.boatPos.distanceTo(playerPos) > 18 || !this.isHullInOpenWater(this.boatPos.x, this.boatPos.z, world)) {
          const safeSpot = this.findNearestOpenWater(
            Math.max(25, playerPos.x + 4),
            Math.max(24, playerPos.z + 6),
            world
          );
          this.boatPos.copy(safeSpot);
          this.boatYawDeg = 140;
          this.boatGroup.position.copy(this.boatPos);
        }
      } else if (this.boatPos.distanceTo(playerPos) > 18) {
        this.boatPos.set(28, -0.32, 28);
        this.boatYawDeg = 140;
      }
      this.boatSpeed = 0;
      this.autopilotTarget = null;
      this.onNotice('Sailing Harbor Bay! WASD / Left Stick to helm');
    } else {
      this.autopilotTarget = null;
      this.boatSpeed = 0;
    }
    return this.isSailing;
  }

  public sailToIsland(islandIdOrName: string): IslandMeta | null {
    const q = islandIdOrName.toLowerCase();
    const found =
      WORLD_LOCATIONS.find((l) => l.id === q || l.name.toLowerCase().includes(q)) ?? null;
    if (!found) return null;
    this.isSailing = true;
    this.autopilotTarget = found;
    this.onNotice(`AI Autopilot sailing to ${found.name}...`);
    return found;
  }

  public update(
    dt: number,
    elapsed: number,
    throttle: number,
    steer: number,
    sprint: boolean,
    playerPos: THREE.Vector3,
    world?: WorldCollision,
    setPlayerYawDeg?: (deg: number) => void
  ): void {
    if (this.shoreNoticeTtl > 0) this.shoreNoticeTtl = Math.max(0, this.shoreNoticeTtl - dt);
    // Animate harbor buoys gently on swell + active wake droplet/ring pools
    this.seaBuoys.forEach((b, idx) => {
      b.position.y = -0.05 + Math.sin(elapsed * 2.1 + idx) * 0.08;
      b.rotation.z = Math.sin(elapsed * 1.6 + idx) * 0.09;
    });
    this.updateWaterParticles(dt);

    if (!this.isSailing) {
      this.boatGroup.position.y = -0.32 + Math.sin(elapsed * 1.6) * 0.05;
      this.hullRoll += (Math.sin(elapsed * 1.2) * 0.025 - this.hullRoll) * Math.min(1, 5 * dt);
      this.hullPitch += (Math.sin(elapsed * 1.5) * 0.015 - this.hullPitch) * Math.min(1, 5 * dt);
      this.boatGroup.rotation.set(this.hullPitch, this.boatGroup.rotation.y, this.hullRoll);
      this.wakePlumeMesh.visible = false;
      this.bowFoamMesh.visible = false;
      return;
    }

    // Manual override cancels AI island autopilot cleanly
    if (Math.abs(throttle) > 0.15 || Math.abs(steer) > 0.15) {
      this.autopilotTarget = null;
    }

    let effThrottle = throttle;
    let effSteer = steer;
    if (this.autopilotTarget) {
      const [dx, dz] = [
        this.autopilotTarget.dockPoint[0] - this.boatPos.x,
        this.autopilotTarget.dockPoint[2] - this.boatPos.z,
      ];
      const dist = Math.hypot(dx, dz);
      if (dist < 6.0) {
        const arrived = this.autopilotTarget;
        this.autopilotTarget = null;
        this.isSailing = false;
        this.boatSpeed = 0;
        playerPos.set(arrived.spawn[0], arrived.spawn[1], arrived.spawn[2]);
        this.onNotice(`Docked cleanly at ${arrived.name}!`);
        return;
      }
      const desiredDeg = (THREE.MathUtils.radToDeg(Math.atan2(dx, dz)) + 360) % 360;
      const diff = ((desiredDeg - this.boatYawDeg + 540) % 360) - 180;
      effSteer = Math.max(-1, Math.min(1, diff / 35));
      effThrottle = 0.92;

      // Avoid crossing land strips on AI autopilot
      if (world && dist > 10.0) {
        const curRad = THREE.MathUtils.degToRad(this.boatYawDeg);
        const lookX = this.boatPos.x + Math.sin(curRad) * 6.5;
        const lookZ = this.boatPos.z + Math.cos(curRad) * 6.5;
        if (!this.isHullInOpenWater(lookX, lookZ, world)) {
          const leftOk = this.isHullInOpenWater(
            this.boatPos.x + Math.sin(curRad + 0.75) * 6.5,
            this.boatPos.z + Math.cos(curRad + 0.75) * 6.5,
            world
          );
          const rightOk = this.isHullInOpenWater(
            this.boatPos.x + Math.sin(curRad - 0.75) * 6.5,
            this.boatPos.z + Math.cos(curRad - 0.75) * 6.5,
            world
          );
          effSteer = leftOk && !rightOk ? -1 : rightOk && !leftOk ? 1 : effSteer >= 0 ? 1 : -1;
        }
      }
    }

    const maxSpd = sprint || this.autopilotTarget ? 14.5 : 9.8;
    this.boatSpeed += (effThrottle * maxSpd - this.boatSpeed) * Math.min(1, 2.4 * dt);
    this.boatYawDeg = (this.boatYawDeg - effSteer * 68 * dt + 360) % 360;

    const yr = THREE.MathUtils.degToRad(this.boatYawDeg);
    const sinY = Math.sin(yr);
    const cosY = Math.cos(yr);
    const candX = THREE.MathUtils.clamp(this.boatPos.x + sinY * this.boatSpeed * dt, -130, 130);
    const candZ = THREE.MathUtils.clamp(this.boatPos.z + cosY * this.boatSpeed * dt, -130, 130);

    // Strictly enforce open-water boundaries with smooth coastal sliding
    let hitShore = false;
    if (!world || this.isHullInOpenWater(candX, candZ, world)) {
      this.boatPos.x = candX;
      this.boatPos.z = candZ;
    } else if (this.isHullInOpenWater(candX, this.boatPos.z, world)) {
      this.boatPos.x = candX;
      this.boatSpeed *= 0.78;
      hitShore = true;
    } else if (this.isHullInOpenWater(this.boatPos.x, candZ, world)) {
      this.boatPos.z = candZ;
      this.boatSpeed *= 0.78;
      hitShore = true;
    } else {
      this.boatSpeed = Math.min(0, this.boatSpeed) * 0.25;
      hitShore = true;
    }
    if (hitShore && this.shoreNoticeTtl <= 0 && Math.abs(effThrottle) > 0.15) {
      this.shoreNoticeTtl = 2.6;
      this.onNotice('Shallow shoreline — steer toward open water or press [M] to dock!');
    }
    const speedRatio = Math.min(1, Math.abs(this.boatSpeed) / 13.5);
    this.boatPos.y = -0.32 + Math.sin(elapsed * 2.5) * 0.065;

    const targetRoll = -effSteer * (0.09 + speedRatio * 0.08) + Math.sin(elapsed * 2.1) * 0.025;
    const targetPitch = -speedRatio * 0.055 + Math.cos(elapsed * 2.6) * 0.02;
    this.hullRoll += (targetRoll - this.hullRoll) * Math.min(1, 7.5 * dt);
    this.hullPitch += (targetPitch - this.hullPitch) * Math.min(1, 6.5 * dt);

    this.boatGroup.position.copy(this.boatPos);
    this.boatGroup.rotation.set(this.hullPitch, yr, this.hullRoll);

    // Wind-reactive billowing sail trim
    this.sailPivot.rotation.y = THREE.MathUtils.clamp(effSteer * 0.22, -0.32, 0.32) + Math.sin(elapsed * 3.2) * 0.035;
    const sPos = this.sailGeo.attributes.position as THREE.BufferAttribute;
    const billowScale = 0.72 + speedRatio * 0.55;
    for (let i = 0; i < sPos.count; i++) {
      const flutter = Math.sin(elapsed * 6.5 + sPos.getY(i) * 2.4) * (0.014 + speedRatio * 0.022);
      sPos.setZ(i, this.sailBaseZ[i] * billowScale + flutter);
    }
    sPos.needsUpdate = true;

    // Animated V-wake shader + prow foam collar + sea spray particles
    const wakeVis = speedRatio > 0.08;
    this.wakePlumeMesh.visible = wakeVis;
    this.bowFoamMesh.visible = wakeVis;
    if (wakeVis) {
      this.wakePlumeMat.uniforms.uTime.value = elapsed;
      this.wakePlumeMat.uniforms.uSpeed.value = speedRatio;
      this.bowFoamMat.opacity = speedRatio * 0.38;
      const bowS = 0.72 + speedRatio * 0.32 + Math.sin(elapsed * 9.0) * 0.04;
      this.bowFoamMesh.scale.setScalar(bowS);

      this.spraySpawnTtl -= dt;
      if (this.spraySpawnTtl <= 0) {
        this.spraySpawnTtl = Math.max(0.038, 0.11 - speedRatio * 0.06);
        const rightX = cosY;
        const rightZ = -sinY;
        for (const side of [-1, 1] as const) {
          const p = this.sprayPool[this.sprayCursor];
          this.sprayCursor = (this.sprayCursor + 1) % this.sprayPool.length;
          p.mesh.position.set(
            this.boatPos.x + sinY * 2.4 + rightX * side * 0.62,
            0.06,
            this.boatPos.z + cosY * 2.4 + rightZ * side * 0.62
          );
          p.vel.set(
            rightX * side * (1.8 + Math.random() * 1.6) - sinY * speedRatio * 2.2,
            1.6 + speedRatio * 1.4 + Math.random() * 0.9,
            rightZ * side * (1.8 + Math.random() * 1.6) - cosY * speedRatio * 2.2
          );
          p.maxTtl = 0.42 + Math.random() * 0.18;
          p.ttl = p.maxTtl;
          p.baseScale = 0.75 + speedRatio * 0.65;
          p.mesh.visible = true;
          p.mesh.scale.setScalar(p.baseScale);
          (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.78;
        }
      }

      this.ringSpawnTtl -= dt;
      if (this.ringSpawnTtl <= 0) {
        this.ringSpawnTtl = Math.max(0.16, 0.34 - speedRatio * 0.14);
        const rw = this.wakeRingPool[this.ringCursor];
        this.ringCursor = (this.ringCursor + 1) % this.wakeRingPool.length;
        rw.mesh.position.set(this.boatPos.x - sinY * 2.35, -0.02, this.boatPos.z - cosY * 2.35);
        rw.mesh.scale.setScalar(0.8);
        rw.maxTtl = 1.05;
        rw.ttl = rw.maxTtl;
        rw.mesh.visible = true;
        (rw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 * speedRatio;
      }
    }

    // Helm Kimuki planted directly on the stern teak deck facing the bow
    playerPos.set(this.boatPos.x - sinY * 1.15, this.boatPos.y + 0.53, this.boatPos.z - cosY * 1.15);
    setPlayerYawDeg?.(this.boatYawDeg);
  }

  private updateWaterParticles(dt: number): void {
    for (const p of this.sprayPool) {
      if (p.ttl <= 0) continue;
      p.ttl -= dt;
      if (p.ttl <= 0) {
        p.mesh.visible = false;
        continue;
      }
      const prog = 1 - p.ttl / p.maxTtl;
      p.vel.y -= 7.8 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(Math.max(0.12, p.baseScale * (1 - prog * 0.75)));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.78 * (1 - prog);
    }
    for (const rw of this.wakeRingPool) {
      if (rw.ttl <= 0) continue;
      rw.ttl -= dt;
      if (rw.ttl <= 0) {
        rw.mesh.visible = false;
        continue;
      }
      const prog = 1 - rw.ttl / rw.maxTtl;
      rw.mesh.scale.setScalar(0.85 + prog * 4.4);
      (rw.mesh.material as THREE.MeshBasicMaterial).opacity = 0.38 * (1 - prog);
    }
  }
}
