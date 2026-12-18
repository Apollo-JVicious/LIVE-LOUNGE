import * as THREE from 'three';
import {
  BoxCollider,
  ClickableObject,
  NpcState,
  ShardState,
  WallHit,
  WaystoneState,
  WorldCollision,
} from '../types.ts';
import { WorldMaterials } from './materials.ts';
import { createOceanMaterial } from './shaders.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRoundedBoxGeometry(w: number, h: number, d: number, r: number): THREE.ExtrudeGeometry {
  const hw = Math.max(0.01, w * 0.5 - r);
  const hh = Math.max(0.01, h * 0.5 - r);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh - r);
  shape.lineTo(hw, -hh - r);
  shape.quadraticCurveTo(hw + r, -hh - r, hw + r, -hh);
  shape.lineTo(hw + r, hh);
  shape.quadraticCurveTo(hw + r, hh + r, hw, hh + r);
  shape.lineTo(-hw, hh + r);
  shape.quadraticCurveTo(-hw - r, hh + r, -hw - r, hh);
  shape.lineTo(-hw - r, -hh);
  shape.quadraticCurveTo(-hw - r, -hh - r, -hw, -hh - r);

  const depth = Math.max(0.01, d - r * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r,
    bevelSegments: 3,
    curveSegments: 6,
  });
  geo.center();
  return geo;
}

export class WorldBuilder implements WorldCollision {
  public readonly group = new THREE.Group();
  public readonly oceanMat: THREE.ShaderMaterial;
  public readonly colliders: BoxCollider[] = [];
  public readonly clickables: ClickableObject[] = [];
  public readonly waystones: WaystoneState[] = [];
  public readonly shards: ShardState[] = [];
  public readonly npcs: NpcState[] = [];

  // Animated world objects updated every frame
  public readonly loftWallCutawayMeshes: THREE.Object3D[] = [];
  public turntableRecord: THREE.Object3D | null = null;
  public candleFlame: THREE.PointLight | null = null;
  public deskLampLight: THREE.PointLight | null = null;
  public windmillBlades: THREE.Group | null = null;
  public skyRailCenter = new THREE.Vector3(18, 4.2, -74);
  public skyRailRadius = 11.5;

  private readonly sakuraMats: THREE.MeshStandardMaterial[];
  private readonly foliageMats: THREE.MeshStandardMaterial[];
  private readonly swayingCanopies: Array<{ group: THREE.Group; phase: number; amp: number }> = [];
  private dustMotes: THREE.Points | null = null;
  private dustBasePositions: Float32Array | null = null;
  private dustPhases: Float32Array | null = null;
  private sakuraPetalMesh: THREE.InstancedMesh | null = null;
  private readonly sakuraPetals: Array<{
    baseX: number;
    baseZ: number;
    yOffset: number;
    fallSpeed: number;
    driftSpeed: number;
    swayAmp: number;
    phase: number;
    rotSpeedX: number;
    rotSpeedY: number;
    rotSpeedZ: number;
    scale: number;
  }> = [];
  private readonly petalDummy = new THREE.Object3D();
  private spireCrystal: THREE.Object3D | null = null;
  private spireHalo: THREE.Object3D | null = null;
  private readonly obsidianCaps: THREE.Object3D[] = [];
  private readonly swayingLanterns: Array<{ group: THREE.Group; phase: number }> = [];
  private readonly bobbingBuoys: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  private emberMesh: THREE.InstancedMesh | null = null;
  private readonly embers: Array<{
    baseX: number;
    baseZ: number;
    yOffset: number;
    riseSpeed: number;
    swayAmp: number;
    phase: number;
    scale: number;
  }> = [];
  private readonly floorZones: Array<{
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    y: number;
    priority: number;
    name: string;
  }> = [];

  private readonly islandCircles: Array<{
    cx: number;
    cz: number;
    radius: number;
    y: number;
    name: string;
  }> = [];

  constructor(private readonly mats: WorldMaterials) {
    this.oceanMat = createOceanMaterial();
    this.sakuraMats = [
      mats.makeSakuraMaterial('#f6b7cb'),
      mats.makeSakuraMaterial('#ffd0df'),
      mats.makeSakuraMaterial('#e595b4'),
      mats.makeSakuraMaterial('#f7c3b8'),
    ];
    this.foliageMats = [
      mats.makeFoliageMaterial('#3f8a45'),
      mats.makeFoliageMaterial('#58a34b'),
      mats.makeFoliageMaterial('#2e6c3a'),
    ];

    this.buildOcean();
    this.buildMainDistrictAndAlley();
    this.buildLoftBuildingAndRooftop();
    this.buildSakuraBoulevard();
    this.buildArchipelagoIslands();
    this.buildWaystonesAndShards();
    this.buildTownsfolkNpcs();
  }

  private addFloorZone(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    y: number,
    priority: number,
    name: string
  ): void {
    this.floorZones.push({ minX, maxX, minZ, maxZ, y, priority, name });
  }

  private addColliderBox(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    opts?: { climbable?: boolean; label?: string; castShadow?: boolean; receiveShadow?: boolean; cutaway?: boolean }
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts?.castShadow ?? true;
    mesh.receiveShadow = opts?.receiveShadow ?? true;
    if (opts?.label) mesh.name = opts.label;
    this.group.add(mesh);

    this.colliders.push({
      minX: x - w * 0.5,
      maxX: x + w * 0.5,
      minY: y - h * 0.5,
      maxY: y + h * 0.5,
      minZ: z - d * 0.5,
      maxZ: z + d * 0.5,
      climbable: opts?.climbable ?? true,
      label: opts?.label,
    });

    if (opts?.cutaway) this.loftWallCutawayMeshes.push(mesh);
    return mesh;
  }

  private buildOcean(): void {
    const oceanGeo = new THREE.PlaneGeometry(760, 760, 128, 128);
    oceanGeo.rotateX(-Math.PI / 2);
    const ocean = new THREE.Mesh(oceanGeo, this.oceanMat);
    ocean.position.y = -0.35;
    ocean.receiveShadow = false;
    this.group.add(ocean);
  }

