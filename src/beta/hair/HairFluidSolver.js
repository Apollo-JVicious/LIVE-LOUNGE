import * as THREE from 'three';

/**
 * Deterministic CPU guide-strand fluid + screened-electrostatic solver (StrandFluid 3D v2 + Game-Speed Mode).
 *
 * Models each guide strand in world space under:
 *   1. Gravity (strandWeight-scaled) & fluid buoyancy (Air/Gas vs. Water density ratio)
 *   2. Broad coherent 3D curl-noise fluid velocity field + directional wind + vortex + bluff-body wake
 *   3. Quadratic anisotropic drag + neighbor-graph fluid viscosity + gust-thresholded aero lift
 *   4. Screened Debye-Huckel electrostatic repulsion + wet capillary cohesion + anterior face-framing field
 *   5. Graduated 62-deg follicle cone + 2-pass Cosserat bending + monotonic DFTL + zero-bounce colliders
 *   6. World-scale segment calibration, co-rotational head turn coupling, calm stiction & 2-pass strand smoothing
 */
export class HairFluidSolver {
  constructor(groom) {
    this.numGuides = groom.numGuides;
    this.k = groom.segmentsPerStrand;
    this.guideRestRaw = groom.guideRestRaw;
    this.colliders = groom.manifest.colliders || { ellipsoids: [], capsules: [] };

    const totalVerts = this.numGuides * this.k;
    this.pos = new Float32Array(totalVerts * 3);
    this.prevPos = new Float32Array(totalVerts * 3);
    this.vel = new Float32Array(totalVerts * 3);
    this.tmpVel = new Float32Array(totalVerts * 3);
    this.restWorld = new Float32Array(totalVerts * 3);
    this.prevRestWorld = new Float32Array(totalVerts * 3);
    this.subRestWorld = new Float32Array(totalVerts * 3);
    this.restSegLen = new Float32Array(totalVerts);

    // Precompute rest segment lengths & natural left/right face-framing side per guide
    const partX =
      groom.manifest && typeof groom.manifest.partX === 'number' ? groom.manifest.partX : 0.0;
    this.guideSideSign = new Float32Array(this.numGuides);
    for (let g = 0; g < this.numGuides; g++) {
      for (let s = 0; s < this.k; s++) {
        this.restSegLen[g * this.k + s] = this.guideRestRaw[(g * this.k + s) * 4 + 3];
      }
      const midS = Math.min(this.k - 1, 6);
      const rootX = this.guideRestRaw[g * this.k * 4];
      const midX = this.guideRestRaw[(g * this.k + midS) * 4];
      const refX = 0.4 * rootX + 0.6 * midX;
      this.guideSideSign[g] = refX >= partX ? 1.0 : -1.0;
    }

    // Build compact 8-neighbor ring from exported 4-nearest guide neighbors for smooth fluid & electrostatic fields
    this.neighborStride = 8;
    this.neighborRing = new Int32Array(this.numGuides * this.neighborStride);
    this.neighborRing.fill(-1);
    const gn = groom.guideNeighbors;
    for (let g = 0; g < this.numGuides; g++) {
      const seen = new Set([g]);
      let count = 0;
      for (let i = 0; i < 4; i++) {
        const nb = gn[g * 4 + i];
        if (!seen.has(nb)) {
          seen.add(nb);
          this.neighborRing[g * this.neighborStride + count++] = nb;
        }
      }
      for (let i = 0; i < 4 && count < this.neighborStride; i++) {
        const nb1 = gn[g * 4 + i];
        for (let j = 0; j < 4 && count < this.neighborStride; j++) {
          const nb2 = gn[nb1 * 4 + j];
          if (!seen.has(nb2)) {
            seen.add(nb2);
            this.neighborRing[g * this.neighborStride + count++] = nb2;
          }
        }
      }
    }

    // Transposed [row = k, col = g] Float RGBA DataTexture buffer for GPU strand skinning
    this.guideSimData = new Float32Array(this.numGuides * this.k * 4);
    this.guideSimTexture = new THREE.DataTexture(
      this.guideSimData,
      this.numGuides,
      this.k,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.guideSimTexture.minFilter = THREE.NearestFilter;
    this.guideSimTexture.magFilter = THREE.NearestFilter;
    this.guideSimTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.guideSimTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.guideSimTexture.generateMipmaps = false;
    this.guideSimTexture.flipY = false;

    this._invHead = new THREE.Matrix4();
    this._headMat = new THREE.Matrix4();
    this._headPosDecomp = new THREE.Vector3();
    this._headScaleDecomp = new THREE.Vector3();
    this._curHeadQuat = new THREE.Quaternion();
    this._prevHeadQuat = new THREE.Quaternion();
    this._deltaHeadQuat = new THREE.Quaternion();
    this._turnQuat = new THREE.Quaternion();
    this._identQuat = new THREE.Quaternion();
    this._tmpVec = new THREE.Vector3();
    this._headCenterWorld = new THREE.Vector3();
    this._prevHeadCenterWorld = new THREE.Vector3();
    this._headVelWorld = new THREE.Vector3();
    this._fluidVec = [0, 0, 0];
    this.fastGameMode = true;
    this.animeSlimDrape = false;
    this.time = 0;

    // Pre-allocated 16x16x16 local Eulerian PIC Hair-Fluid Grid (zero per-frame GC when full mode enabled)
    this.gridN = 16;
    this.gridHalfExtent = 0.48;
    const gridTotal = this.gridN * this.gridN * this.gridN;
    this.gridMass = new Float32Array(gridTotal);
    this.gridRestMass = new Float32Array(gridTotal);
    this.gridPressure = new Float32Array(gridTotal);
    this.gridVx = new Float32Array(gridTotal);
    this.gridVy = new Float32Array(gridTotal);
    this.gridVz = new Float32Array(gridTotal);
    this.gridTmp = new Float32Array(gridTotal);

    this.setColliders(this.colliders);
    this.reset(new THREE.Matrix4());
  }

  setColliders(colliders) {
    this.colliders = colliders || { ellipsoids: [], capsules: [] };
    this._ellipsoids = (this.colliders.ellipsoids || []).map((e) => ({
      c: new THREE.Vector3(...e.center),
      r: new THREE.Vector3(...e.radii),
    }));
    this._capsules = (this.colliders.capsules || []).map((c) => ({
      a: new THREE.Vector3(...c.a),
      b: new THREE.Vector3(...c.b),
      radius: c.radius,
      wa: new THREE.Vector3(),
      wb: new THREE.Vector3(),
    }));
  }

  reset(headMatrixWorld) {
    const e = headMatrixWorld.elements;
    for (let g = 0; g < this.numGuides; g++) {
      for (let s = 0; s < this.k; s++) {
        const src = (g * this.k + s) * 4;
        const lx = this.guideRestRaw[src];
        const ly = this.guideRestRaw[src + 1];
        const lz = this.guideRestRaw[src + 2];

        const wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
        const wy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
        const wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];

        const idx3 = (g * this.k + s) * 3;
        this.pos[idx3] = wx;
        this.pos[idx3 + 1] = wy;
        this.pos[idx3 + 2] = wz;
        this.prevPos[idx3] = wx;
        this.prevPos[idx3 + 1] = wy;
        this.prevPos[idx3 + 2] = wz;
        this.vel[idx3] = 0;
        this.vel[idx3 + 1] = 0;
        this.vel[idx3 + 2] = 0;
        this.restWorld[idx3] = wx;
        this.restWorld[idx3 + 1] = wy;
        this.restWorld[idx3 + 2] = wz;
        this.prevRestWorld[idx3] = wx;
        this.prevRestWorld[idx3 + 1] = wy;
        this.prevRestWorld[idx3 + 2] = wz;

        const dst = (s * this.numGuides + g) * 4;
        this.guideSimData[dst] = lx;
        this.guideSimData[dst + 1] = ly;
        this.guideSimData[dst + 2] = lz;
        this.guideSimData[dst + 3] = 0;

        // Recompute scaled world segment lengths so anisotropic character head scales (e.g. Kimuki) stay exact
        if (s > 0) {
          const prevIdx3 = idx3 - 3;
          this.restSegLen[g * this.k + s] = Math.hypot(
            wx - this.restWorld[prevIdx3],
            wy - this.restWorld[prevIdx3 + 1],
            wz - this.restWorld[prevIdx3 + 2]
          );
        }
      }
    }
    this._headCenterWorld.set(0, 0.11, 0).applyMatrix4(headMatrixWorld);
    this._prevHeadCenterWorld.copy(this._headCenterWorld);
    this._headVelWorld.set(0, 0, 0);
    this._headMat.copy(headMatrixWorld);
    headMatrixWorld.decompose(this._headPosDecomp, this._curHeadQuat, this._headScaleDecomp);
    this._prevHeadQuat.copy(this._curHeadQuat);
    this._invHead.copy(headMatrixWorld).invert();
    if (!this.fastGameMode) {
      this._bakeRestGridMass();
    }
    this.guideSimTexture.needsUpdate = true;
  }

