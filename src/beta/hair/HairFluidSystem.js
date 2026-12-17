import * as THREE from 'three';
import { loadHairGroom } from './HairGroomLoader.js';
import { HairFluidSolver } from './HairFluidSolver.js';
import { createHairStrandMesh, RENDER_SEGMENTS } from './HairStrandRenderer.js';

const ANIME_SLIM_COLLIDERS = {
  ellipsoids: [
    { name: 'cranium', center: [0.0, 0.126, -0.014], radii: [0.079, 0.102, 0.096] },
    { name: 'upper_face', center: [0.0, 0.08, 0.022], radii: [0.068, 0.07, 0.069] },
    { name: 'jaw_chin', center: [0.0, 0.028, 0.042], radii: [0.049, 0.044, 0.052] },
    { name: 'upper_torso', center: [0.0, -0.175, -0.008], radii: [0.09, 0.104, 0.056] }
  ],
  capsules: [
    { name: 'neck', a: [0.0, -0.065, -0.016], b: [0.0, 0.04, -0.01], radius: 0.036 },
    { name: 'shoulder_left', a: [-0.012, -0.07, -0.012], b: [-0.082, -0.098, -0.012], radius: 0.034 },
    { name: 'shoulder_right', a: [0.012, -0.07, -0.012], b: [0.082, -0.098, -0.012], radius: 0.034 }
  ]
};

/**
 * Self-contained Game-Ready Hair Fluid System facade.
 * Attach `system.root` to any character head bone/pivot in a Three.js scene
 * and call `system.update(dt, viewportSize, interaction)` each frame.
 */
export class HairFluidSystem {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'HairFluidSystemRoot';

    this.groom = null;
    this.solver = null;
    this.strandMesh = null;

    this.guideLineGeo = null;
    this.guideLineMesh = null;
    this.guideLineBuffer = null;

    this.colliderGroup = new THREE.Group();
    this.colliderGroup.visible = false;
    this.root.add(this.colliderGroup);

    this.lodId = 'ultra';
    this.bodyType = 'female';
    this.showGuides = false;
    this.showColliders = false;
    this.lastStepMs = 0;

    this.params = {
      // Fluid & Medium Physics
      gravity: 10.6,
      strandWeight: 1.95,
      buoyancy: 0.04,
      addedMass: 1.0,
      fluidDrag: 1.35,
      viscosity: 2.6,
      damping: 2.6,
      windX: 0.18,
      windY: 0.0,
      windZ: -0.10,
      turbulence: 0.14,
      vortex: 0.0,
      stiffness: 2.5,
      // Electrostatic + Capillary Interaction
      electrostatic: 0.22,
      dielectric: 1.0,
      capillary: 0.04,
      // Strand Styling & Width
      clumping: 0.09,
      frizz: 0.14,
      widthScale: 1.0
    };

    this.material = {
      rootColor: '#28140b',
      baseColor: '#5c2e19',
      tipColor: '#965634',
      roughness: 0.32,
      specStrength: 1.0
    };