  private buildSculptedTree(
    x: number,
    y: number,
    z: number,
    rng: () => number,
    sakura: boolean,
    scaleFactor = 1.0
  ): THREE.Group {
    const tree = new THREE.Group();
    tree.position.set(x, y, z);

    const s = (0.82 + rng() * 0.44) * scaleFactor;
    const leanX = (rng() - 0.5) * 0.11;
    const leanZ = (rng() - 0.5) * 0.11;
    tree.rotation.set(leanX, rng() * Math.PI * 2, leanZ);
    tree.scale.set(s * (0.94 + rng() * 0.14), s * (0.9 + rng() * 0.2), s * (0.94 + rng() * 0.14));

    const trunkH = 2.6 + rng() * 0.9;
    const pivotY = trunkH - 0.35;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.30, trunkH, 10),
      this.mats.woodDark
    );
    trunk.position.y = trunkH * 0.5;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    // Subtle organic root buttresses anchored into pavement/soil
    for (let r = 0; r < 3; r++) {
      const rAng = (r / 3) * Math.PI * 2 + rng() * 0.6;
      const root = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.55, 7), this.mats.woodDark);
      root.position.set(Math.cos(rAng) * 0.18, 0.18, Math.sin(rAng) * 0.18);
      root.rotation.z = -Math.cos(rAng) * 0.52;
      root.rotation.x = Math.sin(rAng) * 0.52;
      tree.add(root);
    }

    // Sculpted forked branches + multi-lobe smooth organic blossom/leaf clouds inside wind-sway group
    const canopyGroup = new THREE.Group();
    canopyGroup.position.set(0, pivotY, 0);
    tree.add(canopyGroup);

    const branchCount = 4;
    const palette = sakura ? this.sakuraMats : this.foliageMats;
    const primaryMat = palette[Math.floor(rng() * palette.length)];
    const accentMat = palette[Math.floor(rng() * palette.length)];
    const highlightMat = palette[(Math.floor(rng() * palette.length) + 1) % palette.length];

    for (let i = 0; i < branchCount; i++) {
      const ang = (i / branchCount) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const bLen = 1.2 + rng() * 0.55;
      const limb = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.11, bLen, 8), this.mats.woodDark);
      limb.position.set(Math.cos(ang) * 0.48, rng() * 0.28, Math.sin(ang) * 0.48);
      limb.rotation.z = -Math.cos(ang) * 0.68;
      limb.rotation.x = Math.sin(ang) * 0.68;
      limb.castShadow = true;
      canopyGroup.add(limb);

      // Multi-lobe smooth layered foliage clouds per branch
      const subClusters = 4;
      for (let j = 0; j < subClusters; j++) {
        const rad = 0.68 + rng() * 0.52;
        const matChoice = j === 3 ? highlightMat : j % 2 === 0 ? primaryMat : accentMat;
        const lobe = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 2), matChoice);
        lobe.position.set(
          Math.cos(ang) * (0.72 + j * 0.34) + (rng() - 0.5) * 0.52,
          0.36 + (j === 1 ? 0.56 : j === 3 ? 0.72 : 0.08) + (rng() - 0.5) * 0.3,
          Math.sin(ang) * (0.72 + j * 0.34) + (rng() - 0.5) * 0.52
        );
        lobe.scale.set(1.22 + rng() * 0.28, 0.58 + rng() * 0.24, 1.12 + rng() * 0.28);
        lobe.rotation.set(rng() * 0.4, rng() * 3.14, rng() * 0.4);
        lobe.castShadow = true;
        lobe.receiveShadow = true;
        canopyGroup.add(lobe);
      }
    }

    // Lush layered top crown puffs
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.18, 2), primaryMat);
    crown.position.set((rng() - 0.5) * 0.2, 1.15, (rng() - 0.5) * 0.2);
    crown.scale.set(1.32, 0.64, 1.24);
    crown.castShadow = true;
    crown.receiveShadow = true;
    const crownCap = new THREE.Mesh(new THREE.IcosahedronGeometry(0.86, 2), highlightMat);
    crownCap.position.set((rng() - 0.5) * 0.26, 1.48, (rng() - 0.5) * 0.26);
    crownCap.scale.set(1.18, 0.55, 1.12);
    crownCap.castShadow = true;
    crownCap.receiveShadow = true;
    canopyGroup.add(crown, crownCap);

    this.swayingCanopies.push({
      group: canopyGroup,
      phase: rng() * Math.PI * 2,
      amp: sakura ? 0.032 : 0.024,
    });

    this.group.add(tree);
    return tree;
  }

  private buildStoneToroLantern(x: number, y: number, z: number): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.46), this.mats.concrete);
    base.position.y = 0.11;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.95, 8), this.mats.concrete);
    post.position.y = 0.68;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.32, 0.32),
      this.mats.std({ color: '#ffd991', emissive: '#ff9d3b', emissiveIntensity: 2.1, roughness: 0.3 })
    );
    box.position.y = 1.28;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.24, 4), this.mats.obsidianRock);
    roof.position.y = 1.56;
    roof.rotation.y = Math.PI / 4;

    g.add(base, post, box, roof);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
    this.group.add(g);
  }

  private buildBench(x: number, y: number, z: number, yaw = 0): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 0.52), this.mats.teakDeck);
    seat.position.y = 0.45;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.42, 0.07), this.mats.teakDeck);
    back.position.set(0, 0.72, -0.22);
    back.rotation.x = -0.14;
    const legGeo = new THREE.BoxGeometry(0.09, 0.45, 0.46);
    const l1 = new THREE.Mesh(legGeo, this.mats.obsidianRock);
    l1.position.set(-0.7, 0.225, 0);
    const l2 = new THREE.Mesh(legGeo, this.mats.obsidianRock);
    l2.position.set(0.7, 0.225, 0);
    g.add(seat, back, l1, l2);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.group.add(g);
  }

  private buildCraftedBoulevardGateway(x: number, y: number, z: number): void {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const postHalfZ = 2.45;
    for (const side of [-1, 1]) {
      const pz = side * postHalfZ;
      // Stepped carved basalt plinth
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.34, 0.92), this.mats.obsidianRock);
      plinth.position.set(0, 0.17, pz);
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.68), this.mats.concrete);
      collar.position.set(0, 0.44, pz);
      // Tapered column
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 3.6, 12), this.mats.woodDark);
      col.position.set(0, 2.25, pz);
      // Brass collar trim rings & upper capital collar (daiwa)
      const brass = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 12), this.mats.brass);
      brass.position.set(0, 3.45, pz);
      const daiwa = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.21, 0.12, 12), this.mats.obsidianRock);
      daiwa.position.set(0, 3.92, pz);
      // Tie-beam wedges (kusabi) flanking nuki penetration
      for (const wz of [-0.26, 0.26]) {
        const wedge = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.1), this.mats.obsidianRock);
        wedge.position.set(0, 3.38, pz + wz);
        g.add(wedge);
      }

      g.add(plinth, collar, col, brass, daiwa);
      this.colliders.push({
        minX: x - 0.35,
        maxX: x + 0.35,
        minY: y,
        maxY: y + 4.1,
        minZ: z + pz - 0.35,
        maxZ: z + pz + 0.35,
        climbable: true,
        label: 'Boulevard Gateway Pillar',
      });
    }

    // Lower vermilion tie-beam (nuki) + central framed crest plaque (gakuzuka)
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, postHalfZ * 2 + 1.4), this.mats.vermilion);
    nuki.position.set(0, 3.38, 0);

    // Corbelled under-eave brackets (masugumi: stepped bearing blocks & bracket arms)
    for (const bz of [-postHalfZ, -1.22, 0, 1.22, postHalfZ]) {
      if (bz !== 0) {
        const masu = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.13, 0.34), this.mats.woodDark);
        masu.position.set(0, 3.58, bz);
        const hijiki = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.12, 0.56), this.mats.vermilion);
        hijiki.position.set(0, 3.71, bz);
        const eaveCorbel = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.13, 0.42), this.mats.woodDark);
        eaveCorbel.position.set(0, 3.84, bz);
        g.add(masu, hijiki, eaveCorbel);
      } else {
        // Center bracket above gakuzuka crest
        const topMasu = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.1, 0.46), this.mats.woodDark);
        topMasu.position.set(0, 3.9, 0);
        g.add(topMasu);
      }
    }

    // Horizontal kasagi & tiled roof main span + upward-flared curved roof eave ends
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, postHalfZ * 2 + 1.3), this.mats.vermilion);
    kasagi.position.set(0, 4.05, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.18, postHalfZ * 2 + 1.5), this.mats.obsidianRock);
    roof.position.set(0, 4.24, 0);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, postHalfZ * 2 + 1.54), this.mats.obsidianRock);
    ridge.position.set(0, 4.38, 0);

    for (const side of [-1, 1]) {
      const flareAngle = -side * 0.28;
      const kasagiWing = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, 1.16), this.mats.vermilion);
      kasagiWing.position.set(0, 4.19, side * (postHalfZ + 1.12));
      kasagiWing.rotation.x = flareAngle;

      const roofWing = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.18, 1.24), this.mats.obsidianRock);
      roofWing.position.set(0, 4.39, side * (postHalfZ + 1.2));
      roofWing.rotation.x = flareAngle;

      const ridgeWing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 1.22), this.mats.obsidianRock);
      ridgeWing.position.set(0, 4.53, side * (postHalfZ + 1.2));
      ridgeWing.rotation.x = flareAngle;

      const tipFinial = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.12), this.mats.brass);
      tipFinial.position.set(0, 4.54, side * (postHalfZ + 1.78));
      tipFinial.rotation.x = flareAngle;

      g.add(kasagiWing, roofWing, ridgeWing, tipFinial);
    }

    const crestMat = this.mats.std({
      color: '#ffe6ad',
      emissive: '#ffb84d',
      emissiveIntensity: 1.4,
      roughness: 0.3,
    });
    const crestFrame = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 0.5), this.mats.woodDark);
    crestFrame.position.set(0, 3.72, 0);
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.38), crestMat);
    crest.position.set(0, 3.72, 0);

    // Hanging warm eave lanterns anchored cleanly by thin cords to nuki underside (y = 3.24)
    const cordMat = this.mats.darkMullion;
    const lanternMat = this.mats.std({ color: '#ffdf9e', emissive: '#ff9436', emissiveIntensity: 2.2 });
    for (const lz of [-1.45, 1.45]) {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.24, 6), cordMat);
      cord.position.set(0, 3.14, lz);
      const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.135, 0.06, 8), cordMat);
      topCap.position.set(0, 3.01, lz);
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.115, 0.24, 10), lanternMat);
      lantern.position.set(0, 2.86, lz);
      const botCap = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.06, 0.04, 8), cordMat);
      botCap.position.set(0, 2.72, lz);
      const tassel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.026, 0.1, 6), this.mats.vermilion);
      tassel.position.set(0, 2.65, lz);
      g.add(cord, topCap, lantern, botCap, tassel);
    }

    g.add(nuki, kasagi, roof, ridge, crestFrame, crest);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.group.add(g);
  }

  private addCurbSegment(x: number, z: number, w: number, d: number): void {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, d), this.mats.curbGranite);
    curb.position.set(x, 0.07, z);
    curb.castShadow = true;
    curb.receiveShadow = true;
    this.group.add(curb);
  }

  private addStorefrontBays(opts: {
    axis: 'x' | 'z';
    wallCoord: number;
    faceSign: 1 | -1;
    centers: number[];
    groundY: number;
    bayWidth: number;
    bayHeight: number;
    upperYs: number[];
    glassMat: THREE.Material;
    upperMat: THREE.Material;
    accentColor?: string;
    clickKind?: string;
    clickLabel?: string;
  }): void {
    const offset = opts.faceSign * 0.035;
    for (const c of opts.centers) {
      const bay = new THREE.Group();
      if (opts.axis === 'x') {
        bay.position.set(opts.wallCoord + offset, opts.groundY, c);
      } else {
        bay.position.set(c, opts.groundY, opts.wallCoord + offset);
        bay.rotation.y = Math.PI / 2;
      }

      // Outer dark mullion casing
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, opts.bayHeight + 0.16, opts.bayWidth + 0.16),
        this.mats.darkMullion
      );
      const pane = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, opts.bayHeight, opts.bayWidth),
        opts.glassMat
      );
      const midBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, opts.bayHeight + 0.04, 0.07),
        this.mats.darkMullion
      );
      const transom = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.07, opts.bayWidth + 0.06),
        this.mats.darkMullion
      );
      transom.position.y = opts.bayHeight * 0.24;
      const sill = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.1, opts.bayWidth + 0.24),
        this.mats.curbGranite
      );
      sill.position.y = -opts.bayHeight * 0.5 - 0.06;
      bay.add(frame, pane, midBar, transom, sill);

      if (opts.accentColor) {
        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(0.1, 0.07, opts.bayWidth + 0.1),
          this.mats.std({
            color: opts.accentColor,
            emissive: opts.accentColor,
            emissiveIntensity: 1.5,
            roughness: 0.25,
          })
        );
        strip.position.y = opts.bayHeight * 0.5 + 0.13;
        bay.add(strip);
      }

      this.group.add(bay);
      if (opts.clickKind && opts.clickLabel) {
        this.clickables.push({ kind: opts.clickKind, label: opts.clickLabel, mesh: bay });
      }

      for (const uy of opts.upperYs) {
        const uFrame = new THREE.Group();
        if (opts.axis === 'x') {
          uFrame.position.set(opts.wallCoord + offset, uy, c);
        } else {
          uFrame.position.set(c, uy, opts.wallCoord + offset);
          uFrame.rotation.y = Math.PI / 2;
        }
        const uw = opts.bayWidth * 0.62;
        const uh = 1.15;
        const outer = new THREE.Mesh(new THREE.BoxGeometry(0.07, uh + 0.12, uw + 0.12), this.mats.darkMullion);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(0.08, uh, uw), opts.upperMat);
        const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.095, uh, 0.05), this.mats.darkMullion);
        const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.05, uw), this.mats.darkMullion);
        uFrame.add(outer, glass, crossV, crossH);
        this.group.add(uFrame);
      }
    }
  }

  private addFairyStringLightSpan(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    sag: number,
    bulbCount: number,
    bulbGeo: THREE.BufferGeometry,
    socketGeo: THREE.BufferGeometry,
    wireMat: THREE.Material,
    bulbMat: THREE.Material
  ): void {
    const start = new THREE.Vector3(ax, ay, az);
    const end = new THREE.Vector3(bx, by, bz);
    const mid = start.clone().add(end).multiplyScalar(0.5);
    mid.y -= sag;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);

    const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.015, 5, false), wireMat);
    this.group.add(wire);

    for (let i = 1; i <= bulbCount; i++) {
      const t = i / (bulbCount + 1);
      const pt = curve.getPoint(t);
      const socket = new THREE.Mesh(socketGeo, wireMat);
      socket.position.set(pt.x, pt.y - 0.025, pt.z);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(pt.x, pt.y - 0.085, pt.z);
      this.group.add(socket, bulb);
    }
  }

  private buildMainDistrictAndAlley(): void {
    // Base concrete harbor slab (-25..23 x -19..29)
    const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(48, 0.6, 48), this.mats.concrete);
    baseSlab.position.set(-1, -0.3, 5);
    baseSlab.receiveShadow = true;
    this.group.add(baseSlab);
    this.addFloorZone(-25, 23, -19, 29, 0.0, 1, 'Downtown Harbor District');

    // Rain-wet asphalt avenue running North-South (x: -4.2..4.2) & East-West avenue (z: 10.4..17.6)
    const roadNS = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.04, 46), this.mats.asphalt);
    roadNS.position.set(0, 0.02, 5);
    roadNS.receiveShadow = true;
    this.group.add(roadNS);

    const roadEW = new THREE.Mesh(new THREE.BoxGeometry(44, 0.04, 7.2), this.mats.asphalt);
    roadEW.position.set(0, 0.025, 14);
    roadEW.receiveShadow = true;
    this.group.add(roadEW);

    // Crisp raised 0.14m sidewalk curbs flanking the rain-wet asphalt road (clear of intersections & Sakura Blvd entry)
    this.addCurbSegment(-4.34, -3.8, 0.28, 28.4);
    this.addCurbSegment(4.34, -3.8, 0.28, 28.4);
    this.addCurbSegment(-4.34, 22.8, 0.28, 10.4);
    this.addCurbSegment(4.34, 22.8, 0.28, 10.4);
    this.addCurbSegment(-13.1, 10.26, 17.8, 0.28);
    this.addCurbSegment(-7.975, 17.74, 7.55, 0.28);
    this.addCurbSegment(13.1, 10.26, 17.8, 0.28);
    this.addCurbSegment(13.1, 17.74, 17.8, 0.28);

    // Crisp zebra crosswalk stripes on main street
    const stripeMat = this.mats.std({ color: '#e9e4da', roughness: 0.72 });
    for (let i = -3; i <= 3; i++) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.015, 2.4), stripeMat);
      stripe.position.set(i * 1.05, 0.055, 14);
      stripe.receiveShadow = true;
      this.group.add(stripe);
    }

    // North Park cobblestone plaza (x: 5.5..22.5, z: -17..9.5)
    const parkSlab = new THREE.Mesh(new THREE.BoxGeometry(17, 0.08, 26), this.mats.cobblestone);
    parkSlab.position.set(14, 0.04, -3.5);
    parkSlab.receiveShadow = true;
    this.group.add(parkSlab);
    this.addFloorZone(5.5, 22.5, -17, 9.5, 0.08, 3, 'North Park Plaza');

    // Fountain centerpiece in North Park
    const fountainBase = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 0.45, 20), this.mats.concrete);
    fountainBase.position.set(16.5, 0.25, -4);
    fountainBase.castShadow = true;
    fountainBase.receiveShadow = true;
    const fountainWater = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 2.2, 0.08, 20),
      this.mats.std({ color: '#3bc8d8', emissive: '#176d7d', emissiveIntensity: 0.45, roughness: 0.1 })
    );
    fountainWater.position.set(16.5, 0.46, -4);
    const fountainTier = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 0.75, 16), this.mats.concrete);
    fountainTier.position.set(16.5, 0.85, -4);
    this.group.add(fountainBase, fountainWater, fountainTier);
    this.colliders.push({
      minX: 13.8,
      maxX: 19.2,
      minY: 0,
      maxY: 1.4,
      minZ: -6.7,
      maxZ: -1.3,
      climbable: true,
      label: 'North Park Fountain',
    });

    // ---- Buildings: BEAN THERE, PET STORE, MIDNIGHT RAMEN, NEON ARCADE ----
    // Bean There Cafe (East block facing West onto Main Road, z: 1..10)
    const beanBuilding = this.addColliderBox(11.2, 4.2, 5.2, 9.0, 8.4, 8.6, this.mats.brick, {
      label: 'Bean There Coffee',
      climbable: true,
    });
    this.clickables.push({ kind: 'bean_there', label: 'BEAN THERE Coffee', mesh: beanBuilding });
    this.addFloorZone(6.7, 15.7, 0.9, 9.5, 8.4, 8, 'Bean There Roof');

    const beanWinMat = this.mats.std({
      color: '#ffe0a8',
      emissive: '#ff9b36',
      emissiveIntensity: 1.55,
      roughness: 0.18,
      metalness: 0.1,
    });
    const upperWarmMat = this.mats.std({
      color: '#ffdca4',
      emissive: '#e8963c',
      emissiveIntensity: 0.85,
      roughness: 0.22,
    });
    this.addStorefrontBays({
      axis: 'x',
      wallCoord: 6.7,
      faceSign: -1,
      centers: [2.6, 5.2, 7.8],
      groundY: 1.55,
      bayWidth: 1.9,
      bayHeight: 2.3,
      upperYs: [6.75],
      glassMat: beanWinMat,
      upperMat: upperWarmMat,
      clickKind: 'bean_there',
      clickLabel: 'BEAN THERE Coffee',
    });

    const beanSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.4, 5.8),
      this.mats.createSignMaterial('BEAN THERE', '#1d140f', '#ffdfa3', '#f5a638')
    );
    beanSign.position.set(6.65, 5.2, 5.2);
    this.group.add(beanSign);
    this.clickables.push({ kind: 'bean_there', label: 'BEAN THERE Coffee', mesh: beanSign });

    const awning = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, 7.6), this.mats.warmTerracotta);
    awning.position.set(5.56, 3.4, 5.2);
    awning.rotation.z = 0.22;
    awning.castShadow = true;
    this.group.add(awning);
    this.clickables.push({kind:'bean_there',label:'Bean There Coffee',mesh:awning});
    for (const z of [1.56,8.84]){
      const stay=new THREE.Mesh(new THREE.BoxGeometry(2.26,0.065,0.07),this.mats.brass);
      stay.position.set(5.62,3.54,z);
      stay.rotation.z=0.41;
      this.group.add(stay);
    }

    // Patio umbrellas + cafe tables outside Bean There
    for (const uz of [2.85, 7.6]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 8), this.mats.woodDark);
      pole.position.set(6.04, 1.25, uz);
      const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.03, 0.55, 8), this.mats.creamPillow);
      canopy.position.set(6.04, 2.55, uz);
      canopy.castShadow = true;
      const tbl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 12), this.mats.teakDeck);
      tbl.position.set(6.04, 0.78, uz);
      this.group.add(pole, canopy, tbl);
    }

    // Pet Store adjacent North (z: -9..0)
    const petBldg = this.addColliderBox(11.4, 3.6, -4.5, 8.6, 7.2, 8.0, this.mats.brick, {
      label: 'Harbor Pet Store',
      climbable: true,
    });
    this.clickables.push({ kind: 'pet_store', label: 'Pet Store', mesh: petBldg });
    this.addFloorZone(7.1, 15.7, -8.5, -0.5, 7.2, 8, 'Pet Store Roof');

    const petWinMat = this.mats.std({
      color: '#dff8ff',
      emissive: '#ffbe6e',
      emissiveIntensity: 1.35,
      roughness: 0.16,
    });
    this.addStorefrontBays({
      axis: 'x',
      wallCoord: 7.1,
      faceSign: -1,
      centers: [-6.6, -4.5, -2.4],
      groundY: 1.5,
      bayWidth: 1.7,
      bayHeight: 2.15,
      upperYs: [5.85],
      glassMat: petWinMat,
      upperMat: upperWarmMat,
      accentColor: '#4ce0f7',
      clickKind: 'pet_store',
      clickLabel: 'Pet Store',
    });

    const petSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.15, 4.6),
      this.mats.createSignMaterial('PET STORE', '#102930', '#96f2ff', '#4ce0f7')
    );
    petSign.position.set(7.05, 4.6, -4.5);
    this.group.add(petSign);

    // West Sidewall Alley Corridor (creating Midtown North Alley along x: -13..-6)
    this.addColliderBox(-16.5, 6.2, -5.0, 9.0, 12.4, 14.0, this.mats.brick, {
      label: 'Midnight Ramen Block',
      climbable: true,
    });
    this.addFloorZone(-21.0, -12.0, -12.0, 2.0, 12.4, 8, 'Midnight Ramen Roof');

    const ramenWinMat = this.mats.std({
      color: '#ffd09c',
      emissive: '#ff6f28',
      emissiveIntensity: 1.65,
      roughness: 0.18,
    });
    this.addStorefrontBays({
      axis: 'x',
      wallCoord: -12.0,
      faceSign: 1,
      centers: [-8.6, -5.0, -1.4],
      groundY: 1.55,
      bayWidth: 2.3,
      bayHeight: 2.2,
      upperYs: [7.6, 10.2],
      glassMat: ramenWinMat,
      upperMat: upperWarmMat,
      accentColor: '#ff5936',
    });

    const ramenSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 1.2, 4.8),
      this.mats.createSignMaterial('MIDNIGHT RAMEN', '#1e0f18', '#ffb38a', '#ff5936')
    );
    ramenSign.position.set(-11.95, 5.1, -5.0);
    this.group.add(ramenSign);

    this.addColliderBox(-16.5, 5.2, 22.0, 9.5, 10.4, 10.0, this.mats.brick, {
      label: 'Neon Arcade Tower',
      climbable: true,
    });
    this.addFloorZone(-21.25, -11.75, 17.0, 27.0, 10.4, 8, 'Neon Arcade Roof');

    const arcadeWinMat = this.mats.std({
      color: '#f5b8ff',
      emissive: '#d14dff',
      emissiveIntensity: 1.65,
      roughness: 0.16,
    });
    this.addStorefrontBays({
      axis: 'z',
      wallCoord: 17.0,
      faceSign: -1,
      centers: [-19.2, -16.5, -13.8],
      groundY: 1.65,
      bayWidth: 2.0,
      bayHeight: 2.35,
      upperYs: [8.05],
      glassMat: arcadeWinMat,
      upperMat: upperWarmMat,
      accentColor: '#56e8ff',
    });

    const arcadeSign = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 1.25, 0.18),
      this.mats.createSignMaterial('NEON ARCADE', '#140f2b', '#ff80f0', '#b84bff')
    );
    arcadeSign.position.set(-16.5, 5.4, 16.95);
    this.group.add(arcadeSign);

    // Ornate Harbor Street Lamp Posts (tapered iron post, brass hood & warm glass lantern)
    const rng = mulberry32(2026);
    const lanternGlassMat = this.mats.std({
      color: '#ffe8b5',
      emissive: '#ffaa44',
      emissiveIntensity: 2.1,
      roughness: 0.18,
    });
    for (const [lx, lz] of [
      [5.2, -9.5],
      [5.2, 10.8],
      [-5.2, 9.5],
      [-5.2, -10.5],
      [-5.2, 18.2],
      [5.2, 18.2],
      [-11.8, 10.0],
      [18.5, 2.5],
      [-11.2, 4.2],
    ]) {
      const lamp = new THREE.Group();
      lamp.position.set(lx, 0, lz);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.55, 8), this.mats.darkMullion);
      base.position.y = 0.275;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 4.3, 8), this.mats.darkMullion);
      pole.position.y = 2.45;
      pole.castShadow = true;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.09, 0.12, 8), this.mats.brass);
      collar.position.y = 4.52;
      const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.34, 8), lanternGlassMat);
      bulb.position.y = 4.74;
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.2, 8), this.mats.darkMullion);
      hood.position.y = 5.0;
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), this.mats.brass);
      finial.position.y = 5.12;
      lamp.add(base, pole, collar, bulb, hood, finial);
      this.group.add(lamp);
    }

    // Glowing Hanging Chochin Paper Lanterns along Midnight Ramen, Bean There & Neon Arcade eaves
    const chochinWarmMat = this.mats.std({
      color: '#ffebd2',
      emissive: '#ff5d38',
      emissiveIntensity: 1.75,
      roughness: 0.45,
    });
    const chochinGoldMat = this.mats.std({
      color: '#fff4d4',
      emissive: '#ffaa32',
      emissiveIntensity: 1.75,
      roughness: 0.45,
    });
    const chochinCyanMat = this.mats.std({
      color: '#e0fbff',
      emissive: '#2ce0ff',
      emissiveIntensity: 1.7,
      roughness: 0.42,
    });
    const addChochin = (x: number, y: number, z: number, mat: THREE.Material, phase: number) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 5), this.mats.darkMullion);
      cord.position.y = -0.17;
      const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 10), this.mats.darkMullion);
      capTop.position.y = -0.35;
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), mat);
      body.scale.set(1.0, 1.32, 1.0);
      body.position.y = -0.58;
      const capBot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.05, 10), this.mats.darkMullion);
      capBot.position.y = -0.82;
      g.add(cord, capTop, body, capBot);
      this.group.add(g);
      this.swayingLanterns.push({ group: g, phase });
    };
    // Midnight Ramen vermilion lanterns & indigo noren awning
    const ramenAwning = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.12, 9.8), this.mats.woodDark);
    ramenAwning.position.set(-11.3, 3.38, -5.0);
    ramenAwning.rotation.z = -0.2;
    this.group.add(ramenAwning);
    const norenMat = this.mats.std({ color: '#1b2b4c', roughness: 0.85 });
    for (let i = 0; i < 4; i++) {
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.62, 0.56), norenMat);
      cloth.position.set(-10.85, 2.96, -6.1 + i * 0.72);
      this.group.add(cloth);
    }
    for (let i = 0; i < 5; i++) {
      addChochin(-10.8, 3.22, -9.2 + i * 2.1, i % 2 === 0 ? chochinWarmMat : chochinGoldMat, i * 0.9);
    }
    // Bean There patio warm lanterns
    for (let i = 0; i < 4; i++) {
      addChochin(4.85, 3.2, 2.2 + i * 2.0, chochinGoldMat, 2.4 + i * 0.8);
    }
    // Neon Arcade cyan lanterns
    for (let i = 0; i < 3; i++) {
      addChochin(-19.2 + i * 2.7, 3.55, 16.25, chochinCyanMat, 4.1 + i * 1.1);
    }

    // Projecting Vertical Neon Blade Signs for layered anime street depth
    const addBladeSign = (
      x: number,
      y: number,
      z: number,
      rotY: number,
      text: string,
      bg: string,
      fg: string,
      border: string
    ) => {
      const grp = new THREE.Group();
      grp.position.set(x, y, z);
      grp.rotation.y = rotY;
      const bracketTop = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.06), this.mats.darkMullion);
      bracketTop.position.set(0.28, 0.85, 0);
      const bracketBot = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.06), this.mats.darkMullion);
      bracketBot.position.set(0.28, -0.85, 0);
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 2.2, 0.16),
        this.mats.createSignMaterial(text, bg, fg, border)
      );
      panel.position.set(0.78, 0, 0);
      grp.add(bracketTop, bracketBot, panel);
      this.group.add(grp);
    };
    addBladeSign(-12.0, 7.2, 1.4, 0, 'RAMEN', '#220d16', '#ffc296', '#ff5936');
    addBladeSign(6.7, 6.4, 9.0, Math.PI, 'CAFE', '#1f150e', '#ffe4ad', '#f5a638');
    addBladeSign(-12.1, 6.8, 17.0, 0, 'ARCADE', '#140c2b', '#ff94f6', '#56e8ff');

    // Rooftop Architectural Skyline Props (Midnight Ramen Water Tower + Neon Arcade Crown & AC Units)
    const wtGroup = new THREE.Group();
    wtGroup.position.set(-18.2, 12.4, -7.8);
    for (const [lx, lz] of [
      [-0.75, -0.75],
      [0.75, -0.75],
      [-0.75, 0.75],
      [0.75, 0.75],
    ]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 2.1, 6), this.mats.darkMullion);
      leg.position.set(lx, 1.05, lz);
      wtGroup.add(leg);
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.24, 2.45, 14), this.mats.teakDeck);
    tank.position.y = 3.25;
    tank.castShadow = true;
    const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.36, 0.92, 14), this.mats.darkMullion);
    tankRoof.position.y = 4.92;
    wtGroup.add(tank, tankRoof);
    this.group.add(wtGroup);

    const acMat = this.mats.std({ color: '#8e96a2', roughness: 0.65, metalness: 0.35 });
    for (const [ax, ay, az] of [
      [-14.5, 12.85, -2.2],
      [-14.5, 12.85, -0.6],
      [-19.2, 10.85, 22.8],
      [13.4, 8.85, 3.4],
    ]) {
      const ac = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.9, 0.95), acMat);
      ac.position.set(ax, ay, az);
      ac.castShadow = true;
      this.group.add(ac);
    }

    // Harbor Waterfront Promenade Bollards, Brass Dock Lanterns & Bobbing Coastal Mooring Buoys
    const ropeMat = this.mats.std({ color: '#c4ab86', roughness: 0.92 });
    const addQuayBollards = (xs: number[], z: number) => {
      for (let i = 0; i < xs.length; i++) {
        const bx = xs[i];
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.82, 8), this.mats.woodDark);
        post.position.set(bx, 0.41, z);
        post.castShadow = true;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.15, 0.1, 8), this.mats.brass);
        cap.position.set(bx, 0.84, z);
        this.group.add(post, cap);
        if (i % 2 === 0) {
          const glow = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), lanternGlassMat);
          glow.position.set(bx, 0.98, z);
          this.group.add(glow);
        }
        if (i < xs.length - 1 && xs[i + 1] - bx < 5.5) {
          const midX = (bx + xs[i + 1]) * 0.5;
          const span = xs[i + 1] - bx;
          const curve = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(bx, 0.72, z),
            new THREE.Vector3(midX, 0.46, z),
            new THREE.Vector3(xs[i + 1], 0.72, z)
          );
          const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.028, 5, false), ropeMat);
          void span;
          this.group.add(rope);
        }
      }
    };
    addQuayBollards([-10.5, -6.2, 6.2, 10.6, 15.0, 19.4], 28.35);
    addQuayBollards([-10.5, -6.2, 6.2, 10.6, 15.0, 19.4], -18.35);

    const buoyRedMat = this.mats.std({ color: '#df3d4a', roughness: 0.42 });
    const buoyWhiteMat = this.mats.std({ color: '#f3f7ff', roughness: 0.4 });
    const buoyBeaconMat = this.mats.std({
      color: '#ffefad',
      emissive: '#ff8a38',
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    for (const [bx, bz, ph] of [
      [-12.0, 35.5, 0.4],
      [11.5, 36.8, 2.1],
      [28.0, 24.5, 3.8],
      [-8.5, -26.5, 5.2],
    ]) {
      const b = new THREE.Group();
      b.position.set(bx, -0.05, bz);
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, 0.55, 12), buoyRedMat);
      hull.position.y = 0.22;
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.34, 12), buoyWhiteMat);
      stripe.position.y = 0.64;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.65, 6), this.mats.darkMullion);
      mast.position.y = 1.1;
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), buoyBeaconMat);
      beacon.position.y = 1.46;
      b.add(hull, stripe, mast, beacon);
      this.group.add(b);
      this.bobbingBuoys.push({ group: b, baseY: -0.05, phase: ph });
    }

    // Warm overhead string fairy light bulbs strung cleanly between poles, piers & building walls
    const fairyWireMat = this.mats.darkMullion;
    const fairyBulbMat = this.mats.std({
      color: '#fff3cc',
      emissive: '#ffaa3b',
      emissiveIntensity: 2.35,
      roughness: 0.2,
    });
    const fairyBulbGeo = new THREE.SphereGeometry(0.068, 8, 8);
    const fairySocketGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.045, 6);
    const fairySpans: Array<[number, number, number, number, number, number, number, number]> = [
      [-5.2, 4.6, -10.5, 5.2, 4.6, -9.5, 0.55, 11],
      [-5.5, 4.9, -3.4, 5.5, 4.9, -3.4, 0.52, 11],
      [-5.5, 4.9, 3.2, 5.5, 4.9, 3.2, 0.52, 11],
      [-5.2, 4.6, 9.5, 5.2, 4.6, 10.8, 0.55, 11],
      [-5.2, 4.6, 18.2, 5.2, 4.6, 18.2, 0.55, 11],
      [-12.0, 5.1, -4.0, -5.5, 4.9, -4.0, 0.42, 8],
      [-12.0, 5.1, 1.2, -5.5, 4.9, 1.2, 0.42, 8],
      [-13.5, 5.1, 17.0, -11.8, 4.6, 10.0, 0.45, 8],
      [6.7, 5.0, 9.2, 5.2, 4.6, 18.2, 0.5, 9],
    ];
    for (const [ax, ay, az, bx, by, bz, sag, cnt] of fairySpans) {
      this.addFairyStringLightSpan(
        ax,
        ay,
        az,
        bx,
        by,
        bz,
        sag,
        cnt,
        fairyBulbGeo,
        fairySocketGeo,
        fairyWireMat,
        fairyBulbMat
      );
    }

    // Poisson-like sculpted green trees in North Park & Harbor Street (cleanly clear of roads)
    for (const [tx, tz] of [
      [11.2, -11.8],
      [19.4, -10.4],
      [10.8, 3.2],
      [19.2, 5.6],
      [-6.8, -14.2],
      [-8.2, 22.5],
    ]) {
      this.buildSculptedTree(tx, 0.08, tz, rng, false, 1.0);
    }

    this.buildBench(12.2, 0.08, -3.5, Math.PI * 0.5);
    this.buildBench(16.5, 0.08, -8.5, 0);

    // Crates & alley cone micro-storytelling
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.72, 0.85), this.mats.teakDeck);
    crate.position.set(12.6, 0.44, -7.8);
    crate.rotation.y = 0.28;
    crate.castShadow = true;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.65, 10), this.mats.vermilion);
    cone.position.set(-11.2, 0.33, 3.2);
    cone.castShadow = true;
    this.group.add(crate, cone);
  }

  private buildLoftBuildingAndRooftop(): void {
    // Loft bridges the avenue. The lift occupies the gap between the two shops.
    const loftY = 12.8;
    const roofY = 17.6;

    // Twin supporting brick/concrete elevator piers (climbable with Spider-Man mode!)
    this.addColliderBox(-6.6, 8.8, 0.0, 2.2, 17.6, 8.8, this.mats.brick, {
      label: 'Loft West Tower Pier',
      climbable: true,
    });
    // Shop limits along Z are -0.5 and 0.9. Keep the entire shaft inside the gap.
    this.addColliderBox(6.72, 5.99, 0.2, 1.96, 11.98, 1.28, this.mats.brick, {
      label: 'Loft East Tower Pier', climbable: true,
    });
    this.addColliderBox(6.6, 12.23, 0, 2.2, 0.5, 8.8, this.mats.darkMullion, {
      label: 'Loft East Transfer Beam', climbable: true,
    });
    // The two upper columns bear on the shop roofs without blocking the signs.
    for (const [z,base] of [[-3.95,7.2],[3.95,8.4]]) {
      this.addColliderBox(7.4,(base+11.98)/2,z,0.54,11.98-base,0.66,this.mats.brick,{
        label:'Loft roof support',climbable:true,
      });
    }
    const lobby = new THREE.Group();
    lobby.name = 'Live Lounge street lift';
    lobby.position.set(5.74,0,0.2);
    const detail = (x:number,y:number,z:number,w:number,h:number,d:number,mat:THREE.Material) => {
      const part=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
      part.position.set(x,y,z);
      lobby.add(part);
    };
    const light=this.mats.std({color:'#fff3cf',emissive:'#ffb05c',emissiveIntensity:1.2});
    detail(-0.05,1.21,0,0.1,2.42,1.24,this.mats.darkMullion);
    for (const side of [-1,1]) {
      detail(-0.112,1.12,side*0.263,0.04,2.22,0.50,this.mats.teakDeck);
      detail(-0.14,1.44,side*0.262,0.03,1.12,0.35,light);
      detail(-0.14,1.14,side*0.556,0.055,2.28,0.045,this.mats.brass);
      detail(-0.08,7.55,side*0.53,0.16,8.8,0.095,this.mats.darkMullion);
    }
    detail(-0.14,2.68,0,0.19,0.54,1.27,this.mats.createSignMaterial('LOFT ↑','#12272d','#fff0ba','#69dfce'));
    detail(-0.34,3.05,0,0.73,0.11,1.31,this.mats.darkMullion);
    detail(-0.68,3.04,0,0.065,0.055,1.3,light);
    for (let i=0;i<4;i++){
      detail(-0.045,4.35+i*2.12,0,0.09,1.18,0.55,this.mats.darkMullion);
      detail(-0.104,4.35+i*2.12,0,0.035,1.03,0.39,light);
    }
    this.group.add(lobby);
    this.clickables.push({kind:'loft_door',label:'Live Lounge · Take lift to Floor 5',mesh:lobby});
    // Corner columns above Loft East Pier supporting Rooftop while opening the Panorama Harbor view
    for (const cz of [-3.95, 3.95]) {
      this.addColliderBox(7.15, 15.04, cz, 0.9, 5.12, 0.9, this.mats.brick, {
        label: 'Loft East Corner Pier',
        climbable: true,
      });
    }

    // Cantilevered Floor 5 Loft Deck (x: -5.8..5.8, z: -5.2..5.2, y: 12.8) + East Balcony Terrace
    const deck = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.32, 10.4), this.mats.oakFloor);
    deck.position.set(0, loftY - 0.16, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    this.group.add(deck);
    this.addFloorZone(-5.8, 5.8, -5.2, 5.2, loftY, 20, 'Floor 5 Loft');

    const balconyDeck = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.32, 8.8), this.mats.teakDeck);
    balconyDeck.position.set(6.25, loftY - 0.16, 0);
    balconyDeck.castShadow = true;
    balconyDeck.receiveShadow = true;
    this.group.add(balconyDeck);
    this.addFloorZone(5.8, 6.72, -4.4, 4.4, loftY, 19, 'Floor 5 Balcony');

    // Center Rug
    const rug = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.03, 3.8), this.mats.centerRug);
    rug.position.set(0, loftY + 0.015, 0);
    rug.receiveShadow = true;
    this.group.add(rug);

    // Back plaster wall + Wooden Baseboard Trim
    this.addColliderBox(0, loftY + 2.35, -5.05, 11.4, 4.7, 0.25, this.mats.wallPlaster, {
      label: 'Loft North Wall',
      cutaway: true,
    });
    const baseNorthLeft = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.14, 0.05), this.mats.woodDark);
    baseNorthLeft.position.set(-5.17, loftY + 0.07, -4.91);
    const baseNorthRight = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.14, 0.05), this.mats.woodDark);
    baseNorthRight.position.set(1.1, loftY + 0.07, -4.91);
    const baseWest = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 8.8), this.mats.woodDark);
    baseWest.position.set(-5.48, loftY + 0.07, 0);
    baseNorthLeft.receiveShadow = true;
    baseNorthRight.receiveShadow = true;
    baseWest.receiveShadow = true;
    this.group.add(baseNorthLeft, baseNorthRight, baseWest);
    this.loftWallCutawayMeshes.push(baseNorthLeft, baseNorthRight);

    // Overhead dark timber ceiling beams flush under roofDeck (y = 17.24)
    for (const bz of [-3.4, -1.1, 1.2, 3.5]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(11.3, 0.24, 0.28), this.mats.woodDark);
      beam.position.set(0, loftY + 4.32, bz);
      beam.castShadow = true;
      this.group.add(beam);
    }
    for (const bx of [-5.42, 5.42]) {
      const header = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 10.2), this.mats.woodDark);
      header.position.set(bx, loftY + 4.32, 0);
      this.group.add(header);
    }

    // Big Panorama Harbor Window looking East toward Sakura Blvd & Ocean + Architectural Dark Mullions
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.4, 9.8), this.mats.loftGlass);
    winFrame.position.set(5.55, loftY + 2.2, 0);
    this.group.add(winFrame);
    this.clickables.push({ kind: 'window', label: 'Panorama Window (Vibe)', mesh: winFrame });
    this.loftWallCutawayMeshes.push(winFrame);

    const mullionGroup = new THREE.Group();
    const winTop = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 9.9), this.mats.darkMullion);
    winTop.position.set(5.55, loftY + 4.36, 0);
    const winBottom = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 9.9), this.mats.darkMullion);
    winBottom.position.set(5.55, loftY + 0.06, 0);
    const winTransomHi = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 9.8), this.mats.darkMullion);
    winTransomHi.position.set(5.55, loftY + 3.18, 0);
    const winTransomLo = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.07, 9.8), this.mats.darkMullion);
    winTransomLo.position.set(5.55, loftY + 0.92, 0);
    mullionGroup.add(winTop, winBottom, winTransomHi, winTransomLo);
    for (const mz of [-4.9, -2.45, 0, 2.45, 4.9]) {
      const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.4, 0.1), this.mats.darkMullion);
      vBar.position.set(5.55, loftY + 2.2, mz);
      vBar.castShadow = true;
      mullionGroup.add(vBar);
    }
    this.group.add(mullionGroup);
    this.loftWallCutawayMeshes.push(mullionGroup);

    // South Harbor Bay Picture Window (z = +5.05) with oak sill, cushioned window seat, mullions & sheer curtains
    const southWinGroup = new THREE.Group();
    // Low knee-wall base beneath the picture window
    const southKnee = new THREE.Mesh(new THREE.BoxGeometry(11.1, 0.72, 0.22), this.mats.wallPlaster);
    southKnee.position.set(0, loftY + 0.36, 5.05);
    southKnee.castShadow = true;
    southKnee.receiveShadow = true;
    const southSill = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.08, 0.42), this.mats.oakFloor);
    southSill.position.set(0, loftY + 0.74, 4.96);
    southSill.receiveShadow = true;
    // Wide panoramic glass pane overlooking Harbor Bay & Downtown
    const southGlass = new THREE.Mesh(new THREE.BoxGeometry(10.8, 3.54, 0.08), this.mats.loftGlass);
    southGlass.position.set(0, loftY + 2.55, 5.05);
    // Dark architectural steel window frame & mullions
    const southTopBar = new THREE.Mesh(new THREE.BoxGeometry(11.15, 0.14, 0.22), this.mats.darkMullion);
    southTopBar.position.set(0, loftY + 4.35, 5.05);
    const southTransom = new THREE.Mesh(new THREE.BoxGeometry(10.9, 0.08, 0.16), this.mats.darkMullion);
    southTransom.position.set(0, loftY + 3.42, 5.05);
    southWinGroup.add(southKnee, southSill, southGlass, southTopBar, southTransom);
    for (const wx of [-5.42, -2.7, 0, 2.7, 5.42]) {
      const mull = new THREE.Mesh(new THREE.BoxGeometry(0.11, 3.62, 0.18), this.mats.darkMullion);
      mull.position.set(wx, loftY + 2.56, 5.05);
      mull.castShadow = true;
      southWinGroup.add(mull);
    }
    // Cozy cushioned harbor window bench + warm accent pillows tucked along the sill
    const benchCushion = new THREE.Mesh(createRoundedBoxGeometry(4.4, 0.14, 0.62, 0.045), this.mats.tealFabric);
    benchCushion.position.set(0, loftY + 0.83, 4.74);
    benchCushion.receiveShadow = true;
    const benchBase = new THREE.Mesh(new THREE.BoxGeometry(4.48, 0.72, 0.56), this.mats.woodDark);
    benchBase.position.set(0, loftY + 0.36, 4.72);
    benchBase.castShadow = true;
    const winPillowL = new THREE.Mesh(createRoundedBoxGeometry(0.42, 0.34, 0.14, 0.05), this.mats.warmTerracotta);
    winPillowL.position.set(-1.72, loftY + 1.04, 4.86);
    winPillowL.rotation.set(0.16, 0.28, 0.08);
    const winPillowR = new THREE.Mesh(createRoundedBoxGeometry(0.42, 0.34, 0.14, 0.05), this.mats.creamPillow);
    winPillowR.position.set(1.72, loftY + 1.04, 4.86);
    winPillowR.rotation.set(0.16, -0.28, -0.08);
    // Warm sunlit linen curtains framing left & right edges of the window
    const curtainMat = this.mats.std({
      color: '#f5ead6',
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.82,
    });
    for (const cx of [-4.92, 4.92]) {
      const drape = new THREE.Mesh(new THREE.BoxGeometry(0.82, 4.18, 0.12), curtainMat);
      drape.position.set(cx, loftY + 2.22, 4.88);
      southWinGroup.add(drape);
    }
    southWinGroup.add(benchBase, benchCushion, winPillowL, winPillowR);
    this.group.add(southWinGroup);
    this.loftWallCutawayMeshes.push(southWinGroup);
    this.clickables.push({ kind: 'window', label: 'Harbor Bay Window (Vibe)', mesh: southGlass });
    this.colliders.push({
      minX: -5.55,
      maxX: 5.55,
      minY: loftY,
      maxY: loftY + 4.4,
      minZ: 4.92,
      maxZ: 5.2,
      climbable: false,
      label: 'Loft South Bay Window',
    });

    // Brass Balcony Guardrail along the East Panorama Balcony Edge
    const brassRailGroup = new THREE.Group();
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.05, 7.04), this.mats.brass);
    topRail.position.set(6.62, loftY + 1.02, 0);
    const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 7.04), this.mats.brass);
    midRail.position.set(6.62, loftY + 0.54, 0);
    const botRail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 7.04), this.mats.brass);
    botRail.position.set(6.62, loftY + 0.08, 0);
    brassRailGroup.add(topRail, midRail, botRail);
    const balusterGeo = new THREE.CylinderGeometry(0.018, 0.018, 1.02, 8);
    for (let i = 0; i <= 12; i++) {
      const bal = new THREE.Mesh(balusterGeo, this.mats.brass);
      bal.position.set(6.62, loftY + 0.51, -3.48 + i * 0.58);
      bal.castShadow = true;
      brassRailGroup.add(bal);
    }
    this.group.add(brassRailGroup);
    this.colliders.push({
      minX: 6.55,
      maxX: 6.69,
      minY: loftY,
      maxY: loftY + 1.05,
      minZ: -3.52,
      maxZ: 3.52,
      climbable: false,
      label: 'Brass Balcony Guardrail',
    });

    // Loft Door Portal (lets player click to step outside onto Harbor Street!)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.35, 0.2), this.mats.woodDark);
    doorFrame.position.set(-4.0, loftY + 1.18, -4.82);
    const doorGlow = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 2.15, 0.22),
      this.mats.std({ color: '#ffd485', emissive: '#e6942a', emissiveIntensity: 0.45 })
    );
    doorGlow.position.set(-4.0, loftY + 1.12, -4.8);
    this.group.add(doorFrame, doorGlow);
    this.clickables.push({ kind: 'loft_door', label: 'Loft Door (Step Outside)', mesh: doorGlow });

    // Filled Wooden Bookshelf along Back Wall (x: -2.30..-0.40, z: -4.89..-4.43)
    this.buildLoftBookshelf(-1.35, loftY, -4.66);

    // Framed Minimalist Harbor Artwork on Back Wall
    this.buildLoftArtwork(0.95, loftY + 2.08, -4.9, 1.56, 1.16, 'harbor_sun');
    this.buildLoftArtwork(2.95, loftY + 2.22, -4.9, 1.28, 0.96, 'sakura_torii');

    // Richer Rounded Teal L-Settee + Cushions
    const sofaGroup = new THREE.Group();
    sofaGroup.position.set(-1.6, loftY, -1.8);
    const legGeo = new THREE.CylinderGeometry(0.032, 0.02, 0.14, 8);
    for (const [lx, lz] of [
      [-1.24, -0.4],
      [1.24, -0.4],
      [-1.24, 0.42],
      [1.24, 0.42],
    ]) {
      const leg = new THREE.Mesh(legGeo, this.mats.woodDark);
      leg.position.set(lx, 0.07, lz);
      sofaGroup.add(leg);
    }
    const sofaBase = new THREE.Mesh(createRoundedBoxGeometry(2.74, 0.22, 1.06, 0.05), this.mats.tealFabric);
    sofaBase.position.y = 0.23;
    sofaGroup.add(sofaBase);

    const seatGeo = createRoundedBoxGeometry(0.8, 0.18, 0.88, 0.055);
    const backCushGeo = createRoundedBoxGeometry(0.78, 0.48, 0.2, 0.055);
    for (const cx of [-0.82, 0, 0.82]) {
      const seatCushion = new THREE.Mesh(seatGeo, this.mats.tealFabric);
      seatCushion.position.set(cx, 0.4, 0.05);
      const backCushion = new THREE.Mesh(backCushGeo, this.mats.tealFabric);
      backCushion.position.set(cx, 0.71, -0.32);
      backCushion.rotation.x = -0.16;
      sofaGroup.add(seatCushion, backCushion);
    }
    const sofaBackFrame = new THREE.Mesh(createRoundedBoxGeometry(2.76, 0.56, 0.2, 0.045), this.mats.tealFabric);
    sofaBackFrame.position.set(0, 0.64, -0.45);
    const armGeo = createRoundedBoxGeometry(0.24, 0.48, 1.06, 0.065);
    const armL = new THREE.Mesh(armGeo, this.mats.tealFabric);
    armL.position.set(-1.3, 0.49, 0);
    const armR = new THREE.Mesh(armGeo, this.mats.tealFabric);
    armR.position.set(1.3, 0.49, 0);
    const pillowGeo = createRoundedBoxGeometry(0.42, 0.36, 0.15, 0.055);
    const pillow1 = new THREE.Mesh(pillowGeo, this.mats.warmTerracotta);
    pillow1.position.set(-0.92, 0.63, -0.18);
    pillow1.rotation.set(-0.22, 0.32, 0.14);
    const pillow2 = new THREE.Mesh(pillowGeo, this.mats.creamPillow);
    pillow2.position.set(0.92, 0.63, -0.18);
    pillow2.rotation.set(-0.22, -0.32, -0.12);
    const pillow3 = new THREE.Mesh(createRoundedBoxGeometry(0.36, 0.32, 0.14, 0.05), this.mats.warmTerracotta);
    pillow3.position.set(0.68, 0.6, -0.2);
    pillow3.rotation.set(-0.18, -0.16, 0.08);
    sofaGroup.add(sofaBackFrame, armL, armR, pillow1, pillow2, pillow3);
    sofaGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.group.add(sofaGroup);
    this.clickables.push({ kind: 'sofa', label: 'Teal Velvet Sofa', mesh: sofaGroup });

    // Walnut Coffee Table (grounded with legs!) + Flickering Candle + Warm Hanging Pendant Light
    const tableGroup = new THREE.Group();
    tableGroup.position.set(-1.6, loftY, -0.1);
    const tblTop = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.08, 0.72), this.mats.woodDark);
    tblTop.position.y = 0.42;
    tblTop.castShadow = true;
    tblTop.receiveShadow = true;
    const tblLegGeo = new THREE.CylinderGeometry(0.028, 0.018, 0.39, 8);
    for (const [lx, lz] of [
      [-0.56, -0.26],
      [0.56, -0.26],
      [-0.56, 0.26],
      [0.56, 0.26],
    ]) {
      const leg = new THREE.Mesh(tblLegGeo, this.mats.woodDark);
      leg.position.set(lx, 0.195, lz);
      leg.castShadow = true;
      tableGroup.add(leg);
    }
    const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 10), this.mats.creamPillow);
    candle.position.set(0.25, 0.53, 0);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.03, 0.09, 8),
      this.mats.std({ color: '#fff2a6', emissive: '#ff9c2a', emissiveIntensity: 3.0 })
    );
    flame.position.set(0.25, 0.63, 0);
    this.candleFlame = new THREE.PointLight('#ff9d3b', 1.4, 5.0);
    this.candleFlame.position.set(-1.35, loftY + 0.72, -0.1);
    tableGroup.add(tblTop, candle, flame);
    this.group.add(tableGroup, this.candleFlame);

    // Warm Hanging Pendant Light suspended from ceiling above Coffee Table
    const pendantGroup = new THREE.Group();
    pendantGroup.position.set(-1.6, loftY, -0.1);
    const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.07, 12), this.mats.darkMullion);
    canopy.position.y = 4.41;
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.56, 8), this.mats.darkMullion);
    cord.position.y = 3.63;
    const brassCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.06, 14), this.mats.brass);
    brassCollar.position.y = 2.9;
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.36, 0.22, 20), this.mats.darkMullion);
    shade.position.y = 2.78;
    shade.castShadow = true;
    const pendantOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 14, 12),
      this.mats.std({ color: '#ffefc7', emissive: '#ffbd66', emissiveIntensity: 2.1, roughness: 0.2 })
    );
    pendantOrb.position.y = 2.7;
    const pendantLight = new THREE.PointLight('#ffbe70', 1.65, 8.5);
    pendantLight.position.set(-1.6, loftY + 2.55, -0.1);
    pendantGroup.add(canopy, cord, brassCollar, shade, pendantOrb);
    this.group.add(pendantGroup, pendantLight);

    // Grounded Wall Desk + Walnut/Steel Legs + Ergonomic Chair + Ceramic Mug + Laptop + Lamp
    const deskGroup = new THREE.Group();
    deskGroup.position.set(2.8, loftY, -3.2);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.9), this.mats.teakDeck);
    deskTop.position.y = 0.76;
    deskTop.castShadow = true;
    deskTop.receiveShadow = true;
    const deskApron = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.09, 0.76), this.mats.woodDark);
    deskApron.position.y = 0.68;
    deskGroup.add(deskTop, deskApron);

    const deskLegGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
    const ferruleGeo = new THREE.BoxGeometry(0.075, 0.06, 0.075);
    for (const [dx, dz] of [
      [-0.94, -0.34],
      [0.94, -0.34],
      [-0.94, 0.34],
      [0.94, 0.34],
    ]) {
      const leg = new THREE.Mesh(deskLegGeo, this.mats.woodDark);
      leg.position.set(dx, 0.36, dz);
      leg.castShadow = true;
      const ferrule = new THREE.Mesh(ferruleGeo, this.mats.brass);
      ferrule.position.set(dx, 0.03, dz);
      deskGroup.add(leg, ferrule);
    }
    for (const sx of [-0.94, 0.94]) {
      const sideBar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.68), this.mats.darkMullion);
      sideBar.position.set(sx, 0.16, 0);
      deskGroup.add(sideBar);
    }
    const backStretcher = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.04, 0.04), this.mats.darkMullion);
    backStretcher.position.set(0, 0.56, -0.34);
    deskGroup.add(backStretcher);

    const laptopBase = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.03, 0.36), this.mats.obsidianRock);
    laptopBase.position.set(-0.2, 0.815, 0.08);
    const laptopScreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.54, 0.36, 0.03),
      this.mats.std({ color: '#9ee4ff', emissive: '#3b9eff', emissiveIntensity: 1.8 })
    );
    laptopScreen.position.set(-0.2, 0.98, -0.09);
    laptopScreen.rotation.x = -0.22;

    // Ceramic Coffee Mug next to Laptop
    const mugGroup = new THREE.Group();
    mugGroup.position.set(0.26, 0.8, 0.16);
    const coaster = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.01, 14), this.mats.woodDark);
    coaster.position.y = 0.005;
    const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 16), this.mats.creamPillow);
    mugBody.position.y = 0.06;
    mugBody.castShadow = true;
    const coffeeFill = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.008, 14), this.mats.woodDark);
    coffeeFill.position.y = 0.108;
    const mugHandle = new THREE.Mesh(
      new THREE.TorusGeometry(0.025, 0.007, 8, 14, Math.PI),
      this.mats.creamPillow
    );
    mugHandle.position.set(0.042, 0.06, 0);
    mugHandle.rotation.z = -Math.PI / 2;
    mugGroup.add(coaster, mugBody, coffeeFill, mugHandle);
    deskGroup.add(mugGroup);

    // Ergonomic Loft Chair tucked neatly in front of the Laptop
    const chair = this.buildErgonomicChair();
    chair.position.set(-0.2, 0, 0.74);
    chair.rotation.y = -0.15;
    deskGroup.add(chair);

    const lampStand = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 0.55, 8), this.mats.brass);
    lampStand.position.set(0.68, 1.04, -0.12);
    const lampShade = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 0.22, 10),
      this.mats.std({ color: '#ffdfad', emissive: '#ff9d36', emissiveIntensity: 1.6 })
    );
    lampShade.position.set(0.68, 1.32, -0.12);
    this.deskLampLight = new THREE.PointLight('#ffbb66', 2.2, 9.0);
    this.deskLampLight.position.set(3.48, loftY + 1.3, -3.32);
    deskGroup.add(laptopBase, laptopScreen, lampStand, lampShade);
    this.group.add(deskGroup, this.deskLampLight);
    this.clickables.push({ kind: 'laptop', label: 'Workspace Laptop', mesh: laptopScreen });
    this.clickables.push({ kind: 'desk_lamp', label: 'Studio Brass Lamp', mesh: lampShade });
    this.clickables.push({ kind: 'coffee', label: 'Ceramic Coffee Mug', mesh: mugGroup });

    // Golden Sunlit Dust Motes drifting softly inside the Loft
    this.buildLoftDustMotes(loftY);

    // Vinyl Turntable Console
    const turntableCabinet = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.76, 0.62), this.mats.woodDark);
    turntableCabinet.position.set(2.8, loftY + 0.38, 1.6);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.48), this.mats.teakDeck);
    plinth.position.set(2.8, loftY + 0.8, 1.6);
    const vinylGroup = new THREE.Group();
    vinylGroup.position.set(2.74, loftY + 0.85, 1.6);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.015, 24), this.mats.obsidianRock);
    const labelDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.018, 16), this.mats.brass);
    vinylGroup.add(disc, labelDisc);
    this.turntableRecord = vinylGroup;
    this.group.add(turntableCabinet, plinth, vinylGroup);
    this.clickables.push({ kind: 'turntable', label: 'Vinyl Turntable', mesh: turntableCabinet });

    // Monstera Floor Plant
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.45, 12), this.mats.warmTerracotta);
    pot.position.set(-4.3, loftY + 0.225, 2.8);
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), this.mats.leafCanopy);
    leaves.position.set(-4.3, loftY + 0.78, 2.8);
    this.group.add(pot, leaves);
    this.clickables.push({ kind: 'plant', label: 'Monstera Plant', mesh: leaves });

    // Rooftop Garden Deck (y = 17.6, x: -7.7..7.7, z: -5.2..5.2)
    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(15.4, 0.36, 10.4), this.mats.teakDeck);
    roofDeck.position.set(0, roofY - 0.18, 0);
    roofDeck.castShadow = true;
    roofDeck.receiveShadow = true;
    this.group.add(roofDeck);
    this.addFloorZone(-7.7, 7.7, -5.2, 5.2, roofY, 22, 'Rooftop Garden');

    // Low glass guardrail on Rooftop
    const rail = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.9, 0.1), this.mats.loftGlass);
    rail.position.set(0, roofY + 0.45, 5.05);
    this.group.add(rail);
    const rngRoof = mulberry32(888);
    this.buildSculptedTree(-5.4, roofY, -2.5, rngRoof, true, 0.68);
    this.buildBench(4.9, roofY, 2.0, Math.PI);

    // Rooftop Martial Arts Dojo (Tatami Sparring Mat + Lantern Torii Arch overlooking Harbor Bay)
    const dojoGroup = new THREE.Group();
    dojoGroup.position.set(0, roofY, 2.15);
    const matBorder = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 0.035, 3.8),
      this.mats.std({ color: '#1b2640', roughness: 0.88 })
    );
    matBorder.position.y = 0.018;
    matBorder.receiveShadow = true;
    const tatamiMat = this.mats.std({ color: '#c9c298', roughness: 0.92 });
    for (let tx = -1; tx <= 1; tx++) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.042, 3.46), tatamiMat);
      panel.position.set(tx * 1.62, 0.022, 0);
      panel.receiveShadow = true;
      dojoGroup.add(panel);
    }
    // Sparring ring chalk border + twin lantern dojo gate posts
    const ringMat = this.mats.std({
      color: '#f7d16c',
      emissive: '#c48a1c',
      emissiveIntensity: 0.45,
      roughness: 0.6,
    });
    const dojoRing = new THREE.Mesh(new THREE.RingGeometry(1.38, 1.46, 36), ringMat);
    dojoRing.rotation.x = -Math.PI / 2;
    dojoRing.position.set(0, 0.048, 0.45);
    dojoGroup.add(matBorder, dojoRing);

    const dojoLanternMat = this.mats.std({
      color: '#fff3cf',
      emissive: '#ffaa38',
      emissiveIntensity: 2.0,
      roughness: 0.35,
    });
    for (const sx of [-2.45, 2.45]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 3.1, 8), this.mats.woodDark);
      post.position.set(sx, 1.55, 1.78);
      post.castShadow = true;
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.24, 8), this.mats.obsidianRock);
      plinth.position.set(sx, 0.12, 1.78);
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), dojoLanternMat);
      lantern.scale.set(1.0, 1.3, 1.0);
      lantern.position.set(sx, 2.48, 1.55);
      dojoGroup.add(post, plinth, lantern);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.18, 0.22), this.mats.vermilion);
    lintel.position.set(0, 3.06, 1.78);
    lintel.castShadow = true;
    const dojoSign = new THREE.Mesh(
      new THREE.BoxGeometry(2.25, 0.58, 0.14),
      this.mats.createSignMaterial('SKY DOJO', '#171a26', '#ffe49e', '#f5a638')
    );
    dojoSign.position.set(0, 3.46, 1.78);
    dojoGroup.add(lintel, dojoSign);
    this.group.add(dojoGroup);
  }

  private buildSakuraBoulevard(): void {
    // Promenade extending East out over Harbor Bay (x: 22..72, z: 7.5..20.5, y: 0.15)
    const deck = new THREE.Mesh(new THREE.BoxGeometry(50, 0.9, 13), this.mats.cobblestone);
    deck.position.set(47, -0.3, 14);
    deck.receiveShadow = true;
    this.group.add(deck);
    this.addFloorZone(22, 72, 7.5, 20.5, 0.15, 4, 'Sakura Coastal Boulevard');

    // Curbstone edges + subtle timber railings leaving central walkway & waterfront views open
    for (const sz of [7.65, 20.35]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(50, 0.24, 0.35), this.mats.obsidianRock);
      curb.position.set(47, 0.22, sz);
      this.group.add(curb);
    }

    // 3 Crafted Japanese Waterfront Gateways along Boulevard
    for (const gx of [29, 44, 58.5]) {
      this.buildCraftedBoulevardGateway(gx, 0.15, 14);
    }

    // Viewing Pavilion at East pier head (x: 68.5, z: 14)
    const pavDeck = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.28, 7.6), this.mats.teakDeck);
    pavDeck.position.set(68.5, 0.29, 14);
    const pavRoof = new THREE.Mesh(new THREE.ConeGeometry(4.8, 1.8, 4), this.mats.vermilion);
    pavRoof.position.set(68.5, 4.1, 14);
    pavRoof.rotation.y = Math.PI / 4;
    pavRoof.castShadow = true;
    this.group.add(pavDeck, pavRoof);
    for (const dx of [-2.1, 2.1]) {
      for (const dz of [-3.0, 3.0]) {
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 8), this.mats.woodDark);
        pillar.position.set(68.5 + dx, 1.9, 14 + dz);
        pillar.castShadow = true;
        this.group.add(pillar);
      }
    }

    // 14 Varied Sculpted Sakura Trees flanking the Boulevard clearly outside gateway pillars
    const rng = mulberry32(4519);
    const sakuraCoords: [number, number][] = [
      [25.8, 8.3],
      [26.2, 19.6],
      [33.4, 9.0],
      [34.2, 18.9],
      [39.2, 9.3],
      [39.8, 18.7],
      [48.5, 9.1],
      [49.1, 18.8],
      [53.8, 9.2],
      [54.2, 18.6],
      [62.8, 9.0],
      [63.2, 19.0],
      [66.4, 9.4],
      [66.0, 18.6],
    ];
    for (const [sx, sz] of sakuraCoords) {
      this.buildSculptedTree(sx, 0.15, sz, rng, true, 0.98);
      // Fallen sakura petal drift nearby on cobbles
      for (let p = 0; p < 5; p++) {
        const petal = new THREE.Mesh(
          new THREE.CircleGeometry(0.28 + rng() * 0.34, 6),
          this.sakuraMats[Math.floor(rng() * this.sakuraMats.length)]
        );
        petal.rotation.x = -Math.PI / 2;
        petal.rotation.z = rng() * Math.PI * 2;
        petal.position.set(sx + (rng() - 0.5) * 3.2, 0.165, sz + (rng() - 0.5) * 2.8);
        this.group.add(petal);
      }
    }

    // Grounded Stone Toro Lanterns & Harbor Benches
    for (const [lx, lz] of [
      [36.5, 9.6],
      [36.5, 18.4],
      [51.5, 9.6],
      [51.5, 18.4],
    ]) {
      this.buildStoneToroLantern(lx, 0.15, lz);
    }
    this.buildBench(26.5, 0.15, 18.6, Math.PI);
    this.buildBench(41.5, 0.15, 9.4, 0);
    this.buildBench(55.8, 0.15, 18.6, Math.PI);
    this.buildDriftingSakuraPetals();
  }

  private buildErgonomicChair(): THREE.Group {
    const chair = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.34, 10), this.mats.darkMullion);
    stem.position.y = 0.22;
    chair.add(stem);

    const spokeGeo = new THREE.BoxGeometry(0.036, 0.03, 0.26);
    const wheelGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.026, 8);
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2;
      const spoke = new THREE.Mesh(spokeGeo, this.mats.darkMullion);
      spoke.position.set(Math.sin(ang) * 0.12, 0.06, Math.cos(ang) * 0.12);
      spoke.rotation.y = ang;
      const wheel = new THREE.Mesh(wheelGeo, this.mats.obsidianRock);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(Math.sin(ang) * 0.23, 0.026, Math.cos(ang) * 0.23);
      chair.add(spoke, wheel);
    }

    const seat = new THREE.Mesh(createRoundedBoxGeometry(0.48, 0.085, 0.46, 0.032), this.mats.tealFabric);
    seat.position.y = 0.43;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.045), this.mats.darkMullion);
    spine.position.set(0, 0.56, 0.23);
    spine.rotation.x = 0.14;
    const backrest = new THREE.Mesh(createRoundedBoxGeometry(0.44, 0.44, 0.075, 0.028), this.mats.tealFabric);
    backrest.position.set(0, 0.77, 0.24);
    backrest.rotation.x = 0.12;
    chair.add(seat, spine, backrest);

    for (const sx of [-0.26, 0.26]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.17, 0.04), this.mats.darkMullion);
      post.position.set(sx, 0.52, 0.02);
      const pad = new THREE.Mesh(createRoundedBoxGeometry(0.055, 0.032, 0.24, 0.012), this.mats.woodDark);
      pad.position.set(sx, 0.61, 0.01);
      chair.add(post, pad);
    }

    chair.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return chair;
  }

  private buildLoftBookshelf(x: number, loftY: number, z: number): void {
    const shelfGroup = new THREE.Group();
    shelfGroup.position.set(x, loftY, z);
    const width = 1.9;
    const height = 2.24;
    const depth = 0.46;

    const back = new THREE.Mesh(new THREE.BoxGeometry(width - 0.04, height - 0.04, 0.035), this.mats.teakDeck);
    back.position.set(0, height * 0.5, -depth * 0.5 + 0.02);
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.06, height, depth), this.mats.woodDark);
    sideL.position.set(-width * 0.5 + 0.03, height * 0.5, 0);
    const sideR = new THREE.Mesh(new THREE.BoxGeometry(0.06, height, depth), this.mats.woodDark);
    sideR.position.set(width * 0.5 - 0.03, height * 0.5, 0);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(width + 0.04, 0.06, depth + 0.04), this.mats.woodDark);
    topCap.position.set(0, height - 0.03, 0);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, depth - 0.02), this.mats.woodDark);
    plinth.position.set(0, 0.06, 0);
    shelfGroup.add(back, sideL, sideR, topCap, plinth);

    const shelfYs = [0.14, 0.62, 1.1, 1.58, 2.04];
    const shelfBoardGeo = new THREE.BoxGeometry(width - 0.12, 0.04, depth - 0.04);
    for (const sy of shelfYs) {
      const board = new THREE.Mesh(shelfBoardGeo, this.mats.woodDark);
      board.position.set(0, sy, 0.01);
      shelfGroup.add(board);
    }

    const bookMats = [
      this.mats.std({ color: '#c45d42', roughness: 0.72 }),
      this.mats.std({ color: '#2a6f7f', roughness: 0.7 }),
      this.mats.std({ color: '#d9a441', roughness: 0.68 }),
      this.mats.std({ color: '#c9788b', roughness: 0.72 }),
      this.mats.std({ color: '#e7dbc7', roughness: 0.76 }),
      this.mats.std({ color: '#5e8c61', roughness: 0.72 }),
      this.mats.std({ color: '#3a5a8c', roughness: 0.7 }),
      this.mats.std({ color: '#7f2f3b', roughness: 0.74 }),
    ];

    const rng = mulberry32(5051);
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      const floorY = shelfYs[sIdx] + 0.02;
      let cursorX = -width * 0.5 + 0.11;
      const limitX = width * 0.5 - 0.14;
      while (cursorX < limitX) {
        // Leave one small curated accent gap on shelves 2 & 3
        if ((sIdx === 1 && cursorX > 0.25 && cursorX < 0.52) || (sIdx === 2 && cursorX > -0.35 && cursorX < -0.05)) {
          const decor =
            sIdx === 1
              ? new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), this.mats.brass)
              : new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.19, 12), this.mats.warmTerracotta);
          decor.position.set(cursorX + 0.1, floorY + (sIdx === 1 ? 0.08 : 0.095), 0.04);
          shelfGroup.add(decor);
          cursorX += 0.28;
          continue;
        }
        const bw = 0.042 + rng() * 0.036;
        const bh = 0.22 + rng() * 0.13;
        const bd = 0.2 + rng() * 0.06;
        if (cursorX + bw > limitX) break;
        const book = new THREE.Mesh(
          new THREE.BoxGeometry(bw, bh, bd),
          bookMats[Math.floor(rng() * bookMats.length)]
        );
        book.position.set(cursorX + bw * 0.5, floorY + bh * 0.5, 0.05 - (0.26 - bd) * 0.4);
        shelfGroup.add(book);
        cursorX += bw + 0.008;
      }
    }

    shelfGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.group.add(shelfGroup);
    this.colliders.push({
      minX: x - width * 0.5,
      maxX: x + width * 0.5,
      minY: loftY,
      maxY: loftY + height,
      minZ: z - depth * 0.5,
      maxZ: z + depth * 0.5,
      climbable: false,
      label: 'Loft Bookshelf',
    });
    this.clickables.push({ kind: 'bookshelf', label: 'Studio Bookshelf', mesh: shelfGroup });
  }

  private buildLoftArtwork(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    style: 'harbor_sun' | 'sakura_torii'
  ): void {
    const artGroup = new THREE.Group();
    artGroup.position.set(x, y, z);
    artGroup.name = style;

    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), this.mats.woodDark);
    frame.castShadow = true;
    const brassTrim = new THREE.Mesh(new THREE.BoxGeometry(w - 0.07, h - 0.07, 0.058), this.mats.brass);
    const canvasMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.11, h - 0.11, 0.064),
      this.mats.createArtworkMaterial(style)
    );
    artGroup.add(frame, brassTrim, canvasMesh);
    this.group.add(artGroup);
    this.loftWallCutawayMeshes.push(artGroup);
  }

  private buildLoftDustMotes(loftY: number): void {
    const count = 110;
    const rng = mulberry32(7331);
    const positions = new Float32Array(count * 3);
    this.dustBasePositions = new Float32Array(count * 3);
    this.dustPhases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const px = -4.6 + rng() * 9.5;
      const py = loftY + 0.45 + rng() * 3.5;
      const pz = -4.2 + rng() * 8.4;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      this.dustBasePositions[i * 3] = px;
      this.dustBasePositions[i * 3 + 1] = py;
      this.dustBasePositions[i * 3 + 2] = pz;
      this.dustPhases[i] = rng() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: this.mats.createSoftParticleTexture(),
      color: '#ffe5a3',
      size: 0.085,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustMotes = new THREE.Points(geo, mat);
    this.group.add(this.dustMotes);
  }

  private buildDriftingSakuraPetals(): void {
    const count = 110;
    const rng = mulberry32(6190);
    const petalGeo = new THREE.CircleGeometry(0.068, 5);
    const petalMat = this.mats.std({
      color: '#ffffff',
      emissive: '#ffb2ce',
      emissiveIntensity: 0.35,
      roughness: 0.55,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });
    const inst = new THREE.InstancedMesh(petalGeo, petalMat, count);
    inst.frustumCulled = false;

    const palette = [
      new THREE.Color('#ffc2d7'),
      new THREE.Color('#ffd8e6'),
      new THREE.Color('#f7a8c5'),
      new THREE.Color('#ffe5ef'),
    ];
    for (let i = 0; i < count; i++) {
      this.sakuraPetals.push({
        baseX: 24 + rng() * 44,
        baseZ: 8.2 + rng() * 11.6,
        yOffset: rng() * 4.9,
        fallSpeed: 0.38 + rng() * 0.34,
        driftSpeed: 0.16 + rng() * 0.2,
        swayAmp: 0.45 + rng() * 0.55,
        phase: rng() * Math.PI * 2,
        rotSpeedX: 0.9 + rng() * 1.4,
        rotSpeedY: 0.7 + rng() * 1.3,
        rotSpeedZ: 0.8 + rng() * 1.2,
        scale: 0.8 + rng() * 0.55,
      });
      inst.setColorAt(i, palette[Math.floor(rng() * palette.length)]);
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.sakuraPetalMesh = inst;
    this.group.add(inst);
  }

  private buildArchipelagoIslands(): void {
    const rng = mulberry32(9901);

    // 1. Torii Sanctuary Island (58, -40)
    const toriiTerra = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 16, 1.4, 24), this.mats.islandGrass);
    toriiTerra.position.set(58, -0.25, -40);
    toriiTerra.receiveShadow = true;
    this.group.add(toriiTerra);
    this.islandCircles.push({ cx: 58, cz: -40, radius: 14.0, y: 0.45, name: 'Torii Sanctuary Island' });
    this.buildCraftedBoulevardGateway(58, 0.45, -40);
    this.buildStoneToroLantern(54, 0.45, -36);
    this.buildStoneToroLantern(62, 0.45, -36);
    for (const [dx, dz] of [
      [-6, -5],
      [6, -6],
      [-5, 6],
      [5, 5],
      [0, -9],
    ]) {
      this.buildSculptedTree(58 + dx, 0.45, -40 + dz, rng, true, 1.02);
    }

    // 2. Coral Atoll Lagoon (-38, -46)
    const coralTerra = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 17, 1.5, 24), this.mats.coralSand);
    coralTerra.position.set(-38, -0.35, -46);
    coralTerra.receiveShadow = true;
    this.group.add(coralTerra);
    this.islandCircles.push({ cx: -38, cz: -46, radius: 15.0, y: 0.4, name: 'Coral Atoll Lagoon' });
    // Curved coastal palms
    for (const [px, pz] of [
      [-43, -50],
      [-33, -49],
      [-44, -41],
      [-32, -41],
    ]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 4.4, 8), this.mats.woodDark);
      trunk.position.set(px, 2.5, pz);
      trunk.rotation.z = (rng() - 0.5) * 0.25;
      trunk.castShadow = true;
      this.group.add(trunk);
      for (let f = 0; f < 6; f++) {
        const frond = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.45), this.foliageMats[1]);
        const ang = (f / 6) * Math.PI * 2;
        frond.position.set(px + Math.cos(ang) * 0.9, 4.65, pz + Math.sin(ang) * 0.9);
        frond.rotation.y = -ang;
        frond.rotation.z = -0.35;
        frond.castShadow = true;
        this.group.add(frond);
      }
    }

    // 3. Windmill Meadow Isle (-60, 12)
    const windTerra = new THREE.Mesh(new THREE.CylinderGeometry(15.0, 18, 1.8, 24), this.mats.islandGrass);
    windTerra.position.set(-60, -0.35, 12);
    windTerra.receiveShadow = true;
    this.group.add(windTerra);
    this.islandCircles.push({ cx: -60, cz: 12, radius: 15.5, y: 0.55, name: 'Windmill Meadow Isle' });

    const millBody = this.addColliderBox(-60, 4.2, 8, 3.2, 7.5, 3.2, this.mats.wallPlaster, {
      label: 'Harbor Windmill',
      climbable: true,
    });
    const millCap = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.6, 8), this.mats.warmTerracotta);
    millCap.position.set(-60, 8.75, 8);
    this.group.add(millCap);
    this.windmillBlades = new THREE.Group();
    this.windmillBlades.position.set(-60, 6.8, 9.75);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.45, 4.2, 0.08), this.mats.teakDeck);
      blade.position.set(Math.cos((i * Math.PI) / 2) * 2.1, Math.sin((i * Math.PI) / 2) * 2.1, 0);
      blade.rotation.z = (i * Math.PI) / 2 + Math.PI / 2;
      this.windmillBlades.add(blade);
    }
    this.group.add(this.windmillBlades);
    void millBody;
    this.buildSculptedTree(-53, 0.55, 16, rng, false, 0.95);
    this.buildSculptedTree(-66, 0.55, 15, rng, false, 1.1);

    // 4. Solstice Sky-Spire (18, -74) + Circular Sky-Rail Ring
    const spireTerra = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 15, 1.7, 24), this.mats.obsidianRock);
    spireTerra.position.set(18, -0.35, -74);
    spireTerra.receiveShadow = true;
    this.group.add(spireTerra);
    this.islandCircles.push({ cx: 18, cz: -74, radius: 13.0, y: 0.5, name: 'Solstice Sky-Spire' });

    const spireTower = this.addColliderBox(18, 6.0, -74, 2.8, 11.0, 2.8, this.mats.obsidianRock, {
      label: 'Solstice Crystal Spire',
      climbable: true,
    });
    void spireTower;
    const alpineSnowMat = this.mats.std({
      color: '#edf5ff',
      roughness: 0.72,
      metalness: 0.04,
      emissive: '#4d7aa6',
      emissiveIntensity: 0.14,
    });
    // Sculpted frosted buttress fins framing Solstice Sky-Spire
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const fin = new THREE.Mesh(new THREE.ConeGeometry(1.55, 7.2, 5), this.mats.obsidianRock);
      fin.position.set(18 + Math.cos(ang) * 2.15, 3.6, -74 + Math.sin(ang) * 2.15);
      fin.rotation.y = ang;
      fin.castShadow = true;
      const finSnow = new THREE.Mesh(new THREE.ConeGeometry(0.92, 2.8, 5), alpineSnowMat);
      finSnow.position.set(18 + Math.cos(ang) * 2.15, 5.95, -74 + Math.sin(ang) * 2.15);
      finSnow.rotation.y = ang;
      this.group.add(fin, finSnow);
    }
    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.85, 0),
      this.mats.std({ color: '#8ad8ff', emissive: '#3ea8ff', emissiveIntensity: 2.2, roughness: 0.14 })
    );
    crystal.position.set(18, 13.4, -74);
    this.spireCrystal = crystal;
    const spireHalo = new THREE.Mesh(
      new THREE.TorusGeometry(2.85, 0.08, 8, 36),
      this.mats.std({ color: '#9cf6ff', emissive: '#38c8ff', emissiveIntensity: 1.9, roughness: 0.2 })
    );
    spireHalo.position.set(18, 13.4, -74);
    spireHalo.rotation.x = Math.PI * 0.38;
    this.spireHalo = spireHalo;
    this.group.add(crystal, spireHalo);

    // Glowing Circular Sky-Rail Orbit Track
    const railRing = new THREE.Mesh(
      new THREE.TorusGeometry(this.skyRailRadius, 0.14, 10, 64),
      this.mats.std({ color: '#78f5ff', emissive: '#22c7ff', emissiveIntensity: 1.8, roughness: 0.2 })
    );
    railRing.rotation.x = Math.PI / 2;
    railRing.position.copy(this.skyRailCenter);
    this.group.add(railRing);

    // 5. Obsidian Mountain Boss Cavern (-32, 52)
    const dungTerra = new THREE.Mesh(new THREE.CylinderGeometry(18, 21.5, 1.2, 28), this.mats.obsidianRock);
    dungTerra.position.set(-32, -0.35, 52);
    dungTerra.receiveShadow = true;
    this.group.add(dungTerra);
    this.islandCircles.push({ cx: -32, cz: 52, radius: 18.2, y: 0.25, name: 'Obsidian Cavern' });

    // Glowing volcanic rune ring etched around the Obsidian Boss Arena floor
    const arenaRuneMat = this.mats.std({
      color: '#ff5d70',
      emissive: '#f22c44',
      emissiveIntensity: 2.0,
      roughness: 0.3,
    });
    const arenaRing = new THREE.Mesh(new THREE.TorusGeometry(11.8, 0.09, 6, 48), arenaRuneMat);
    arenaRing.rotation.x = Math.PI / 2;
    arenaRing.position.set(-32, 0.29, 52);
    this.group.add(arenaRing);

    // Carved Obsidian Rune Monoliths (stepped plinths, tapered basalt spires, twin rune collars & floating crystals)
    const crimsonCrystalMat = this.mats.std({
      color: '#ff7084',
      emissive: '#ff2344',
      emissiveIntensity: 2.35,
      roughness: 0.16,
    });
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const px = -32 + Math.cos(ang) * 14.5;
      const pz = 52 + Math.sin(ang) * 14.5;
      // Preserve exact climbable collider volume while rendering sculpted stone architecture
      this.colliders.push({
        minX: px - 0.9,
        maxX: px + 0.9,
        minY: 0.2,
        maxY: 6.2,
        minZ: pz - 0.9,
        maxZ: pz + 0.9,
        climbable: true,
        label: 'Obsidian Rune Monolith',
      });

      const mono = new THREE.Group();
      mono.position.set(px, 0.25, pz);
      mono.rotation.y = ang;

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.48, 0.65, 8), this.mats.obsidianRock);
      plinth.position.y = 0.32;
      plinth.castShadow = true;
      plinth.receiveShadow = true;

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 1.02, 5.1, 6), this.mats.obsidianRock);
      shaft.position.y = 3.15;
      shaft.castShadow = true;
      shaft.receiveShadow = true;

      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.72, 0.42, 6), this.mats.obsidianRock);
      crown.position.y = 5.75;

      const runeLow = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.065, 6, 6), arenaRuneMat);
      runeLow.rotation.x = Math.PI / 2;
      runeLow.position.y = 2.05;

      const runeHigh = new THREE.Mesh(new THREE.TorusGeometry(0.79, 0.075, 6, 6), arenaRuneMat);
      runeHigh.rotation.x = Math.PI / 2;
      runeHigh.position.y = 4.65;

      const capCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 0), crimsonCrystalMat);
      capCrystal.position.y = 6.75;
      capCrystal.scale.set(0.78, 1.45, 0.78);
      this.obsidianCaps.push(capCrystal);

      const snowRim = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.98, 0.16, 6), alpineSnowMat);
      snowRim.position.y = 6.02;

      mono.add(plinth, shaft, crown, runeLow, runeHigh, capCrystal, snowRim);
      this.group.add(mono);
    }

    // Sculpted Multi-Tiered Jagged Snow-Capped Obsidian Mountain Massif (microclimate snow zone!)
    const magmaVeinMat = this.mats.std({
      color: '#ff6e3a',
      emissive: '#ff3318',
      emissiveIntensity: 1.9,
      roughness: 0.35,
    });
    const sculptJaggedCrag = (
      radius: number,
      height: number,
      radialSegs: number,
      heightSegs: number,
      seed: number
    ): THREE.BufferGeometry => {
      const geo = new THREE.ConeGeometry(radius, height, radialSegs, heightSegs, false);
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let vi = 0; vi < pos.count; vi++) {
        const vx = pos.getX(vi);
        const vy = pos.getY(vi);
        const vz = pos.getZ(vi);
        const normH = (vy + height * 0.5) / Math.max(0.01, height);
        const ang = Math.atan2(vz, vx);
        // Faceted ridges & jagged terraced cliffs (pinning base and apex cleanly)
        const ridge =
          Math.sin(ang * 3.0 + seed) * 0.18 +
          Math.cos(ang * 5.0 - seed * 1.7 + normH * 3.8) * 0.12 +
          Math.sin(normH * 9.0 + seed) * 0.06;
        const amp = Math.sin(normH * Math.PI) * 0.85 + (1 - normH) * 0.18;
        const scale = 1.0 + ridge * amp;
        pos.setXYZ(vi, vx * scale, vy, vz * scale);
      }
      geo.computeVertexNormals();
      return geo;
    };

    const peakDefs: Array<[number, number, number, number, number]> = [
      [-16.5, 13.5, 8.2, 16.5, 1.1],
      [14.5, 15.0, 7.4, 14.2, 2.4],
      [-2.0, 19.5, 10.2, 22.0, 3.7],
      [-19.5, -2.5, 6.8, 12.2, 4.9],
      [18.2, 1.5, 6.4, 11.4, 6.2],
    ];
    for (const [dx, dz, rad, h, seed] of peakDefs) {
      const mtnGroup = new THREE.Group();
      mtnGroup.position.set(-32 + dx, -0.45, 52 + dz);

      // Main jagged volcanic massif
      const rockGeo = sculptJaggedCrag(rad, h, 9, 5, seed);
      const rockPeak = new THREE.Mesh(rockGeo, this.mats.obsidianRock);
      rockPeak.position.y = h * 0.5;
      rockPeak.castShadow = true;
      rockPeak.receiveShadow = true;
      mtnGroup.add(rockPeak);

      // Asymmetric jagged snow mantle draped over the upper peak (no flat smooth cone!)
      const snowGeo = sculptJaggedCrag(rad * 0.56, h * 0.45, 9, 4, seed + 0.35);
      const snowCap = new THREE.Mesh(snowGeo, alpineSnowMat);
      snowCap.position.y = h * 0.785;
      snowCap.scale.set(1.04, 1.02, 1.04);
      mtnGroup.add(snowCap);

      // 2 Flanking basalt shoulder crags + snowy ledges for rich anime silhouette
      for (let s = 0; s < 2; s++) {
        const sAng = seed * 1.4 + s * 2.35;
        const sRad = rad * (0.48 + s * 0.08);
        const sH = h * (0.54 - s * 0.1);
        const subRock = new THREE.Mesh(
          sculptJaggedCrag(sRad, sH, 7, 3, seed + s * 2.1),
          this.mats.obsidianRock
        );
        subRock.position.set(Math.cos(sAng) * rad * 0.48, sH * 0.46, Math.sin(sAng) * rad * 0.48);
        subRock.castShadow = true;
        const subSnow = new THREE.Mesh(
          sculptJaggedCrag(sRad * 0.54, sH * 0.38, 7, 2, seed + s * 2.4),
          alpineSnowMat
        );
        subSnow.position.set(subRock.position.x, sH * 0.76, subRock.position.z);
        mtnGroup.add(subRock, subSnow);
      }

      // Subtle glowing volcanic fissure vein near base
      const fissure = new THREE.Mesh(new THREE.BoxGeometry(0.28, h * 0.24, rad * 0.32), magmaVeinMat);
      fissure.position.set(Math.cos(seed) * rad * 0.32, h * 0.14, -rad * 0.55);
      fissure.rotation.z = (seed % 2 > 1 ? 1 : -1) * 0.22;
      mtnGroup.add(fissure);

      this.group.add(mtnGroup);
    }

    // Layered frosted snowdrifts + volcanic boulders along the mountain rim
    for (let i = 0; i < 10; i++) {
      const ang = 0.2 + (i / 10) * Math.PI * 1.6;
      const sx = -32 + Math.cos(ang) * (15.2 + (i % 3) * 1.3);
      const sz = 52 + Math.sin(ang) * (15.2 + (i % 3) * 1.3);
      const drift = new THREE.Mesh(new THREE.CylinderGeometry(1.2 + (i % 3) * 0.45, 2.35, 0.32, 9), alpineSnowMat);
      drift.position.set(sx, 0.32, sz);
      drift.scale.set(1.25, 1.0, 0.85);
      drift.rotation.y = ang;
      drift.receiveShadow = true;
      this.group.add(drift);
    }

    // Rising glowing crimson/amber volcanic embers contrasting with cool alpine snowflakes
    const emberCount = 36;
    const emberGeo = new THREE.OctahedronGeometry(0.085, 0);
    const emberMat = new THREE.MeshBasicMaterial({
      color: '#ff7b4a',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, emberCount);
    this.emberMesh.frustumCulled = false;
    for (let i = 0; i < emberCount; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = 6 + rng() * 13;
      this.embers.push({
        baseX: -32 + Math.cos(ang) * dist,
        baseZ: 52 + Math.sin(ang) * dist,
        yOffset: rng() * 9.5,
        riseSpeed: 0.65 + rng() * 0.85,
        swayAmp: 0.35 + rng() * 0.55,
        phase: rng() * Math.PI * 2,
        scale: 0.6 + rng() * 0.85,
      });
    }
    this.group.add(this.emberMesh);
  }

  private buildWaystonesAndShards(): void {
    const wsDefs: Array<[string, string, [number, number, number]]> = [
      ['ws_harbor', 'Harbor Street Plaza', [4.8, 0.05, 11.2]],
      ['ws_sakura', 'Sakura Coastal Boulevard', [41.0, 0.15, 14.0]],
      ['ws_torii', 'Torii Sanctuary Island', [58.0, 0.45, -35.0]],
      ['ws_coral', 'Coral Atoll Lagoon', [-38.0, 0.4, -42.0]],
      ['ws_windmill', 'Windmill Meadow Isle', [-58.0, 0.55, 15.0]],
      ['ws_spire', 'Solstice Sky-Spire', [18.0, 0.5, -66.0]],
    ];

    for (const [id, name, pos] of wsDefs) {
      const g = new THREE.Group();
      g.position.set(pos[0], pos[1], pos[2]);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.72, 0.4, 6), this.mats.obsidianRock);
      base.position.y = 0.2;
      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.42, 0),
        this.mats.std({ color: '#58ffe8', emissive: '#22d4c2', emissiveIntensity: 2.0 })
      );
      crystal.position.y = 1.45;
      g.add(base, crystal);
      this.group.add(g);
      this.waystones.push({ id, name, position: pos, discovered: id === 'ws_harbor', mesh: g });
    }

    const shardCoords: [number, number, number][] = [
      [0, 18.6, 1.5], // Rooftop shard
      [14.0, 1.2, 2.0], // North Park
      [34.0, 1.2, 14.0], // Sakura Blvd 1
      [52.0, 1.2, 14.0], // Sakura Blvd 2
      [68.5, 1.2, 14.0], // Boulevard Pavilion
      [58.0, 1.4, -40.0], // Torii Island
      [-38.0, 1.3, -46.0], // Coral Atoll
      [-60.0, 1.5, 12.0], // Windmill Isle
      [18.0, 4.9, -62.5], // Solstice Sky-Rail Shard
      [-24.0, 1.2, 46.0], // Obsidian Cavern Entry
    ];

    const shardGeo = new THREE.OctahedronGeometry(0.35, 0);
    shardCoords.forEach((pos, idx) => {
      const mat = this.mats.std({
        color: '#6af5ff',
        emissive: '#30c7ff',
        emissiveIntensity: 2.2,
        roughness: 0.15,
      });
      const mesh = new THREE.Mesh(shardGeo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      this.group.add(mesh);
      this.shards.push({ id: `shard_${idx}`, position: pos, collected: false, mesh });
    });
  }

  private buildTownsfolkNpcs(): void {
    interface NpcStyleDef {
      name: string;
      role: string;
      perk: string;
      coatHex: string;
      hairHex: string;
      accentHex: string;
      hairStyle: 'bob' | 'beret' | 'ponytail' | 'sailor' | 'leaf_wavy' | 'goggles';
      hx: number;
      hz: number;
    }

    const npcDefs: NpcStyleDef[] = [
      {
        name: 'Mira',
        role: 'Barista',
        perk: 'Mira HP Regen',
        coatHex: '#c8484c',
        hairHex: '#2f2233',
        accentHex: '#f5ead6',
        hairStyle: 'bob',
        hx: 4.4,
        hz: 4.8,
      },
      {
        name: 'Theo',
        role: 'Harbor Artist',
        perk: 'Theo +25%✦',
        coatHex: '#d48d36',
        hairHex: '#3c2a1e',
        accentHex: '#a82c3e',
        hairStyle: 'beret',
        hx: 11.8,
        hz: 0.2,
      },
      {
        name: 'June',
        role: 'City Courier',
        perk: 'June Combo+',
        coatHex: '#8d56cc',
        hairHex: '#1b2038',
        accentHex: '#5ef2e6',
        hairStyle: 'ponytail',
        hx: -3.5,
        hz: 8.2,
      },
      {
        name: 'Rocco',
        role: 'Sailor',
        perk: 'Rocco Board+',
        coatHex: '#297db5',
        hairHex: '#4f3524',
        accentHex: '#eef5ff',
        hairStyle: 'sailor',
        hx: 24.5,
        hz: 13.4,
      },
      {
        name: 'Ivy',
        role: 'Botanist',
        perk: 'Ivy Vortex+',
        coatHex: '#439c5d',
        hairHex: '#63372c',
        accentHex: '#88f274',
        hairStyle: 'leaf_wavy',
        hx: 14.2,
        hz: -5.8,
      },
      {
        name: 'Spark',
        role: 'Tech Tinkerer',
        perk: 'Spark -20% CD',
        coatHex: '#d9ad2b',
        hairHex: '#283654',
        accentHex: '#4cf7ff',
        hairStyle: 'goggles',
        hx: -2.8,
        hz: 12.2,
      },
    ];

    const skinMat = this.mats.std({ color: '#f6d6c1', roughness: 0.62 });
    const eyeMat = this.mats.std({ color: '#1b1d28', roughness: 0.25 });
    const trouserMat = this.mats.std({ color: '#1e2230', roughness: 0.68 });
    const bootMat = this.mats.std({ color: '#14151c', roughness: 0.45 });

    for (let i = 0; i < npcDefs.length; i++) {
      const def = npcDefs[i];
      const { name, role, perk, coatHex, hairHex, accentHex, hairStyle, hx, hz } = def;
      const g = new THREE.Group();
      const y = this.getGroundHeight(hx, hz, 0.5);
      g.position.set(hx, y, hz);

      const coatMat = this.mats.std({ color: coatHex, roughness: 0.56 });
      const hairMat = this.mats.std({ color: hairHex, roughness: 0.48 });
      const accentMat = this.mats.std({ color: accentHex, roughness: 0.44 });

      // 0. Separated Articulated Legs + Boots
      const legsGroup = new THREE.Group();
      const makeLeg = (sx: number) => {
        const pivot = new THREE.Group();
        pivot.position.set(sx * 0.085, 0.72, 0);
        const legMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.056, 0.54, 10), trouserMat);
        legMesh.position.y = -0.27;
        const bootMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.068, 0.18, 10), bootMat);
        bootMesh.position.set(0, -0.63, 0.015);
        pivot.add(legMesh, bootMesh);
        return pivot;
      };
      const lLeg = makeLeg(-1);
      const rLeg = makeLeg(1);
      legsGroup.add(lLeg, rLeg);

      // 1. Tailored Stylized Torso, Collar/Belt & Swinging Arms
      const torsoGroup = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.135, 0.50, 12), coatMat);
      torso.position.y = 0.99;
      torso.scale.set(1.06, 1.0, 0.78);
      const coatHem = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.20, 0.22, 12), accentMat);
      coatHem.position.y = 0.74;
      coatHem.scale.set(1.05, 1.0, 0.80);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.036, 8, 16), accentMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 1.24;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.12, 8), skinMat);
      neck.position.y = 1.29;
      torsoGroup.add(torso, coatHem, collar, neck);

      const makeArm = (sx: number) => {
        const pivot = new THREE.Group();
        pivot.position.set(sx * 0.195, 1.19, 0);
        const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.044, 0.36, 9), coatMat);
        sleeve.position.y = -0.18;
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 9, 9), skinMat);
        hand.position.y = -0.39;
        pivot.add(sleeve, hand);
        pivot.rotation.z = sx * 0.10;
        return pivot;
      };
      const lArm = makeArm(-1);
      const rArm = makeArm(1);
      torsoGroup.add(lArm, rArm);

      // 2. Expressive Head + Distinct Hair Silhouette & Accessories
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 1.48, 0.01);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 14), skinMat);
      head.scale.set(1.0, 1.04, 0.96);
      headGroup.add(head);

      // Subtle anime eyes looking along +Z forward
      for (const ex of [-0.055, 0.055]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 8), eyeMat);
        eye.position.set(ex, -0.005, 0.138);
        eye.scale.set(0.85, 1.28, 0.55);
        headGroup.add(eye);
      }

      const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.166, 14, 12), hairMat);
      hairCap.position.set(0, 0.032, -0.018);
      hairCap.scale.set(1.04, 1.0, 1.04);
      headGroup.add(hairCap);

      if (hairStyle === 'bob' || hairStyle === 'leaf_wavy') {
        for (const sx of [-1, 1]) {
          const lock = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.064, 0.24, 8), hairMat);
          lock.position.set(sx * 0.128, -0.07, -0.02);
          lock.rotation.z = sx * 0.12;
          headGroup.add(lock);
        }
        const backDrape = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.26, 10), hairMat);
        backDrape.position.set(0, -0.08, -0.08);
        headGroup.add(backDrape);
        if (hairStyle === 'leaf_wavy') {
          const leafPin = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), accentMat);
          leafPin.position.set(0.12, 0.13, 0.05);
          leafPin.scale.set(1.2, 0.5, 0.8);
          headGroup.add(leafPin);
        }
      } else if (hairStyle === 'ponytail') {
        const tail = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.34, 9), hairMat);
        tail.position.set(0, -0.04, -0.19);
        tail.rotation.x = -2.65;
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.014, 6, 12), accentMat);
        band.position.set(0, 0.09, -0.15);
        headGroup.add(tail, band);
      } else if (hairStyle === 'beret') {
        const beret = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.13, 0.07, 14), accentMat);
        beret.position.set(-0.02, 0.145, -0.02);
        beret.rotation.z = 0.24;
        headGroup.add(beret);
      } else if (hairStyle === 'sailor') {
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.08, 14), accentMat);
        cap.position.set(0, 0.14, 0);
        const brim = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 16), coatMat);
        brim.rotation.x = Math.PI / 2;
        brim.position.set(0, 0.11, 0.01);
        headGroup.add(cap, brim);
      } else if (hairStyle === 'goggles') {
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.164, 0.018, 6, 18), coatMat);
        strap.rotation.x = Math.PI / 2;
        strap.position.set(0, 0.10, -0.01);
        headGroup.add(strap);
        for (const gx of [-0.06, 0.06]) {
          const lens = new THREE.Mesh(
            new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10),
            this.mats.std({ color: '#86f9ff', emissive: '#3ef2ff', emissiveIntensity: 1.3 })
          );
          lens.rotation.x = Math.PI / 2;
          lens.position.set(gx, 0.105, 0.148);
          headGroup.add(lens);
        }
      }

      // 3. Sleek Translucent Crystal Marker (kept strictly at children[3] for KaijuEventController compatibility)
      const diamond = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.075, 0),
        this.mats.std({
          color: '#58ffe8',
          emissive: '#3be3cf',
          emissiveIntensity: 1.1,
          transparent: true,
          opacity: 0.78,
          roughness: 0.18,
        })
      );
      diamond.scale.set(0.76, 1.32, 0.76);
      diamond.position.y = 1.98;

      g.add(legsGroup, torsoGroup, headGroup, diamond);
      g.userData = { marker: diamond, lLeg, rLeg, lArm, rArm };
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o !== diamond) o.castShadow = true;
      });
      this.group.add(g);
      this.clickables.push({ kind: 'civilian', label: `${name} (${role})`, mesh: g });
      this.npcs.push({
        name,
        role,
        perk,
        position: [hx, y, hz],
        group: g,
        homeX: hx,
        homeZ: hz,
        phase: i * 1.4,
      });
    }
  }

  public isOpenWater(x: number, z: number): boolean {
    for (const f of this.floorZones) {
      if (f.y < 2.0 && x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ) {
        return false;
      }
    }
    for (const c of this.islandCircles) {
      if (Math.hypot(x - c.cx, z - c.cz) <= c.radius) {
        return false;
      }
    }
    return true;
  }

  public getGroundHeight(x: number, z: number, currentY: number): number {
    let bestY = -0.35; // Open-ocean surface level
    let bestScore = -Infinity;

    for (const f of this.floorZones) {
      if (x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ) {
        // Support standing under overhead decks (loft / roof) without snapping upward accidentally
        if (f.y <= currentY + 1.1) {
          const score = f.priority + f.y * 0.1;
          if (score > bestScore) {
            bestScore = score;
            bestY = f.y;
          }
        }
      }
    }

    for (const isl of this.islandCircles) {
      if (Math.hypot(x - isl.cx, z - isl.cz) <= isl.radius && isl.y <= currentY + 1.2) {
        if (isl.y > bestY) {
          bestY = isl.y;
        }
      }
    }

    return bestY;
  }

  public raycastWall(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): WallHit | null {
    const ndir = dir.clone().normalize();
    let bestT = maxDist;
    let bestHit: WallHit | null = null;

    for (const box of this.colliders) {
      if (!box.climbable) continue;
      // Slab intersection on X, Y, Z
      const invX = Math.abs(ndir.x) > 1e-5 ? 1 / ndir.x : 1e8;
      const invY = Math.abs(ndir.y) > 1e-5 ? 1 / ndir.y : 1e8;
      const invZ = Math.abs(ndir.z) > 1e-5 ? 1 / ndir.z : 1e8;

      const t1 = (box.minX - origin.x) * invX;
      const t2 = (box.maxX - origin.x) * invX;
      const t3 = (box.minY - origin.y) * invY;
      const t4 = (box.maxY - origin.y) * invY;
      const t5 = (box.minZ - origin.z) * invZ;
      const t6 = (box.maxZ - origin.z) * invZ;

      const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
      const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));

      if (tmax < 0 || tmin > tmax || tmin < 0.01 || tmin >= bestT) continue;

      const pt = origin.clone().addScaledVector(ndir, tmin);
      const normal = new THREE.Vector3();
      const eps = 0.05;
      if (Math.abs(pt.x - box.minX) < eps) normal.set(-1, 0, 0);
      else if (Math.abs(pt.x - box.maxX) < eps) normal.set(1, 0, 0);
      else if (Math.abs(pt.z - box.minZ) < eps) normal.set(0, 0, -1);
      else if (Math.abs(pt.z - box.maxZ) < eps) normal.set(0, 0, 1);
      else continue;

      bestT = tmin;
      bestHit = { point: pt, normal, distance: tmin, maxTopY: box.maxY };
    }

    return bestHit;
  }

  public resolveHorizontal(x: number, y: number, z: number, radius: number): [number, number] {
    let rx = x;
    let rz = z;
    for (const b of this.colliders) {
      if (y + 1.5 <= b.minY || y >= b.maxY - 0.15) continue;
      const cx = Math.max(b.minX, Math.min(rx, b.maxX));
      const cz = Math.max(b.minZ, Math.min(rz, b.maxZ));
      const dx = rx - cx;
      const dz = rz - cz;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        if (distSq > 1e-6) {
          const d = Math.sqrt(distSq);
          const push = radius - d;
          rx += (dx / d) * push;
          rz += (dz / d) * push;
        } else {
          const left = Math.abs(rx - b.minX);
          const right = Math.abs(b.maxX - rx);
          const front = Math.abs(rz - b.minZ);
          const back = Math.abs(b.maxZ - rz);
          const m = Math.min(left, right, front, back);
          if (m === left) rx = b.minX - radius;
          else if (m === right) rx = b.maxX + radius;
          else if (m === front) rz = b.minZ - radius;
          else rz = b.maxZ + radius;
        }
      }
    }
    return [rx, rz];
  }

  public getDistrictName(x: number, z: number, y: number): string {
    if (y >= 17.0 && Math.abs(x) <= 8 && Math.abs(z) <= 6) return 'Rooftop Garden';
    if (y >= 11.5 && Math.abs(x) <= 6.2 && Math.abs(z) <= 5.5) return 'Floor 5 Loft';
    for (const isl of this.islandCircles) {
      if (Math.hypot(x - isl.cx, z - isl.cz) <= isl.radius + 2.0) return isl.name;
    }
    if (x >= 22 && z >= 6 && z <= 22) return 'Sakura Coastal Boulevard';
    if (x >= -25 && x <= 22 && z >= -19 && z <= 29) {
      if (x < -4.5) return 'Midtown North Alley';
      if (x > 5.0 && z < 10.0) return 'North Park Plaza';
      return 'Harbor Downtown';
    }
    return 'Open Harbor Bay';
  }

  public update(elapsed: number, camDistFromLoftCenter: number): void {
    if (this.turntableRecord) this.turntableRecord.rotation.y = elapsed * 1.9;
    if (this.windmillBlades) this.windmillBlades.rotation.z = elapsed * 0.72;
    if (this.spireCrystal) {
      this.spireCrystal.rotation.y = elapsed * 0.85;
      this.spireCrystal.position.y = 13.4 + Math.sin(elapsed * 1.6) * 0.28;
    }
    if (this.spireHalo) {
      this.spireHalo.rotation.z = elapsed * 0.65;
      this.spireHalo.rotation.y = elapsed * 0.42;
    }
    for (let i = 0; i < this.obsidianCaps.length; i++) {
      const cap = this.obsidianCaps[i];
      cap.rotation.y = elapsed * 1.35 + i * 1.05;
      cap.position.y = 6.75 + Math.sin(elapsed * 2.1 + i) * 0.16;
    }
    for (const l of this.swayingLanterns) {
      l.group.rotation.z = Math.sin(elapsed * 1.65 + l.phase) * 0.075;
      l.group.rotation.x = Math.cos(elapsed * 1.3 + l.phase) * 0.045;
    }
    for (const b of this.bobbingBuoys) {
      b.group.position.y = b.baseY + Math.sin(elapsed * 1.85 + b.phase) * 0.16;
      b.group.rotation.z = Math.sin(elapsed * 1.45 + b.phase) * 0.11;
      b.group.rotation.x = Math.cos(elapsed * 1.2 + b.phase) * 0.08;
    }
    if (this.emberMesh) {
      for (let i = 0; i < this.embers.length; i++) {
        const e = this.embers[i];
        const cycle = (elapsed * e.riseSpeed + e.yOffset) % 9.5;
        const py = 0.45 + cycle;
        const fade = Math.sin((cycle / 9.5) * Math.PI);
        const s = e.scale * Math.max(0.08, fade);
        this.petalDummy.position.set(
          e.baseX + Math.sin(elapsed * 1.1 + e.phase) * e.swayAmp,
          py,
          e.baseZ + Math.cos(elapsed * 0.9 + e.phase) * e.swayAmp
        );
        this.petalDummy.rotation.set(elapsed * 1.5 + e.phase, elapsed * 2.1, 0);
        this.petalDummy.scale.setScalar(s);
        this.petalDummy.updateMatrix();
        this.emberMesh.setMatrixAt(i, this.petalDummy.matrix);
      }
      this.emberMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.candleFlame) {
      this.candleFlame.intensity = 1.2 + Math.sin(elapsed * 9.5) * 0.25 + Math.cos(elapsed * 14.3) * 0.15;
    }

    // Dynamic loft cutaway when camera zooms outside the studio walls
    const showWalls = camDistFromLoftCenter < 11.5;
    for (const w of this.loftWallCutawayMeshes) {
      w.visible = showWalls;
    }

    // Gentle breeze sway on sculpted tree canopies
    for (const c of this.swayingCanopies) {
      const gust = Math.sin(elapsed * 1.15 + c.phase) * 0.65 + Math.sin(elapsed * 2.35 + c.phase * 1.7) * 0.35;
      c.group.rotation.z = c.amp * gust;
      c.group.rotation.x = c.amp * 0.7 * Math.cos(elapsed * 0.95 + c.phase);
    }

    // Gently drifting golden sunlit dust motes inside the loft
    if (this.dustMotes && this.dustBasePositions && this.dustPhases) {
      const attr = this.dustMotes.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.dustPhases.length; i++) {
        const ph = this.dustPhases[i];
        const i3 = i * 3;
        arr[i3] = this.dustBasePositions[i3] + Math.sin(elapsed * 0.32 + ph) * 0.22;
        arr[i3 + 1] = this.dustBasePositions[i3 + 1] + Math.sin(elapsed * 0.45 + ph * 1.4) * 0.16;
        arr[i3 + 2] = this.dustBasePositions[i3 + 2] + Math.cos(elapsed * 0.28 + ph * 0.8) * 0.22;
      }
      attr.needsUpdate = true;
    }

    // Drifting falling pink sakura petals over Sakura Coastal Boulevard
    if (this.sakuraPetalMesh) {
      for (let i = 0; i < this.sakuraPetals.length; i++) {
        const p = this.sakuraPetals[i];
        const cycle = (elapsed * p.fallSpeed + p.yOffset) % 4.9;
        const py = 5.12 - cycle;
        const px =
          p.baseX +
          Math.sin(elapsed * 0.9 + p.phase) * p.swayAmp +
          (cycle - 2.4) * p.driftSpeed * 1.6;
        const pz = p.baseZ + Math.cos(elapsed * 0.75 + p.phase * 1.3) * p.swayAmp;
        this.petalDummy.position.set(px, py, pz);
        this.petalDummy.rotation.set(
          elapsed * p.rotSpeedX + p.phase,
          elapsed * p.rotSpeedY + p.phase,
          elapsed * p.rotSpeedZ
        );
        this.petalDummy.scale.set(p.scale * 1.3, p.scale * 0.85, p.scale);
        this.petalDummy.updateMatrix();
        this.sakuraPetalMesh.setMatrixAt(i, this.petalDummy.matrix);
      }
      this.sakuraPetalMesh.instanceMatrix.needsUpdate = true;
    }

    // Gentle hover bob on uncollected shards & waystone crystals
    for (let i = 0; i < this.shards.length; i++) {
      const sh = this.shards[i];
      if (!sh.collected && sh.mesh) {
        sh.mesh.rotation.y = elapsed * 1.8 + i;
        sh.mesh.position.y = sh.position[1] + Math.sin(elapsed * 2.4 + i) * 0.14;
      }
    }
    for (let i = 0; i < this.waystones.length; i++) {
      const ws = this.waystones[i];
      const crystal = ws.mesh?.children[1];
      if (crystal) {
        crystal.rotation.y = elapsed * 1.2 + i;
        crystal.position.y = 1.45 + Math.sin(elapsed * 2.0 + i) * 0.1;
      }
    }

    // Walk-stride + idle animation for 6 Townsfolk NPCs (paused position drive when Kaiju evacuation AI takes control)
    for (const npc of this.npcs) {
      const parts = npc.group.userData as {
        marker?: THREE.Object3D;
        lLeg?: THREE.Object3D;
        rLeg?: THREE.Object3D;
        lArm?: THREE.Object3D;
        rArm?: THREE.Object3D;
      };
      const diamond = parts?.marker ?? npc.group.children[3];
      const swingRate = npc.evacuating ? 9.5 : 3.2;
      const swingAmp = npc.evacuating ? 0.45 : 0.24;
      const swing = Math.sin(elapsed * swingRate + npc.phase) * swingAmp;
      if (parts?.lLeg && parts?.rLeg && parts?.lArm && parts?.rArm) {
        parts.lLeg.rotation.x = swing;
        parts.rLeg.rotation.x = -swing;
        parts.lArm.rotation.x = -swing * 0.85;
        parts.rArm.rotation.x = swing * 0.85;
      }
      if (npc.evacuating) {
        if (diamond) diamond.rotation.y = elapsed * 5.0 + npc.phase;
        continue;
      }
      const t = elapsed * 0.55 + npc.phase;
      const nx = npc.homeX + Math.sin(t) * 1.6;
      const nz = npc.homeZ + Math.cos(t * 0.7) * 1.3;
      const ny = this.getGroundHeight(nx, nz, npc.position[1]);
      const dx = nx - npc.group.position.x;
      const dz = nz - npc.group.position.z;
      npc.group.position.set(nx, ny, nz);
      if (Math.hypot(dx, dz) > 0.0005) {
        npc.group.rotation.y = Math.atan2(dx, dz);
      }
      if (diamond) diamond.rotation.y = elapsed * 2.2 + npc.phase;
    }
  }
}