  _bakeRestGridMass() {
    const N = this.gridN;
    const N2 = N * N;
    const half = this.gridHalfExtent;
    const invCell = (N - 1) / (half * 2.0);
    const ox = this._headCenterWorld.x - half;
    const oy = this._headCenterWorld.y - 0.10 - half;
    const oz = this._headCenterWorld.z - half;
    const gRest = this.gridRestMass;
    gRest.fill(0);

    for (let g = 0; g < this.numGuides; g++) {
      for (let s = 1; s < this.k; s += 2) {
        const idx3 = (g * this.k + s) * 3;
        const gx = (this.pos[idx3] - ox) * invCell;
        const gy = (this.pos[idx3 + 1] - oy) * invCell;
        const gz = (this.pos[idx3 + 2] - oz) * invCell;
        if (gx < 0 || gx >= N - 1 || gy < 0 || gy >= N - 1 || gz < 0 || gz >= N - 1) continue;

        const ix = gx | 0;
        const iy = gy | 0;
        const iz = gz | 0;
        const fx = gx - ix;
        const fy = gy - iy;
        const fz = gz - iz;
        const wx0 = 1 - fx;
        const wy0 = 1 - fy;
        const wz0 = 1 - fz;
        const segW = Math.min(2.4, (this.restSegLen[g * this.k + s] / 0.018) * 2.0);
        const base = ix + iy * N + iz * N2;

        gRest[base] += wx0 * wy0 * wz0 * segW;
        gRest[base + 1] += fx * wy0 * wz0 * segW;
        gRest[base + N] += wx0 * fy * wz0 * segW;
        gRest[base + 1 + N] += fx * fy * wz0 * segW;
        gRest[base + N2] += wx0 * wy0 * fz * segW;
        gRest[base + 1 + N2] += fx * wy0 * fz * segW;
        gRest[base + N + N2] += wx0 * fy * fz * segW;
        gRest[base + 1 + N + N2] += fx * fy * fz * segW;
      }
    }
  }

