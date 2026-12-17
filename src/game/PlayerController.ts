import * as THREE from 'three';
import type { WalkStyleId, WorldCollision } from '../types.ts';
import type { AvatarAnimState } from './KimukiAvatar.ts';

export class PlayerController {
  public pos = new THREE.Vector3(0, 0.05, 4.5);
  public vel = new THREE.Vector3(0, 0, 0);
  public yawDeg = 0;

  public grounded = true;
  public jumpsLeft = 2;
  public isSwimming = false;
  public spiderMode = false;
  public isWallCrawling = false;
  public wallNormal = new THREE.Vector3(0, 0, 1);
  public hoverboardActive = false;
  public walkStyle: WalkStyleId = 'relaxed';
  public agilityMultiplier = 1.0;
  public jumpMultiplier = 1.0;
  public combatFaceTimer = 0;
  public onFootstep?: () => void;
  public onLand?: () => void;

  public webLineMesh: THREE.Mesh;
  private webLineTtl = 0;

  // Walk-to-point navigation target from mouse click
  public walkTarget: THREE.Vector3 | null = null;
  public walkTargetLabel = '';
  private walkTargetTimer = 0;
  private walkTargetLastDist = Infinity;
  private walkTargetStuckTimer = 0;

  private readonly gravity = -15.5;
  private readonly oceanY = -0.35;

  private readonly puffPool: Array<{
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    ttl: number;
    maxTtl: number;
    baseScale: number;
    maxAlpha: number;
  }> = [];
  private puffCursor = 0;
  private footstepTimer = 0;
  private dashTrailTimer = 0;
  private footPhase = 1;