    this.lighting = null;
    this.animeCel = 0.0;
    this.vectorPoints = [];
  }

  addVectorPoint(vp) {
    this.vectorPoints.push(vp);
    return vp;
  }

  clearVectorPoints() {
    this.vectorPoints.length = 0;
  }

  sampleFluidField(x, y, z, out) {
    if (!this.solver) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      return;
    }
    this.solver.sampleFieldAt(x, y, z, this.params, out, this.vectorPoints);
  }

  writeGuidePoints(outPositions) {
    if (this.solver) {
      this.solver.writeGuidePoints(outPositions);
    }
  }

  async load(baseUrl, assetFetcher = null) {
    this.disposeGroom();
    const groom = await loadHairGroom(baseUrl, assetFetcher);
    this.groom = groom;
    this.solver = new HairFluidSolver(groom);

    this.strandMesh = createHairStrandMesh(groom, this.solver.guideSimTexture);
    this.root.add(this.strandMesh);

    this._buildGuideOverlay(groom);
    this.setBodyType(this.bodyType);
    this.setLOD(this.lodId);
    this.applyMaterial(this.material);
    if (this.lighting) {
      this.setLighting(this.lighting);
    }

    this.root.updateMatrixWorld(true);
    this.solver.reset(this.root.matrixWorld);
  }

  setLighting(lighting) {
    this.lighting = lighting;
    if (!this.strandMesh || !lighting) return;
    const u = this.strandMesh.material.uniforms;
    if (lighting.keyDir) u.uKeyDir.value.copy(lighting.keyDir).normalize();
    if (lighting.keyColor) u.uKeyColor.value.copy(lighting.keyColor);
    if (lighting.fillDir) u.uFillDir.value.copy(lighting.fillDir).normalize();
    if (lighting.fillColor) u.uFillColor.value.copy(lighting.fillColor);
    if (lighting.rimDir) u.uRimDir.value.copy(lighting.rimDir).normalize();
    if (lighting.rimColor) u.uRimColor.value.copy(lighting.rimColor);
    if (lighting.ambientColor) u.uAmbientColor.value.copy(lighting.ambientColor);
    if (typeof lighting.ambientStrength === 'number') {
      u.uAmbientStrength.value = lighting.ambientStrength;
    }
    if (typeof lighting.animeCel === 'number') {
      this.animeCel = lighting.animeCel;
      u.uAnimeCel.value = lighting.animeCel;
    }
  }

  setBodyType(bodyType) {
    this.bodyType = bodyType;
    if (this.strandMesh) {
      this.strandMesh.material.uniforms.uBodyMale.value = bodyType === 'male' ? 1.0 : 0.0;
      this.strandMesh.material.uniforms.uSlimBody.value = bodyType === 'anime_slim' ? 1.0 : 0.0;
    }
    if (!this.groom || !this.solver) return;
    this.solver.animeSlimDrape = bodyType === 'anime_slim';
    const byBody = this.groom.manifest.collidersByBody;
    const colliders =
      bodyType === 'anime_slim'
        ? ANIME_SLIM_COLLIDERS
        : (byBody && byBody[bodyType]) || this.groom.manifest.colliders;
    this.solver.setColliders(colliders);
    this._buildColliderOverlay(colliders);
  }

  _buildGuideOverlay(groom) {
    const segs = groom.numGuides * (groom.segmentsPerStrand - 1);
    this.guideLineBuffer = new Float32Array(segs * 2 * 3);
    this.guideLineGeo = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(this.guideLineBuffer, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    this.guideLineGeo.setAttribute('position', attr);

    const mat = new THREE.LineBasicMaterial({
      color: 0x38f2ff,
      transparent: true,
      opacity: 0.88,
      depthTest: true
    });
    this.guideLineMesh = new THREE.LineSegments(this.guideLineGeo, mat);
    this.guideLineMesh.frustumCulled = false;
    this.guideLineMesh.visible = this.showGuides;
  }

  _buildColliderOverlay(colliders) {
    while (this.colliderGroup.children.length > 0) {
      const child = this.colliderGroup.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
    if (!colliders) return;

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xff9f43,
      wireframe: true,
      transparent: true,
      opacity: 0.42
    });

    for (const e of colliders.ellipsoids || []) {
      const geo = new THREE.SphereGeometry(1, 18, 12);
      const mesh = new THREE.Mesh(geo, wireMat.clone());
      mesh.position.set(...e.center);
      mesh.scale.set(...e.radii);
      this.colliderGroup.add(mesh);
    }

    for (const c of colliders.capsules || []) {
      const a = new THREE.Vector3(...c.a);
      const b = new THREE.Vector3(...c.b);
      const len = a.distanceTo(b);
      const geo = new THREE.CapsuleGeometry(c.radius, len, 6, 14);
      const mesh = new THREE.Mesh(geo, wireMat.clone());
      mesh.position.addVectors(a, b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      this.colliderGroup.add(mesh);
    }
    wireMat.dispose();
  }

  getGuideOverlayObject() {
    return this.guideLineMesh;
  }

  setShowGuides(visible) {
    this.showGuides = Boolean(visible);
    if (this.guideLineMesh) {
      this.guideLineMesh.visible = this.showGuides;
    }
  }

  setShowColliders(visible) {
    this.showColliders = Boolean(visible);
    this.colliderGroup.visible = this.showColliders;
  }

  setViewMode(modeIndex) {
    if (this.strandMesh) {
      this.strandMesh.material.uniforms.uViewMode.value = modeIndex;
    }
  }

  setLOD(lodId) {
    this.lodId = lodId;
    if (!this.groom || !this.strandMesh) return;
    const lods = this.groom.manifest.lods || [];
    const entry = lods.find((l) => l.id === lodId) || lods[0];
    if (!entry) return;
    this.strandMesh.geometry.instanceCount = Math.max(
      1,
      Math.floor(this.groom.numStrands * entry.strandRatio)
    );
    this._lodWidthMultiplier = entry.widthScale;
  }

  applyMaterial(matConfig) {
    Object.assign(this.material, matConfig);
    if (!this.strandMesh) return;
    const u = this.strandMesh.material.uniforms;
    u.uRootColor.value.set(this.material.rootColor);
    u.uBaseColor.value.set(this.material.baseColor);
    u.uTipColor.value.set(this.material.tipColor);
    u.uRoughness.value = this.material.roughness;
    u.uSpecStrength.value = this.material.specStrength;
  }

  resetSimulation() {
    if (!this.solver) return;
    this.root.updateMatrixWorld(true);
    this.solver.reset(this.root.matrixWorld);
  }

  update(dt, viewportWidth, viewportHeight, interaction = null) {
    if (!this.solver || !this.strandMesh) return;

    const t0 = performance.now();
    this.root.updateMatrixWorld(true);
    this.solver.step(dt, this.root.matrixWorld, this.params, interaction, this.vectorPoints);
    this.lastStepMs = performance.now() - t0;

    const u = this.strandMesh.material.uniforms;
    u.uTime.value = this.solver.time;
    u.uResolution.value.set(viewportWidth, viewportHeight);
    u.uWindVec.value.set(this.params.windX, this.params.windY, this.params.windZ);
    u.uClumping.value = this.params.clumping;
    u.uFrizz.value = this.params.frizz;
    u.uWetness.value = Math.min(1.0, Math.max(0.0, this.params.capillary * 1.35));

    // Effective electrostatic dispersion scales GPU micro-halo relative to dielectric screening
    const kElec =
      (this.params.electrostatic * Math.abs(this.params.electrostatic)) /
      Math.max(this.params.dielectric, 1.0);
    u.uStaticSpread.value = Math.min(kElec, 2.5);
    u.uWidthScale.value = this.params.widthScale * (this._lodWidthMultiplier || 1.0);

    if (this.showGuides && this.guideLineMesh && this.guideLineGeo) {
      this.solver.writeGuideLines(this.guideLineBuffer);
      this.guideLineGeo.attributes.position.needsUpdate = true;
    }
  }

  getStats() {
    if (!this.groom || !this.strandMesh) {
      return {
        strands: 0,
        totalStrands: 0,
        guides: 0,
        triangles: 0,
        simMs: 0
      };
    }
    const active = this.strandMesh.geometry.instanceCount;
    const trisPerStrand = (RENDER_SEGMENTS - 1) * 2;
    return {
      strands: active,
      totalStrands: this.groom.numStrands,
      guides: this.groom.numGuides,
      triangles: active * trisPerStrand,
      simMs: this.lastStepMs
    };
  }

  disposeGroom() {
    if (this.strandMesh) {
      this.root.remove(this.strandMesh);
      this.strandMesh.geometry.dispose();
      this.strandMesh.material.dispose();
      this.strandMesh = null;
    }
    if (this.groom) {
      this.groom.guideRestTexture.dispose();
      this.groom.strandDeltaTexture.dispose();
      this.groom = null;
    }
    if (this.solver) {
      this.solver.dispose();
      this.solver = null;
    }
    if (this.guideLineGeo) {
      this.guideLineMesh?.parent?.remove(this.guideLineMesh);
      this.guideLineGeo.dispose();
      this.guideLineMesh?.material.dispose();
      this.guideLineGeo = null;
      this.guideLineMesh = null;
    }
  }
}