  _updateWorldTransforms(headMatrixWorld, dt = 0.016) {
    this.prevRestWorld.set(this.restWorld);
    this._prevHeadCenterWorld.copy(this._headCenterWorld);
    this._prevHeadQuat.copy(this._curHeadQuat);
    this._headMat.copy(headMatrixWorld);
    headMatrixWorld.decompose(this._headPosDecomp, this._curHeadQuat, this._headScaleDecomp);
    this._invHead.copy(headMatrixWorld).invert();

    const e = headMatrixWorld.elements;
    for (let g = 0; g < this.numGuides; g++) {
      for (let s = 0; s < this.k; s++) {
        const src = (g * this.k + s) * 4;
        const lx = this.guideRestRaw[src];
        const ly = this.guideRestRaw[src + 1];
        const lz = this.guideRestRaw[src + 2];
        const idx3 = (g * this.k + s) * 3;
        this.restWorld[idx3] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
        this.restWorld[idx3 + 1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
        this.restWorld[idx3 + 2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      }
    }

    this._headCenterWorld.set(0, 0.11, 0).applyMatrix4(headMatrixWorld);
    this._headVelWorld
      .subVectors(this._headCenterWorld, this._prevHeadCenterWorld)
      .divideScalar(Math.max(dt, 1e-4))
      .clampLength(0, this.fastGameMode ? 8.5 : 14.0);

    for (let i = 0; i < this._capsules.length; i++) {
      const cap = this._capsules[i];
      cap.wa.copy(cap.a).applyMatrix4(headMatrixWorld);
      cap.wb.copy(cap.b).applyMatrix4(headMatrixWorld);
    }
  }

  _projectCollidersAt(idx3, margin, friction = 0.0, dampNormalKick = false) {
    const origX = this.pos[idx3];
    const origY = this.pos[idx3 + 1];
    const origZ = this.pos[idx3 + 2];
    let px = origX;
    let py = origY;
    let pz = origZ;
    let hit = false;

    // Batched ellipsoid checks in single shared local head space
    const numEl = this._ellipsoids.length;
    if (numEl > 0) {
      const inv = this._invHead.elements;
      let lx = inv[0] * px + inv[4] * py + inv[8] * pz + inv[12];
      let ly = inv[1] * px + inv[5] * py + inv[9] * pz + inv[13];
      let lz = inv[2] * px + inv[6] * py + inv[10] * pz + inv[14];
      let elHit = false;

      for (let i = 0; i < numEl; i++) {
        const el = this._ellipsoids[i];
        const rx = el.r.x + margin;
        const ry = el.r.y + margin;
        const rz = el.r.z + margin;

        const qx = (lx - el.c.x) / rx;
        const qy = (ly - el.c.y) / ry;
        const qz = (lz - el.c.z) / rz;
        const d2 = qx * qx + qy * qy + qz * qz;

        if (d2 < 1.0) {
          const invD = 1.0 / Math.sqrt(Math.max(d2, 1e-8));
          lx = el.c.x + qx * invD * rx;
          ly = el.c.y + qy * invD * ry;
          lz = el.c.z + qz * invD * rz;
          elHit = true;
        }
      }

      if (elHit) {
        const m = this._headMat.elements;
        px = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
        py = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
        pz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
        hit = true;
      }
    }

    // Capsule checks in world space
    for (let i = 0; i < this._capsules.length; i++) {
      const cap = this._capsules[i];
      const ax = cap.wa.x;
      const ay = cap.wa.y;
      const az = cap.wa.z;
      const abx = cap.wb.x - ax;
      const aby = cap.wb.y - ay;
      const abz = cap.wb.z - az;
      const ab2 = abx * abx + aby * aby + abz * abz;
      let t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / Math.max(ab2, 1e-8);
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const cx = ax + t * abx;
      const cy = ay + t * aby;
      const cz = az + t * abz;
      const dx = px - cx;
      const dy = py - cy;
      const dz = pz - cz;
      const rad = cap.radius + margin;
      const dist2 = dx * dx + dy * dy + dz * dz;
      if (dist2 < rad * rad) {
        const invDist = 1.0 / Math.sqrt(Math.max(dist2, 1e-8));
        px = cx + dx * invDist * rad;
        py = cy + dy * invDist * rad;
        pz = cz + dz * invDist * rad;
        hit = true;
      }
    }

    if (hit && (dampNormalKick || friction > 0.0)) {
      const pushX = px - origX;
      const pushY = py - origY;
      const pushZ = pz - origZ;
      const pushLen = Math.sqrt(pushX * pushX + pushY * pushY + pushZ * pushZ);
      if (pushLen > 1e-6) {
        const nx = pushX / pushLen;
        const ny = pushY / pushLen;
        const nz = pushZ / pushLen;
        const stepX = px - this.prevPos[idx3];
        const stepY = py - this.prevPos[idx3 + 1];
        const stepZ = pz - this.prevPos[idx3 + 2];
        const vDotN = stepX * nx + stepY * ny + stepZ * nz;

        // Absorb artificial outward bounce when a moving collider sweeps into hair
        if (dampNormalKick && vDotN > 0.0) {
          this.prevPos[idx3] += nx * vDotN * 0.65;
          this.prevPos[idx3 + 1] += ny * vDotN * 0.65;
          this.prevPos[idx3 + 2] += nz * vDotN * 0.65;
        }

        // Smooth tangential Coulomb sliding friction so shoulder/cheek contact settles silkily
        if (friction > 0.0) {
          const tanX = stepX - vDotN * nx;
          const tanY = stepY - vDotN * ny;
          const tanZ = stepZ - vDotN * nz;
          this.prevPos[idx3] += tanX * friction;
          this.prevPos[idx3 + 1] += tanY * friction;
          this.prevPos[idx3 + 2] += tanZ * friction;
        }
      }
    }

    this.pos[idx3] = px;
    this.pos[idx3 + 1] = py;
    this.pos[idx3 + 2] = pz;
    return hit;
  }

  /**
   * Reduced Incompressible Navier-Stokes velocity field + 3D Force Vector Points:
   *   1. Broad, low-frequency analytic curl potential u = curl(Psi) guaranteeing div(u) = 0 in O(1)
   *   2. Interactive 3D Force Vector Points ('jet', 'vortex', 'charge')
   *   3. Bluff-body potential-flow wake deflection around the head sphere + front-face cheek sweep
   */
  sampleFieldAt(x, y, z, params, out, vectorPoints = null) {
    const t = this.time;
    const freq = 1.32;
    const px = x * freq + t * 0.24;
    const py = y * freq - t * 0.16;
    const pz = z * freq + t * 0.20;

    const cx =
      Math.cos(py) * Math.sin(pz) -
      0.22 * Math.sin(pz * 1.3 + t * 0.22) * Math.cos(py * 1.25);
    const cy =
      (Math.cos(pz) * Math.sin(px) -
        0.22 * Math.sin(px * 1.25 - t * 0.18) * Math.cos(pz * 1.3)) *
      0.55;
    const cz =
      Math.cos(px) * Math.sin(py) -
      0.22 * Math.sin(py * 1.3 + t * 0.24) * Math.cos(px * 1.25);

    const turb = params.turbulence * 0.38;
    let vx = params.windX + cx * turb;
    let vy = params.windY + cy * turb;
    let vz = params.windZ + cz * turb;

    if (Math.abs(params.vortex) > 0.001) {
      const rx = x - this._headCenterWorld.x;
      const rz = z - this._headCenterWorld.z;
      const rLen = Math.hypot(rx, rz);
      const fade = 1.0 / (1.0 + rLen * 2.5);
      vx += -rz * params.vortex * 3.4 * fade;
      vz += rx * params.vortex * 3.4 * fade;
      vy += Math.sin(t * 1.8 + rLen * 6.0) * Math.abs(params.vortex) * 0.28;
    }

    // Interactive 3D Force Vector Points
    if (vectorPoints && vectorPoints.length > 0) {
      const dielectric = Math.max(params.dielectric, 1.0);
      for (let i = 0; i < vectorPoints.length; i++) {
        const vp = vectorPoints[i];
        const dx = x - vp.position.x;
        const dy = y - vp.position.y;
        const dz = z - vp.position.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const r = Math.max(vp.radius || 0.25, 0.05);
        if (d2 > r * r * 6.0) continue;
        const w = Math.exp(-d2 / (2.0 * r * r));

        if (vp.type === 'jet') {
          vx += vp.direction.x * vp.strength * w;
          vy += vp.direction.y * vp.strength * w;
          vz += vp.direction.z * vp.strength * w;
        } else if (vp.type === 'vortex') {
          const sx = vp.direction.y * dz - vp.direction.z * dy;
          const sy = vp.direction.z * dx - vp.direction.x * dz;
          const sz = vp.direction.x * dy - vp.direction.y * dx;
          vx += sx * vp.strength * 3.2 * w;
          vy += sy * vp.strength * 3.2 * w;
          vz += sz * vp.strength * 3.2 * w;
        } else if (vp.type === 'charge') {
          const dist = Math.sqrt(d2) + 1e-4;
          const eff = (vp.strength / dielectric) * w;
          vx += (dx / dist) * eff;
          vy += (dy / dist) * eff;
          vz += (dz / dist) * eff;
        }
      }
    }

    // Bluff-body boundary deflection around head sphere + front-face lateral/back sweep
    const rx = x - this._headCenterWorld.x;
    const ry = y - this._headCenterWorld.y;
    const rz = z - this._headCenterWorld.z;
    const r2 = rx * rx + ry * ry + rz * rz;
    const headR = 0.145;
    if (r2 > 1e-6 && r2 < headR * headR * 3.8) {
      const r = Math.sqrt(r2);
      const nx = rx / r;
      const ny = ry / r;
      const nz = rz / r;
      const falloff = Math.min(1.0, Math.pow(headR / r, 2.1));
      const relVn =
        (vx - this._headVelWorld.x) * nx +
        (vy - this._headVelWorld.y) * ny +
        (vz - this._headVelWorld.z) * nz;
      if (relVn < 0) {
        vx -= nx * relVn * falloff;
        vy -= ny * relVn * falloff;
        vz -= nz * relVn * falloff;
      }
      if (rz > 0.02) {
        const frontMask = Math.min(1.0, (rz - 0.02) / 0.10) * falloff;
        const crossSpeed = Math.hypot(vx, vy);
        vz -= crossSpeed * 0.28 * frontMask;
        if (Math.abs(rx) < 0.065 && ry < 0.07) {
          vx += (rx >= 0 ? 1 : -1) * crossSpeed * 0.18 * frontMask;
        }
      }
    }

    out[0] = vx;
    out[1] = vy;
    out[2] = vz;
  }

  /**
   * 3D Eulerian PIC Hair-Fluid Grid (active when fastGameMode === false):
   *   1. Splats guide momentum & mass onto a 16^3 local grid around the head
   *   2. Gathers spatial viscous wake + clamped excess compression pressure back to vertices
   */
  _stepSpatialGrid(h, params, kElec, capillary) {
    const N = this.gridN;
    const N2 = N * N;
    const half = this.gridHalfExtent;
    const invCell = (N - 1) / (half * 2.0);
    const ox = this._headCenterWorld.x - half;
    const oy = this._headCenterWorld.y - 0.10 - half;
    const oz = this._headCenterWorld.z - half;

    const gMass = this.gridMass;
    const gVx = this.gridVx;
    const gVy = this.gridVy;
    const gVz = this.gridVz;
    gMass.fill(0);
    gVx.fill(0);
    gVy.fill(0);
    gVz.fill(0);

    const numGuides = this.numGuides;
    const kPts = this.k;

    for (let g = 0; g < numGuides; g++) {
      for (let s = 1; s < kPts; s += 2) {
        const idx3 = (g * kPts + s) * 3;
        const gx = (this.pos[idx3] - ox) * invCell;
        const gy = (this.pos[idx3 + 1] - oy) * invCell;
        const gz = (this.pos[idx3 + 2] - oz) * invCell;
        if (gx < 0 || gx >= N - 1 || gy < 0 || gy >= N - 1 || gz < 0 || gz >= N - 1) continue;

        const ix = gx | 0;
        const iy = gy | 0;
        const iz = gz | 0;
        const fx = gx - ix;
        const fy = gy - iy;
        const fz = gz - iz;
        const wx0 = 1 - fx;
        const wy0 = 1 - fy;
        const wz0 = 1 - fz;

        const vx = this.vel[idx3];
        const vy = this.vel[idx3 + 1];
        const vz = this.vel[idx3 + 2];
        const segW = Math.min(2.4, (this.restSegLen[g * kPts + s] / 0.018) * 2.0);

        const base = ix + iy * N + iz * N2;
        const w000 = wx0 * wy0 * wz0 * segW;
        const w100 = fx * wy0 * wz0 * segW;
        const w010 = wx0 * fy * wz0 * segW;
        const w110 = fx * fy * wz0 * segW;
        const w001 = wx0 * wy0 * fz * segW;
        const w101 = fx * wy0 * fz * segW;
        const w011 = wx0 * fy * fz * segW;
        const w111 = fx * fy * fz * segW;

        gMass[base] += w000; gVx[base] += vx * w000; gVy[base] += vy * w000; gVz[base] += vz * w000;
        gMass[base + 1] += w100; gVx[base + 1] += vx * w100; gVy[base + 1] += vy * w100; gVz[base + 1] += vz * w100;
        gMass[base + N] += w010; gVx[base + N] += vx * w010; gVy[base + N] += vy * w010; gVz[base + N] += vz * w010;
        gMass[base + 1 + N] += w110; gVx[base + 1 + N] += vx * w110; gVy[base + 1 + N] += vy * w110; gVz[base + 1 + N] += vz * w110;
        gMass[base + N2] += w001; gVx[base + N2] += vx * w001; gVy[base + N2] += vy * w001; gVz[base + N2] += vz * w001;
        gMass[base + 1 + N2] += w101; gVx[base + 1 + N2] += vx * w101; gVy[base + 1 + N2] += vy * w101; gVz[base + 1 + N2] += vz * w101;
        gMass[base + N + N2] += w011; gVx[base + N + N2] += vx * w011; gVy[base + N + N2] += vy * w011; gVz[base + N + N2] += vz * w011;
        gMass[base + 1 + N + N2] += w111; gVx[base + 1 + N + N2] += vx * w111; gVy[base + 1 + N + N2] += vy * w111; gVz[base + 1 + N + N2] += vz * w111;
      }
    }

    const total = N * N * N;
    const gRest = this.gridRestMass;
    const gPress = this.gridPressure;
    for (let i = 0; i < total; i++) {
      const m = gMass[i];
      if (m > 1e-4) {
        const invM = 1.0 / m;
        gVx[i] *= invM;
        gVy[i] *= invM;
        gVz[i] *= invM;
      }
      const restFloor = Math.max(1.85, gRest[i] * 1.18);
      gPress[i] = m > restFloor ? Math.min(4.0, m - restFloor) : 0.0;
    }

    const gTmp = this.gridTmp;
    for (const arr of [gVx, gVy, gVz]) {
      gTmp.set(arr);
      for (let iz = 1; iz < N - 1; iz++) {
        for (let iy = 1; iy < N - 1; iy++) {
          const row = iy * N + iz * N2;
          for (let ix = 1; ix < N - 1; ix++) {
            const c = row + ix;
            const nbAvg = (gTmp[c - 1] + gTmp[c + 1] + gTmp[c - N] + gTmp[c + N] + gTmp[c - N2] + gTmp[c + N2]) / 6.0;
            arr[c] = gTmp[c] * 0.75 + nbAvg * 0.25;
          }
        }
      }
    }

    const wakeK = Math.min(0.58, params.viscosity * 0.50 * h);
    const volBase = Math.max(0.04, 0.18 + Math.max(kElec, 0) * 0.35 - capillary * 0.14) * h;

    for (let g = 0; g < numGuides; g++) {
      for (let s = 1; s < kPts; s++) {
        const t = s / (kPts - 1);
        const idx3 = (g * kPts + s) * 3;
        const gx = (this.pos[idx3] - ox) * invCell;
        const gy = (this.pos[idx3 + 1] - oy) * invCell;
        const gz = (this.pos[idx3 + 2] - oz) * invCell;
        if (gx < 1 || gx >= N - 2 || gy < 1 || gy >= N - 2 || gz < 1 || gz >= N - 2) continue;

        const ix = gx | 0;
        const iy = gy | 0;
        const iz = gz | 0;
        const fx = gx - ix;
        const fy = gy - iy;
        const fz = gz - iz;
        const wx0 = 1 - fx;
        const wy0 = 1 - fy;
        const wz0 = 1 - fz;

        const base = ix + iy * N + iz * N2;
        const w000 = wx0 * wy0 * wz0;
        const w100 = fx * wy0 * wz0;
        const w010 = wx0 * fy * wz0;
        const w110 = fx * fy * wz0;
        const w001 = wx0 * wy0 * fz;
        const w101 = fx * wy0 * fz;
        const w011 = wx0 * fy * fz;
        const w111 = fx * fy * fz;

        const avgVx =
          gVx[base] * w000 + gVx[base + 1] * w100 + gVx[base + N] * w010 + gVx[base + 1 + N] * w110 +
          gVx[base + N2] * w001 + gVx[base + 1 + N2] * w101 + gVx[base + N + N2] * w011 + gVx[base + 1 + N + N2] * w111;
        const avgVy =
          gVy[base] * w000 + gVy[base + 1] * w100 + gVy[base + N] * w010 + gVy[base + 1 + N] * w110 +
          gVy[base + N2] * w001 + gVy[base + 1 + N2] * w101 + gVy[base + N + N2] * w011 + gVy[base + 1 + N + N2] * w111;
        const avgVz =
          gVz[base] * w000 + gVz[base + 1] * w100 + gVz[base + N] * w010 + gVz[base + 1 + N] * w110 +
          gVz[base + N2] * w001 + gVz[base + 1 + N2] * w101 + gVz[base + N + N2] * w011 + gVz[base + 1 + N + N2] * w111;

        const wBlend = Math.min(0.58, wakeK * (0.25 + 0.75 * t));
        let vx = this.vel[idx3] + (avgVx - this.vel[idx3]) * wBlend;
        let vy = this.vel[idx3 + 1] + (avgVy - this.vel[idx3 + 1]) * wBlend;
        let vz = this.vel[idx3 + 2] + (avgVz - this.vel[idx3 + 2]) * wBlend;

        const cIdx = (ix + (fx > 0.5 ? 1 : 0)) + (iy + (fy > 0.5 ? 1 : 0)) * N + (iz + (fz > 0.5 ? 1 : 0)) * N2;
        const gradX = gPress[cIdx + 1] - gPress[cIdx - 1];
        const gradY = gPress[cIdx + N] - gPress[cIdx - N];
        const gradZ = gPress[cIdx + N2] - gPress[cIdx - N2];
        const pScale = volBase * t * t;
        vx -= gradX * pScale;
        vy -= gradY * pScale;
        vz -= gradZ * pScale;

        this.vel[idx3] = vx;
        this.vel[idx3 + 1] = vy;
        this.vel[idx3 + 2] = vz;
      }
    }
  }

  step(dt, headMatrixWorld, params, interaction = null, vectorPoints = null) {
    const fast = this.fastGameMode;
    const clampedDt = Math.min(Math.max(dt, 0.001), fast ? 0.024 : 0.033);
    const substeps = fast ? 1 : 2;
    const constraintIters = fast ? 3 : 4;
    const h = clampedDt / substeps;
    const numGuides = this.numGuides;
    const kPts = this.k;

    this._updateWorldTransforms(headMatrixWorld, clampedDt);
    const invM4 = this._invHead.elements;

    // Unit right vector of the head in world space for the anterior face-framing push
    const rawRx = headMatrixWorld.elements[0];
    const rawRy = headMatrixWorld.elements[1];
    const rawRz = headMatrixWorld.elements[2];
    const rNorm = Math.hypot(rawRx, rawRy, rawRz) || 1.0;
    const headRightX = rawRx / rNorm;
    const headRightY = rawRy / rNorm;
    const headRightZ = rawRz / rNorm;

    // Co-translate AND co-rotate guide strands around head center on rapid player yaw snaps
    const pcx = this._prevHeadCenterWorld.x;
    const pcy = this._prevHeadCenterWorld.y;
    const pcz = this._prevHeadCenterWorld.z;
    const hcx = this._headCenterWorld.x;
    const hcy = this._headCenterWorld.y;
    const hcz = this._headCenterWorld.z;
    const dhx = hcx - pcx;
    const dhy = hcy - pcy;
    const dhz = hcz - pcz;

    this._deltaHeadQuat.copy(this._prevHeadQuat).invert();
    this._deltaHeadQuat.premultiply(this._curHeadQuat);
    const turnDot = Math.min(1.0, Math.abs(this._deltaHeadQuat.w));
    const turnAngle = 2.0 * Math.acos(turnDot);
    const hasTurn = turnAngle > 0.002;
    const turnCoupling = turnAngle > 0.25 ? 0.92 : 0.76;
    let re0 = 1, re1 = 0, re2 = 0, re4 = 0, re5 = 1, re6 = 0, re8 = 0, re9 = 0, re10 = 1;
    if (hasTurn) {
      this._turnQuat.copy(this._identQuat).slerp(this._deltaHeadQuat, turnCoupling);
      const x = this._turnQuat.x, y = this._turnQuat.y, z = this._turnQuat.z, w = this._turnQuat.w;
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2;
      const yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      re0 = 1 - (yy + zz); re4 = xy - wz; re8 = xz + wy;
      re1 = xy + wz; re5 = 1 - (xx + zz); re9 = yz - wx;
      re2 = xz - wy; re6 = yz + wx; re10 = 1 - (xx + yy);
    }

    if (hasTurn || dhx * dhx + dhy * dhy + dhz * dhz > 1e-12) {
      const velTurnDamp = turnAngle > 0.015 ? 0.45 : 0.92;
      for (let g = 0; g < numGuides; g++) {
        for (let s = 0; s < kPts; s++) {
          const idx3 = (g * kPts + s) * 3;
          if (hasTurn) {
            const prx = this.prevRestWorld[idx3] - pcx;
            const pry = this.prevRestWorld[idx3 + 1] - pcy;
            const prz = this.prevRestWorld[idx3 + 2] - pcz;
            this.prevRestWorld[idx3] = hcx + re0 * prx + re4 * pry + re8 * prz;
            this.prevRestWorld[idx3 + 1] = hcy + re1 * prx + re5 * pry + re9 * prz;
            this.prevRestWorld[idx3 + 2] = hcz + re2 * prx + re6 * pry + re10 * prz;
            if (s > 0) {
              const rx = this.pos[idx3] - pcx;
              const ry = this.pos[idx3 + 1] - pcy;
              const rz = this.pos[idx3 + 2] - pcz;
              this.pos[idx3] = hcx + re0 * rx + re4 * ry + re8 * rz;
              this.pos[idx3 + 1] = hcy + re1 * rx + re5 * ry + re9 * rz;
              this.pos[idx3 + 2] = hcz + re2 * rx + re6 * ry + re10 * rz;

              const px = this.prevPos[idx3] - pcx;
              const py = this.prevPos[idx3 + 1] - pcy;
              const pz = this.prevPos[idx3 + 2] - pcz;
              this.prevPos[idx3] = hcx + re0 * px + re4 * py + re8 * pz;
              this.prevPos[idx3 + 1] = hcy + re1 * px + re5 * py + re9 * pz;
              this.prevPos[idx3 + 2] = hcz + re2 * px + re6 * py + re10 * pz;

              const vx = this.vel[idx3];
              const vy = this.vel[idx3 + 1];
              const vz = this.vel[idx3 + 2];
              this.vel[idx3] = (re0 * vx + re4 * vy + re8 * vz) * velTurnDamp;
              this.vel[idx3 + 1] = (re1 * vx + re5 * vy + re9 * vz) * velTurnDamp;
              this.vel[idx3 + 2] = (re2 * vx + re6 * vy + re10 * vz) * velTurnDamp;
            }
          } else {
            this.prevRestWorld[idx3] += dhx;
            this.prevRestWorld[idx3 + 1] += dhy;
            this.prevRestWorld[idx3 + 2] += dhz;
            if (s > 0) {
              this.pos[idx3] += dhx;
              this.pos[idx3 + 1] += dhy;
              this.pos[idx3 + 2] += dhz;
              this.prevPos[idx3] += dhx;
              this.prevPos[idx3 + 1] += dhy;
              this.prevPos[idx3 + 2] += dhz;
            }
          }
        }
      }
    }

    const addedMass = Math.max(params.addedMass || 1.0, 1.0);
    const strandWeight = Math.max(params.strandWeight || 1.85, 0.35);
    const invMass = 1.0 / addedMass;
    const invAeroMass = 1.0 / (addedMass * strandWeight);
    const weightGravityGain = 1.0 + 0.26 * (strandWeight - 1.0);
    const netGravityY = -params.gravity * weightGravityGain * (1.0 - params.buoyancy) * invMass;
    const dielectric = Math.max(params.dielectric, 1.0);
    const isLiquid = dielectric >= 5.0;
    const q = params.electrostatic;
    // Signed Coulomb coupling attenuated by medium dielectric constant (epsilon_r) and strand weight
    const kElec = (q * Math.abs(q)) / (dielectric * (0.65 + 0.35 * strandWeight));
    const capillary = params.capillary;
    const contactFriction = capillary > 0.25 ? (fast ? 0.06 : 0.08) : fast ? 0.16 : 0.22;
    const wakeScale = addedMass > 2.0 ? 0.55 : 0.10;
    const wakeAirX = -this._headVelWorld.x * wakeScale;
    const wakeAirY = -this._headVelWorld.y * wakeScale;
    const wakeAirZ = -this._headVelWorld.z * wakeScale;
    const fluidVec = this._fluidVec;
    const runElec = fast
      ? Math.abs(kElec) > 0.015 || capillary > 0.12
      : Math.abs(kElec) > 0.001 || capillary > 0.001;
    const elecStride = fast ? 4 : this.neighborStride;
    const memExp = this.animeSlimDrape ? 2.8 : fast ? 1.85 : 2.5;

    if (!fast) {
      this._stepSpatialGrid(clampedDt, params, kElec, capillary);
    }

    for (let step = 0; step < substeps; step++) {
      this.time += h;
      let restW;
      if (substeps === 1) {
        restW = this.restWorld;
      } else {
        const subAlpha = (step + 1) / substeps;
        for (let i = 0; i < this.restWorld.length; i++) {
          this.subRestWorld[i] =
            this.prevRestWorld[i] + (this.restWorld[i] - this.prevRestWorld[i]) * subAlpha;
        }
        restW = this.subRestWorld;
      }

      // 1. Pin roots & integrate external forces + quadratic aero/hydro drag + face framing + electrostatics
      for (let g = 0; g < numGuides; g++) {
        const rootIdx3 = g * kPts * 3;
        this.pos[rootIdx3] = restW[rootIdx3];
        this.pos[rootIdx3 + 1] = restW[rootIdx3 + 1];
        this.pos[rootIdx3 + 2] = restW[rootIdx3 + 2];
        this.prevPos[rootIdx3] = this.pos[rootIdx3];
        this.prevPos[rootIdx3 + 1] = this.pos[rootIdx3 + 1];
        this.prevPos[rootIdx3 + 2] = this.pos[rootIdx3 + 2];
        this.vel[rootIdx3] = 0;
        this.vel[rootIdx3 + 1] = 0;
        this.vel[rootIdx3 + 2] = 0;

        for (let s = 1; s < kPts; s++) {
          const t = s / (kPts - 1);
          const idx3 = (g * kPts + s) * 3;
          const px = this.pos[idx3];
          const py = this.pos[idx3 + 1];
          const pz = this.pos[idx3 + 2];

          let vx = this.vel[idx3];
          let vy = this.vel[idx3 + 1] + netGravityY * h;
          let vz = this.vel[idx3 + 2];

          // Quadratic + Stokes anisotropic hydrodynamic/aerodynamic drag + gust-thresholded lift
          this.sampleFieldAt(px, py, pz, params, fluidVec, vectorPoints);
          const prevIdx3 = (g * kPts + s - 1) * 3;
          let tx = px - this.pos[prevIdx3];
          let ty = py - this.pos[prevIdx3 + 1];
          let tz = pz - this.pos[prevIdx3 + 2];
          const tLen = Math.sqrt(tx * tx + ty * ty + tz * tz);
          if (tLen > 1e-5) {
            const invTL = 1.0 / tLen;
            tx *= invTL;
            ty *= invTL;
            tz *= invTL;
          } else {
            tx = 0;
            ty = -1;
            tz = 0;
          }

          const relVx = fluidVec[0] + wakeAirX - vx;
          const relVy = fluidVec[1] + wakeAirY - vy;
          const relVz = fluidVec[2] + wakeAirZ - vz;
          const vDotT = relVx * tx + relVy * ty + relVz * tz;
          const parX = vDotT * tx;
          const parY = vDotT * ty;
          const parZ = vDotT * tz;
          const perpX = relVx - parX;
          const perpY = relVy - parY;
          const perpZ = relVz - parZ;

          const vPerpMag = Math.sqrt(perpX * perpX + perpY * perpY + perpZ * perpZ);
          const vParMag = Math.abs(vDotT);
          // Quadratic-dominant air drag divided by strandWeight so heavy hair hangs naturally in light breezes
          const envScale = (0.28 + 0.72 * t) * h * invAeroMass;
          const linCoef = isLiquid ? 0.38 : 0.10;
          const quadCoef = isLiquid ? 0.68 : 0.48;
          const dragPerp = Math.min(0.76, params.fluidDrag * (linCoef + quadCoef * vPerpMag) * envScale);
          const dragPar = Math.min(0.36, params.fluidDrag * (0.04 + 0.12 * vParMag) * envScale);
          vx += perpX * dragPerp + parX * dragPar;
          vy += perpY * dragPerp + parY * dragPar;
          vz += perpZ * dragPerp + parZ * dragPar;

          // Gentle low-frequency aerodynamic lift only under strong gusts (zero flutter in calm air)
          if (vPerpMag > 1.15) {
            const lx = ty * perpZ - tz * perpY;
            const ly = tz * perpX - tx * perpZ;
            const lz = tx * perpY - ty * perpX;
            const lLen = Math.sqrt(lx * lx + ly * ly + lz * lz) + 1e-5;
            const excessV = vPerpMag - 1.15;
            const lift = 0.055 * excessV * Math.sin(this.time * 0.95 + g * 0.65) * h * t * invAeroMass;
            vx += (lx / lLen) * lift;
            vy += (ly / lLen) * lift;
            vz += (lz / lLen) * lift;
          }

          // Root & nape shape-memory stiffness (holds crown drape & fast-turn stability)
          const mem = params.stiffness * Math.pow(1.0 - t, memExp) * h * invMass;
          vx += (restW[idx3] - px) * mem;
          vy += (restW[idx3 + 1] - py) * mem;
          vz += (restW[idx3 + 2] - pz) * mem;

          // Smooth anterior face-framing field + gentle slim-back shoulder drape
          const lxFace = invM4[0] * px + invM4[4] * py + invM4[8] * pz + invM4[12];
          const lyFace = invM4[1] * px + invM4[5] * py + invM4[9] * pz + invM4[13];
          const lzFace = invM4[2] * px + invM4[6] * py + invM4[10] * pz + invM4[14];
          if (lzFace > -0.005 && lyFace > -0.025 && lyFace < 0.145 && Math.abs(lxFace) < 0.075) {
            const zMask = Math.min(1.0, (lzFace + 0.005) / 0.038);
            const xMask = 1.0 - Math.abs(lxFace) / 0.075;
            const facePush = zMask * xMask * 4.2 * h;
            const sideSign = this.guideSideSign[g];
            vx += headRightX * sideSign * facePush;
            vy += headRightY * sideSign * facePush;
            vz += headRightZ * sideSign * facePush;
          } else if (this.animeSlimDrape && t > 0.35 && Math.abs(lxFace) > 0.095 && lzFace < 0.03) {
            const inwardPull =
              0.75 * (t - 0.35) * Math.min(1.0, (Math.abs(lxFace) - 0.095) / 0.08) * h;
            const inSign = lxFace >= 0 ? -1.0 : 1.0;
            vx += headRightX * inSign * inwardPull;
            vy += headRightY * inSign * inwardPull;
            vz += headRightZ * inSign * inwardPull;
          }

          // Physical short-range Debye-Huckel electrostatic repulsion + wet capillary cohesion
          if (runElec) {
            const elecMask = Math.pow(t, 0.95) * h * invMass;
            let ex = 0;
            let ey = 0;
            let ez = 0;

            const ringBase = g * this.neighborStride;
            for (let n = 0; n < elecStride; n++) {
              const nb = this.neighborRing[ringBase + n];
              if (nb < 0) break;
              const nbIdx3 = (nb * kPts + s) * 3;
              const dx = px - this.pos[nbIdx3];
              const dy = py - this.pos[nbIdx3 + 1];
              const dz = pz - this.pos[nbIdx3 + 2];
              const d2 = dx * dx + dy * dy + dz * dz;
              const dist = Math.sqrt(d2) + 1e-4;

              if (Math.abs(kElec) > 0.001) {
                const fElec = (kElec * 0.0034 * Math.exp(-dist / 0.14)) / (d2 + 0.018);
                ex += (dx / dist) * fElec;
                ey += (dy / dist) * fElec;
                ez += (dz / dist) * fElec;
              }

              if (capillary > 0.001 && dist > 0.012) {
                const fCap = capillary * 1.35 * Math.exp(-dist / 0.09);
                ex -= (dx / dist) * fCap;
                ey -= (dy / dist) * fCap;
                ez -= (dz / dist) * fCap;
              }
            }
            vx += ex * elecMask;
            vy += ey * elecMask;
            vz += ez * elecMask;
          }

          // Interactive cursor fluid brush / vortex
          if (interaction && interaction.active) {
            const dx = px - interaction.point.x;
            const dy = py - interaction.point.y;
            const dz = pz - interaction.point.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            const r2 = interaction.radius * interaction.radius;
            if (d2 < r2 * 2.2) {
              const w = Math.exp(-d2 / r2) * (0.3 + 0.7 * t);
              vx += (interaction.velocity.x * 1.35 + dx * 4.5) * w * h;
              vy += (interaction.velocity.y * 1.35 + dy * 4.5) * w * h;
              vz += (interaction.velocity.z * 1.35 + dz * 4.5) * w * h;
            }
          }

          this.vel[idx3] = vx;
          this.vel[idx3 + 1] = vy;
          this.vel[idx3 + 2] = vz;
        }
      }

      // 2. Fluid viscosity: coherent velocity blending across neighboring guides
      if (params.viscosity > 0.001) {
        this.tmpVel.set(this.vel);
        for (let g = 0; g < numGuides; g++) {
          const ringBase = g * this.neighborStride;
          for (let s = 1; s < kPts; s++) {
            const t = s / (kPts - 1);
            const idx3 = (g * kPts + s) * 3;
            let avgX = 0;
            let avgY = 0;
            let avgZ = 0;
            let count = 0;
            for (let n = 0; n < 4; n++) {
              const nb = this.neighborRing[ringBase + n];
              if (nb < 0) break;
              const nbIdx3 = (nb * kPts + s) * 3;
              avgX += this.tmpVel[nbIdx3];
              avgY += this.tmpVel[nbIdx3 + 1];
              avgZ += this.tmpVel[nbIdx3 + 2];
              count++;
            }
            if (count > 0) {
              const invC = 1.0 / count;
              const blend = Math.min(0.65, params.viscosity * h * (0.2 + 0.8 * t));
              this.vel[idx3] += (avgX * invC - this.tmpVel[idx3]) * blend;
              this.vel[idx3 + 1] += (avgY * invC - this.tmpVel[idx3 + 1]) * blend;
              this.vel[idx3 + 2] += (avgZ * invC - this.tmpVel[idx3 + 2]) * blend;
            }
          }
        }
      }

      // 3. Predict positions
      for (let i = 0; i < this.pos.length; i++) {
        this.prevPos[i] = this.pos[i];
        this.pos[i] += this.vel[i] * h;
      }

      // 4. Graduated Follicle Cone + 2-Pass Cosserat Bending + Monotonic DFTL + Zero-Bounce Collisions
      const dftlDamp = 0.80;
      const margin = fast ? 0.0032 : 0.0048;
      const rootFlex1 = Math.min(0.32, 0.14 + params.stiffness * 0.042);
      const rootFlex2 = Math.min(0.14, 0.04 + params.stiffness * 0.022);
      const baseBend = Math.min(0.38, 0.19 + params.stiffness * 0.035);

      for (let iter = 0; iter < constraintIters; iter++) {
        const isLastIter = iter === constraintIters - 1;
        const doBend = iter < 2;
        for (let g = 0; g < numGuides; g++) {
          const rootIdx3 = g * kPts * 3;
          const r0x = restW[rootIdx3];
          const r0y = restW[rootIdx3 + 1];
          const r0z = restW[rootIdx3 + 2];
          this.pos[rootIdx3] = r0x;
          this.pos[rootIdx3 + 1] = r0y;
          this.pos[rootIdx3 + 2] = r0z;

          // Graduated follicle emergence cone at s=1,2: preserves sleek crown part while allowing buoyant/wind lift
          const s1Idx3 = (g * kPts + 1) * 3;
          this.pos[s1Idx3] += (restW[s1Idx3] - this.pos[s1Idx3]) * rootFlex1;
          this.pos[s1Idx3 + 1] += (restW[s1Idx3 + 1] - this.pos[s1Idx3 + 1]) * rootFlex1;
          this.pos[s1Idx3 + 2] += (restW[s1Idx3 + 2] - this.pos[s1Idx3 + 2]) * rootFlex1;
          if (kPts > 2) {
            const s2Idx3 = (g * kPts + 2) * 3;
            this.pos[s2Idx3] += (restW[s2Idx3] - this.pos[s2Idx3]) * rootFlex2;
            this.pos[s2Idx3 + 1] += (restW[s2Idx3 + 1] - this.pos[s2Idx3 + 1]) * rootFlex2;
            this.pos[s2Idx3 + 2] += (restW[s2Idx3 + 2] - this.pos[s2Idx3 + 2]) * rootFlex2;
          }

          if (isLastIter) {
            const rdx1 = restW[s1Idx3] - r0x;
            const rdy1 = restW[s1Idx3 + 1] - r0y;
            const rdz1 = restW[s1Idx3 + 2] - r0z;
            const rLen1 = this.restSegLen[g * kPts + 1];
            const dx1 = this.pos[s1Idx3] - r0x;
            const dy1 = this.pos[s1Idx3 + 1] - r0y;
            const dz1 = this.pos[s1Idx3 + 2] - r0z;
            const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1 + dz1 * dz1);
            if (rLen1 > 1e-6 && len1 > 1e-6) {
              const invRL1 = 1.0 / rLen1;
              const invL1 = 1.0 / len1;
              const rux = rdx1 * invRL1;
              const ruy = rdy1 * invRL1;
              const ruz = rdz1 * invRL1;
              const ux = dx1 * invL1;
              const uy = dy1 * invL1;
              const uz = dz1 * invL1;
              const cosCone = ux * rux + uy * ruy + uz * ruz;
              const minCos = 0.55;
              if (cosCone < minCos) {
                let pxCone = ux - cosCone * rux;
                let pyCone = uy - cosCone * ruy;
                let pzCone = uz - cosCone * ruz;
                const pLen = Math.sqrt(pxCone * pxCone + pyCone * pyCone + pzCone * pzCone);
                const sinMax = 0.8352;
                if (pLen > 1e-6) {
                  const sCone = sinMax / pLen;
                  pxCone = rux * minCos + pxCone * sCone;
                  pyCone = ruy * minCos + pyCone * sCone;
                  pzCone = ruz * minCos + pzCone * sCone;
                  this.pos[s1Idx3] = r0x + pxCone * rLen1;
                  this.pos[s1Idx3 + 1] = r0y + pyCone * rLen1;
                  this.pos[s1Idx3 + 2] = r0z + pzCone * rLen1;
                } else {
                  this.pos[s1Idx3] = restW[s1Idx3];
                  this.pos[s1Idx3 + 1] = restW[s1Idx3 + 1];
                  this.pos[s1Idx3 + 2] = restW[s1Idx3 + 2];
                }
              }
            }
          }

          // Curl-preserving local Cosserat bending (2 high-gain passes/substep with fast inline sqrt)
          if (doBend) {
            for (let s = 1; s < kPts - 1; s++) {
              const pIdx3 = (g * kPts + s - 1) * 3;
              const cIdx3 = (g * kPts + s) * 3;
              const nIdx3 = (g * kPts + s + 1) * 3;

              const midX = 0.5 * (this.pos[pIdx3] + this.pos[nIdx3]);
              const midY = 0.5 * (this.pos[pIdx3 + 1] + this.pos[nIdx3 + 1]);
              const midZ = 0.5 * (this.pos[pIdx3 + 2] + this.pos[nIdx3 + 2]);

              const rLapX = restW[cIdx3] - 0.5 * (restW[pIdx3] + restW[nIdx3]);
              const rLapY = restW[cIdx3 + 1] - 0.5 * (restW[pIdx3 + 1] + restW[nIdx3 + 1]);
              const rLapZ = restW[cIdx3 + 2] - 0.5 * (restW[pIdx3 + 2] + restW[nIdx3 + 2]);

              let ax = restW[cIdx3] - restW[pIdx3];
              let ay = restW[cIdx3 + 1] - restW[pIdx3 + 1];
              let az = restW[cIdx3 + 2] - restW[pIdx3 + 2];
              const invALen = 1.0 / (Math.sqrt(ax * ax + ay * ay + az * az) + 1e-6);
              ax *= invALen; ay *= invALen; az *= invALen;

              let bx = this.pos[cIdx3] - this.pos[pIdx3];
              let by = this.pos[cIdx3 + 1] - this.pos[pIdx3 + 1];
              let bz = this.pos[cIdx3 + 2] - this.pos[pIdx3 + 2];
              const invBLen = 1.0 / (Math.sqrt(bx * bx + by * by + bz * bz) + 1e-6);
              bx *= invBLen; by *= invBLen; bz *= invBLen;

              const dot = ax * bx + ay * by + az * bz;
              let rotX = rLapX;
              let rotY = rLapY;
              let rotZ = rLapZ;
              if (dot > -0.999) {
                const cx = ay * bz - az * by;
                const cy = az * bx - ax * bz;
                const cz = ax * by - ay * bx;
                const k = 1.0 / (1.0 + dot);
                const cDotV = cx * rLapX + cy * rLapY + cz * rLapZ;
                const crx = cy * rLapZ - cz * rLapY;
                const cry = cz * rLapX - cx * rLapZ;
                const crz = cx * rLapY - cy * rLapX;
                rotX = rLapX * dot + crx + cx * cDotV * k;
                rotY = rLapY * dot + cry + cy * cDotV * k;
                rotZ = rLapZ * dot + crz + cz * cDotV * k;
              }

              const sFrac = s / (kPts - 1);
              const restKeep = this.animeSlimDrape ? 0.92 * (1.0 - 0.65 * sFrac) : 0.92;
              const targetX = midX + rotX * restKeep;
              const targetY = midY + rotY * restKeep;
              const targetZ = midZ + rotZ * restKeep;
              const kMask = baseBend * (1.0 - 0.28 * sFrac);
              this.pos[cIdx3] += (targetX - this.pos[cIdx3]) * kMask;
              this.pos[cIdx3 + 1] += (targetY - this.pos[cIdx3 + 1]) * kMask;
              this.pos[cIdx3 + 2] += (targetZ - this.pos[cIdx3 + 2]) * kMask;
            }
          }

          // Monotonic root-to-tip DFTL inextensibility + consistent per-iteration collider contact
          for (let s = 1; s < kPts; s++) {
            const pIdx3 = (g * kPts + s - 1) * 3;
            const cIdx3 = (g * kPts + s) * 3;
            const targetLen = this.restSegLen[g * kPts + s];

            const dx = this.pos[cIdx3] - this.pos[pIdx3];
            const dy = this.pos[cIdx3 + 1] - this.pos[pIdx3 + 1];
            const dz = this.pos[cIdx3 + 2] - this.pos[pIdx3 + 2];
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            let corrX = 0;
            let corrY = 0;
            let corrZ = 0;
            if (len > 1e-6) {
              const scale = targetLen / len;
              const nx = this.pos[pIdx3] + dx * scale;
              const ny = this.pos[pIdx3 + 1] + dy * scale;
              const nz = this.pos[pIdx3 + 2] + dz * scale;
              corrX = nx - this.pos[cIdx3];
              corrY = ny - this.pos[cIdx3 + 1];
              corrZ = nz - this.pos[cIdx3 + 2];
              this.pos[cIdx3] = nx;
              this.pos[cIdx3 + 1] = ny;
              this.pos[cIdx3 + 2] = nz;
            }
            const hitCollider = this._projectCollidersAt(
              cIdx3,
              margin,
              isLastIter ? contactFriction : 0.0,
              isLastIter
            );
            // Only transfer DFTL momentum on free-hanging segments (prevents resting shoulder chatter)
            if (isLastIter && s > 1 && !hitCollider) {
              const corr2 = corrX * corrX + corrY * corrY + corrZ * corrZ;
              if (corr2 > 1e-7) {
                this.prevPos[pIdx3] -= corrX * dftlDamp * 0.24;
                this.prevPos[pIdx3 + 1] -= corrY * dftlDamp * 0.24;
                this.prevPos[pIdx3 + 2] -= corrZ * dftlDamp * 0.24;
              }
            }
          }
        }
      }

      // 5. Update velocities with heavy-hang calm stiction deadband + internal viscoelastic damping
      const invH = 1.0 / h;
      const damp = 1.0 - Math.min(0.28, params.damping * h);
      const maxSpeed = (fast ? 3.8 : 4.5) / Math.sqrt(addedMass * (0.7 + 0.3 * strandWeight));
      for (let g = 0; g < numGuides; g++) {
        for (let s = 1; s < kPts; s++) {
          const idx3 = (g * kPts + s) * 3;
          let vx = (this.pos[idx3] - this.prevPos[idx3]) * invH * damp;
          let vy = (this.pos[idx3 + 1] - this.prevPos[idx3 + 1]) * invH * damp;
          let vz = (this.pos[idx3 + 2] - this.prevPos[idx3 + 2]) * invH * damp;
          const sp2 = vx * vx + vy * vy + vz * vz;
          if (sp2 < 0.0064) {
            const settle = 0.86 + 0.14 * (sp2 / 0.0064);
            vx *= settle;
            vy *= settle;
            vz *= settle;
          } else if (sp2 > maxSpeed * maxSpeed) {
            const sNorm = maxSpeed / Math.sqrt(sp2);
            vx *= sNorm;
            vy *= sNorm;
            vz *= sNorm;
          }
          this.vel[idx3] = vx;
          this.vel[idx3 + 1] = vy;
          this.vel[idx3 + 2] = vz;
        }
      }

      // 2-pass along-strand internal viscoelastic smoothing: eliminates segment tremor while preserving heavy swing
      const strandVisc = 0.20;
      for (let pass = 0; pass < 2; pass++) {
        this.tmpVel.set(this.vel);
        for (let g = 0; g < numGuides; g++) {
          for (let s = 1; s < kPts - 1; s++) {
            const pIdx3 = (g * kPts + s - 1) * 3;
            const cIdx3 = (g * kPts + s) * 3;
            const nIdx3 = (g * kPts + s + 1) * 3;
            this.vel[cIdx3] += (0.5 * (this.tmpVel[pIdx3] + this.tmpVel[nIdx3]) - this.tmpVel[cIdx3]) * strandVisc;
            this.vel[cIdx3 + 1] += (0.5 * (this.tmpVel[pIdx3 + 1] + this.tmpVel[nIdx3 + 1]) - this.tmpVel[cIdx3 + 1]) * strandVisc;
            this.vel[cIdx3 + 2] += (0.5 * (this.tmpVel[pIdx3 + 2] + this.tmpVel[nIdx3 + 2]) - this.tmpVel[cIdx3 + 2]) * strandVisc;
          }
        }
      }
    }

    // Transform world guide positions back into scalp-local space and upload to GPU DataTexture
    const m = this._invHead.elements;

    for (let g = 0; g < numGuides; g++) {
      for (let s = 0; s < kPts; s++) {
        const idx3 = (g * kPts + s) * 3;
        const wx = this.pos[idx3];
        const wy = this.pos[idx3 + 1];
        const wz = this.pos[idx3 + 2];

        const lx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const ly = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const lz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];

        const vvx = this.vel[idx3];
        const vvy = this.vel[idx3 + 1];
        const vvz = this.vel[idx3 + 2];
        const speed = Math.sqrt(vvx * vvx + vvy * vvy + vvz * vvz);
        const dst = (s * numGuides + g) * 4;
        this.guideSimData[dst] = lx;
        this.guideSimData[dst + 1] = ly;
        this.guideSimData[dst + 2] = lz;
        this.guideSimData[dst + 3] = speed;
      }
    }
    this.guideSimTexture.needsUpdate = true;
  }

  /**
   * Fills a preallocated LineSegments position buffer with current world-space guide curves.
   */
  writeGuideLines(outPositions) {
    let ptr = 0;
    for (let g = 0; g < this.numGuides; g++) {
      for (let s = 0; s < this.k - 1; s++) {
        const a = (g * this.k + s) * 3;
        const b = (g * this.k + s + 1) * 3;
        outPositions[ptr++] = this.pos[a];
        outPositions[ptr++] = this.pos[a + 1];
        outPositions[ptr++] = this.pos[a + 2];
        outPositions[ptr++] = this.pos[b];
        outPositions[ptr++] = this.pos[b + 1];
        outPositions[ptr++] = this.pos[b + 2];
      }
    }
  }

  /**
   * Fills a preallocated Points position buffer with all (numGuides * K) simulated guide vector points.
   */
  writeGuidePoints(outPositions) {
    outPositions.set(this.pos);
  }

  dispose() {
    this.guideSimTexture.dispose();
  }
}