  constructor(private readonly scene: THREE.Scene) {
    this.webLineMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 1, 6),
      new THREE.MeshBasicMaterial({ color: '#e8fbff' })
    );
    this.webLineMesh.visible = false;
    this.scene.add(this.webLineMesh);

    const puffGeo = new THREE.SphereGeometry(0.11, 7, 7);
    for (let i = 0; i < 32; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#eff6fb',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.puffPool.push({
        mesh,
        vel: new THREE.Vector3(),
        ttl: 0,
        maxTtl: 0.4,
        baseScale: 1,
        maxAlpha: 0.45,
      });
    }
  }

  private spawnPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: string,
    baseScale = 0.85,
    maxAlpha = 0.48,
    life = 0.42
  ): void {
    const p = this.puffPool[this.puffCursor];
    this.puffCursor = (this.puffCursor + 1) % this.puffPool.length;
    p.mesh.position.set(x, y, z);
    p.mesh.scale.setScalar(baseScale * 0.55);
    const mat = p.mesh.material as THREE.MeshBasicMaterial;
    mat.color.set(colorHex);
    mat.opacity = maxAlpha;
    p.mesh.visible = true;
    p.vel.set(vx, vy, vz);
    p.ttl = life;
    p.maxTtl = life;
    p.baseScale = baseScale;
    p.maxAlpha = maxAlpha;
  }

  private spawnPuffRing(
    x: number,
    y: number,
    z: number,
    count: number,
    colorA: string,
    colorB: string,
    radialSpeed: number,
    upSpeed: number,
    baseScale: number,
    maxAlpha: number,
    life: number
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = radialSpeed * (0.75 + Math.random() * 0.45);
      this.spawnPuff(
        x + Math.cos(ang) * 0.14,
        y + 0.06,
        z + Math.sin(ang) * 0.14,
        Math.cos(ang) * spd,
        upSpeed * (0.7 + Math.random() * 0.5),
        Math.sin(ang) * spd,
        i % 2 === 0 ? colorA : colorB,
        baseScale * (0.8 + Math.random() * 0.4),
        maxAlpha,
        life
      );
    }
  }

  private updatePuffs(dt: number): void {
    for (const p of this.puffPool) {
      if (p.ttl <= 0) continue;
      p.ttl -= dt;
      if (p.ttl <= 0) {
        p.mesh.visible = false;
        continue;
      }
      const progress = 1 - p.ttl / p.maxTtl;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - 3.8 * dt));
      const grow = p.baseScale * (0.6 + progress * 1.35);
      p.mesh.scale.setScalar(grow);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = p.maxAlpha * Math.pow(1 - progress, 1.35);
    }
  }

  public setWalkTarget(pt: THREE.Vector3 | null, label = ''): void {
    this.walkTarget = pt;
    this.walkTargetLabel = label;
    this.walkTargetTimer = 0;
    this.walkTargetLastDist = Infinity;
    this.walkTargetStuckTimer = 0;
  }

  public applyCombatImpulse(dirX: number, dirZ: number, speed: number, airHang = false): void {
    this.setWalkTarget(null);
    this.vel.x = dirX * speed;
    this.vel.z = dirZ * speed;
    if (airHang && !this.grounded && !this.isSwimming) {
      this.vel.y = Math.max(this.vel.y, 2.6);
    }
  }

  public teleportTo(x: number, y: number, z: number, clearVelocity = true): void {
    this.pos.set(x, y, z);
    if (clearVelocity) this.vel.set(0, 0, 0);
    this.isWallCrawling = false;
    this.setWalkTarget(null);
    this.grounded = true;
    this.jumpsLeft = 2;
    this.dashTrailTimer = 0;
  }

  public jump(): boolean {
    if (this.isWallCrawling) {
      // Wall kick outward & upward cleanly
      this.isWallCrawling = false;
      this.vel.x = this.wallNormal.x * 6.5;
      this.vel.z = this.wallNormal.z * 6.5;
      this.vel.y = 8.4;
      this.grounded = false;
      this.jumpsLeft = 1;
      this.spawnPuffRing(this.pos.x, this.pos.y + 0.4, this.pos.z, 6, '#e8fbff', '#9beeff', 1.8, 0.9, 0.85, 0.5, 0.4);
      return true;
    }
    if (this.grounded || this.isSwimming || this.jumpsLeft > 0) {
      const wasGround = this.grounded;
      this.vel.y = (this.grounded ? 8.2 : 7.4) * this.jumpMultiplier;
      this.grounded = false;
      this.isSwimming = false;
      this.jumpsLeft = Math.max(0, (wasGround ? 1 : this.jumpsLeft - 1));
      this.spawnPuffRing(
        this.pos.x,
        this.pos.y,
        this.pos.z,
        wasGround ? 6 : 5,
        wasGround ? '#efe8dc' : '#8ef5ff',
        '#c2f8ff',
        wasGround ? 1.65 : 1.95,
        wasGround ? 0.65 : 0.45,
        wasGround ? 0.82 : 0.72,
        wasGround ? 0.44 : 0.54,
        0.4
      );
      return true;
    }
    return false;
  }

  public webZipOrDash(
    world: WorldCollision,
    camYawDeg: number,
    onZip?: (msg: string) => void
  ): void {
    const yawRad = THREE.MathUtils.degToRad(camYawDeg);
    const aimDir = new THREE.Vector3(-Math.sin(yawRad), 0.14, -Math.cos(yawRad)).normalize();

    if (this.spiderMode) {
      const origin = new THREE.Vector3(this.pos.x, this.pos.y + 1.25, this.pos.z);
      const hit = world.raycastWall(origin, aimDir, 28.0);
      if (hit) {
        // Show glowing 3D web tether from Kimuki to anchor!
        this.showWebLine(origin, hit.point);
        this.spawnPuffRing(this.pos.x, this.pos.y + 0.4, this.pos.z, 7, '#a8f8ff', '#ffffff', 2.4, 1.1, 0.9, 0.55, 0.42);
        this.dashTrailTimer = 0.24;
        const pull = hit.point.clone().sub(origin);
        const d = pull.length();
        pull.normalize();
        const step = Math.min(d - 0.85, 8.5);
        this.pos.addScaledVector(pull, Math.max(1.5, step));
        this.vel.set(pull.x * 8.5, Math.max(5.5, pull.y * 8.5), pull.z * 8.5);
        this.grounded = false;
        this.jumpsLeft = 1;
        onZip?.('Web-Zip Anchor!');
        return;
      }
    }

    // Super Dash burst forward
    const faceRad = THREE.MathUtils.degToRad(this.yawDeg);
    const fx = Math.sin(faceRad);
    const fz = Math.cos(faceRad);
    this.vel.x = fx * 14.0;
    this.vel.z = fz * 14.0;
    if (!this.grounded) this.vel.y = Math.max(this.vel.y, 2.2);
    this.spawnPuffRing(this.pos.x, this.pos.y + 0.2, this.pos.z, 7, '#7ef5ff', '#f3e9ff', 2.3, 0.85, 0.9, 0.52, 0.38);
    this.dashTrailTimer = 0.26;
    onZip?.(this.spiderMode ? 'Web-Dash!' : 'Super-Dash!');
  }

  private showWebLine(a: THREE.Vector3, b: THREE.Vector3): void {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const delta = b.clone().sub(a);
    const len = delta.length();
    this.webLineMesh.position.copy(mid);
    this.webLineMesh.scale.set(1, len, 1);
    this.webLineMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    this.webLineMesh.visible = true;
    this.webLineTtl = 0.28;
  }

  public update(
    dt: number,
    moveInput: THREE.Vector2,
    sprint: boolean,
    world: WorldCollision,
    isSailing: boolean,
    isRailGrinding: boolean,
    onArrival?: (label: string) => void
  ): AvatarAnimState {
    this.updatePuffs(dt);
    if (this.combatFaceTimer > 0) this.combatFaceTimer = Math.max(0, this.combatFaceTimer - dt);

    if (this.webLineTtl > 0) {
      this.webLineTtl -= dt;
      if (this.webLineTtl <= 0) this.webLineMesh.visible = false;
    }

    if (isSailing) return 'sail';
    if (isRailGrinding) return 'grind';

    // Determine horizontal intent (WASD/Gamepad overrides click-walk target)
    let wishX = moveInput.x;
    let wishZ = moveInput.y;
    const manualInput = Math.hypot(wishX, wishZ) > 0.04;
    if (manualInput) {
      this.setWalkTarget(null);
    } else if (this.walkTarget) {
      const dx = this.walkTarget.x - this.pos.x;
      const dz = this.walkTarget.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      this.walkTargetTimer += dt;
      if (dist < this.walkTargetLastDist - 0.08) {
        this.walkTargetLastDist = dist;
        this.walkTargetStuckTimer = 0;
      } else {
        this.walkTargetStuckTimer += dt;
      }
      if (dist < 0.45) {
        const lbl = this.walkTargetLabel;
        this.setWalkTarget(null);
        if (lbl) onArrival?.(lbl);
      } else if (this.walkTargetStuckTimer > 0.55 || this.walkTargetTimer > 4.5) {
        // Cancel stalled click-walk automatically so we never push forward endlessly
        this.setWalkTarget(null);
      } else {
        wishX = dx / dist;
        wishZ = dz / dist;
      }
    }

    const baseSpeed =
      (this.hoverboardActive
        ? 14.5
        : this.spiderMode
          ? sprint
            ? 12.2
            : 8.6
          : sprint
            ? 8.8
            : 5.2) * this.agilityMultiplier;

    if (Math.hypot(wishX, wishZ) > 0.04 && this.combatFaceTimer <= 0) {
      const targetYaw = (THREE.MathUtils.radToDeg(Math.atan2(wishX, wishZ)) + 360) % 360;
      const diff = ((targetYaw - this.yawDeg + 540) % 360) - 180;
      const turnRate = this.hoverboardActive ? 9.5 : this.grounded ? 14.0 : 8.5;
      this.yawDeg = (this.yawDeg + diff * Math.min(1, turnRate * dt) + 360) % 360;
    }

    // ---- Spider-Man Wall Crawl Probe ----
    if (this.spiderMode && this.isWallCrawling && !manualInput) {
      // Hold steady on the wall instead of auto-climbing when keys are released
      this.vel.set(0, 0, 0);
      return 'crawl';
    }
    if (this.spiderMode && manualInput) {
      if (this.isWallCrawling && wishX * this.wallNormal.x + wishZ * this.wallNormal.z > 0.45) {
        // Detach cleanly when steering away from the wall
        this.isWallCrawling = false;
      } else {
        const rayDir = new THREE.Vector3(wishX, 0, wishZ).normalize();
        const hit = world.raycastWall(
          new THREE.Vector3(this.pos.x, this.pos.y + 0.9, this.pos.z),
          rayDir,
          0.95
        );
        if (hit && this.pos.y < hit.maxTopY - 0.1) {
          this.isWallCrawling = true;
          this.wallNormal.copy(hit.normal);
          this.grounded = false;
          this.jumpsLeft = 2;
        } else if (this.isWallCrawling) {
          // Reached rooftop lip -> automatic clean mantle onto roof!
          const forward = this.wallNormal.clone().multiplyScalar(-0.75);
          const testTop = world.getGroundHeight(this.pos.x + forward.x, this.pos.z + forward.z, this.pos.y + 2.2);
          if (testTop > this.pos.y - 0.6) {
            this.pos.x += forward.x;
            this.pos.z += forward.z;
            this.pos.y = testTop + 0.05;
            this.vel.set(0, 0, 0);
            this.grounded = true;
          }
          this.isWallCrawling = false;
        }
      }
    } else if (!this.spiderMode) {
      this.isWallCrawling = false;
    }

    if (this.isWallCrawling) {
      // Tangent lateral slide along wall + upward climb
      const climbSpeed = sprint ? 9.5 : 6.4;
      this.pos.y += climbSpeed * dt;
      this.vel.set(0, climbSpeed, 0);
      return 'crawl';
    }

    // ---- Standard Ground / Air / Swim Physics ----
    const wasGrounded = this.grounded;
    const preLandingVelY = this.vel.y;
    const targetVx = wishX * baseSpeed;
    const targetVz = wishZ * baseSpeed;
    const accel = this.grounded ? 14.0 : 5.5;
    this.vel.x += (targetVx - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (targetVz - this.vel.z) * Math.min(1, accel * dt);

    if (!this.grounded && !this.isSwimming) {
      this.vel.y += this.gravity * dt;
    }

    const nextX = THREE.MathUtils.clamp(this.pos.x + this.vel.x * dt, -140, 140);
    const nextZ = THREE.MathUtils.clamp(this.pos.z + this.vel.z * dt, -140, 140);
    const [rx, rz] = world.resolveHorizontal(nextX, this.pos.y, nextZ, 0.36);
    this.pos.x = rx;
    this.pos.z = rz;
    this.pos.y += this.vel.y * dt;

    const inWater = world.isOpenWater(this.pos.x, this.pos.z);
    const groundY = world.getGroundHeight(this.pos.x, this.pos.z, this.pos.y);

    if (inWater && this.pos.y <= this.oceanY + 0.15) {
      this.pos.y = this.oceanY;
      this.vel.y = 0;
      this.isSwimming = true;
      this.grounded = false;
      this.jumpsLeft = 2;
    } else {
      this.isSwimming = false;
      if (this.pos.y <= groundY + 0.02 && this.vel.y <= 0.25) {
        this.pos.y = groundY;
        this.vel.y = 0;
        this.grounded = true;
        this.jumpsLeft = 2;
        if (!wasGrounded && preLandingVelY < -2.4) {
          this.spawnPuffRing(this.pos.x, this.pos.y, this.pos.z, 7, '#efe8dc', '#b8f7ff', 1.85, 0.55, 0.85, 0.44, 0.42);
          this.onLand?.();
        }
      } else {
        this.grounded = false;
      }
    }

    const xzSpeed = Math.hypot(this.vel.x, this.vel.z);

    if (this.dashTrailTimer > 0) {
      this.dashTrailTimer -= dt;
      this.spawnPuff(
        this.pos.x + (Math.random() - 0.5) * 0.28,
        this.pos.y + 0.25 + Math.random() * 0.45,
        this.pos.z + (Math.random() - 0.5) * 0.28,
        -this.vel.x * 0.12,
        0.55,
        -this.vel.z * 0.12,
        Math.random() > 0.4 ? '#8ef5ff' : '#f4e6ff',
        0.62,
        0.48,
        0.32
      );
    } else if (this.grounded && !this.isSwimming && !this.hoverboardActive && xzSpeed > 1.8) {
      this.footstepTimer -= dt * (xzSpeed / 5.0);
      if (this.footstepTimer <= 0) {
        this.footstepTimer = 0.34;
        this.footPhase *= -1;
        this.onFootstep?.();
        const sideRad = THREE.MathUtils.degToRad(this.yawDeg + 90);
        const fx = this.pos.x + Math.sin(sideRad) * 0.12 * this.footPhase;
        const fz = this.pos.z + Math.cos(sideRad) * 0.12 * this.footPhase;
        this.spawnPuff(fx, this.pos.y + 0.04, fz, 0, 0.42, 0, '#ede5d8', 0.55, 0.32, 0.34);
      }
    }

    if (this.isSwimming) return 'swim';
    if (this.hoverboardActive) return 'hoverboard';
    if (!this.grounded) return 'jump';
    if (xzSpeed > 6.2) return 'run';
    if (xzSpeed > 0.35) return 'walk';
    return 'idle';
  }
}
