import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import type { AvatarAnimState, KimukiAvatar } from '../game/KimukiAvatar.ts';
import type { WalkStyleId } from '../types.ts';

export interface AnatomicalViolation {
  gate:
    | 'A1_torso_penetration'
    | 'A1_sagittal_pierce'
    | 'A2_cross_midline_elbow'
    | 'A2_wrong_side_reach'
    | 'A3_arm_hyperext'
    | 'A3_wrist_overbend'
    | 'A3_backward_knee'
    | 'A4_head_overrotate'
    | 'A4_gimbal_snap';
  shot: string;
  side: 'Left' | 'Right' | 'Center';
  bone: string;
  frame: number;
  detail: string;
}

export interface ShotQaSummary {
  shot: string;
  framesSampled: number;
  passed: boolean;
  minEllipsoidU: number;
  maxWristBendDeg: number;
  maxHeadYawDeg: number;
  maxHeadPitchDeg: number;
  violationCount: number;
  firstViolation?: string;
}

export interface AnatomicalQaReport {
  passed: boolean;
  totalShots: number;
  failingShots: number;
  totalViolations: number;
  shots: ShotQaSummary[];
  violations: AnatomicalViolation[];
}

interface TorsoFrame {
  ctr: THREE.Vector3;
  left: THREE.Vector3;
  fwd: THREE.Vector3;
  up: THREE.Vector3;
  rx: number;
  ry: number;
  rz: number;
  shHalf: number;
}

const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpQ1 = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpEul = new THREE.Euler(0, 0, 0, 'YXZ');

function worldPos(node: THREE.Object3D | null | undefined, out = new THREE.Vector3()): THREE.Vector3 | null {
  if (!node) return null;
  node.getWorldPosition(out);
  return out;
}

function getBone(vrm: VRM, name: VRMHumanBoneName): THREE.Object3D | null {
  return vrm.humanoid?.getRawBoneNode(name) ?? vrm.humanoid?.getNormalizedBoneNode(name) ?? null;
}

function buildTorsoFrame(vrm: VRM, rootObj: THREE.Object3D): TorsoFrame | null {
  const bSp = getBone(vrm, 'spine') ?? getBone(vrm, 'hips');
  const bNk = getBone(vrm, 'neck') ?? getBone(vrm, 'upperChest') ?? getBone(vrm, 'chest');
  const bLA = getBone(vrm, 'leftUpperArm');
  const bRA = getBone(vrm, 'rightUpperArm');
  if (!bSp || !bNk || !bLA || !bRA) return null;

  const pBot = worldPos(bSp, new THREE.Vector3())!;
  const pTop = worldPos(bNk, new THREE.Vector3())!;
  const pL = worldPos(bLA, new THREE.Vector3())!;
  const pR = worldPos(bRA, new THREE.Vector3())!;

  const up = pTop.clone().sub(pBot);
  const hTorso = Math.max(0.25, up.length());
  up.normalize();

  const leftRaw = pL.clone().sub(pR);
  const shoulderW = Math.max(0.22, leftRaw.length());
  const left = leftRaw.clone().addScaledVector(up, -leftRaw.dot(up));
  if (left.lengthSq() < 1e-8) return null;
  left.normalize();

  // In right-handed Three.js world space: +Left (+X when facing +Z) x +Up (+Y) = +Forward (+Z out of sternum).
  // Purely intrinsic to the live skeleton so 360° spins and somersaults stay exact!
  const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  void rootObj;

  const shHalf = 0.5 * shoulderW;
  const rx = 0.8 * shHalf;
  const ry = Math.max(0.095, 0.27 * hTorso);
  const rz = 0.52 * hTorso;
  const ctr = pBot.clone().add(pTop).multiplyScalar(0.5);

  return { ctr, left, fwd, up, rx, ry, rz, shHalf };
}

function toTorsoCoords(tf: TorsoFrame, p: THREE.Vector3): [number, number, number] {
  const d = tmpV1.copy(p).sub(tf.ctr);
  return [d.dot(tf.left), d.dot(tf.fwd), d.dot(tf.up)];
}

function ellipsoidU(tf: TorsoFrame, p: THREE.Vector3): { u: number; dx: number; df: number; dz: number } {
  const [dx, df, dz] = toTorsoCoords(tf, p);
  const u = Math.sqrt((dx / tf.rx) ** 2 + (df / tf.ry) ** 2 + (dz / tf.rz) ** 2);
  return { u, dx, df, dz };
}

function segmentPiercesSagittalCore(
  tf: TorsoFrame,
  a: THREE.Vector3,
  b: THREE.Vector3
): { pierced: boolean; dfC: number; dzC: number } {
  const [ax, af, az] = toTorsoCoords(tf, a);
  const [bx, bf, bz] = toTorsoCoords(tf, b);
  if ((ax === 0 && Math.abs(ax - bx) < 1e-6) || ax * bx > 0) {
    return { pierced: false, dfC: 0, dzC: 0 };
  }
  const denom = ax - bx;
  if (Math.abs(denom) < 1e-6) return { pierced: false, dfC: 0, dzC: 0 };
  const t = Math.max(0, Math.min(1, ax / denom));
  const dfC = af + t * (bf - af);
  const dzC = az + t * (bz - az);
  const insideZ = Math.abs(dzC) <= 1.05 * tf.rz;
  const insideF = dfC >= -1.05 * tf.ry && dfC <= 0.85 * tf.ry;
  return { pierced: insideZ && insideF, dfC, dzC };
}

export interface AuditSampleMetrics {
  violations: AnatomicalViolation[];
  minEllipsoidU: number;
  maxWristBendDeg: number;
  maxHeadYawDeg: number;
  maxHeadPitchDeg: number;
}

export function auditVrmFrame(
  vrm: VRM,
  rootObj: THREE.Object3D,
  shot: string,
  frame: number,
  prevQuats: Map<string, THREE.Quaternion>,
  wristOverbends: Map<'Left' | 'Right', Array<{ frame: number; deg: number }>>
): AuditSampleMetrics {
  const violations: AnatomicalViolation[] = [];
  let minEllipsoidU = 99;
  let maxWristBendDeg = 0;
  let maxHeadYawDeg = 0;
  let maxHeadPitchDeg = 0;

  rootObj.updateMatrixWorld(true);
  const tf = buildTorsoFrame(vrm, rootObj);
  if (!tf) return { violations, minEllipsoidU, maxWristBendDeg, maxHeadYawDeg, maxHeadPitchDeg };

  const sides: Array<{
    label: 'Left' | 'Right';
    sgn: number;
    ua: VRMHumanBoneName;
    la: VRMHumanBoneName;
    hd: VRMHumanBoneName;
    mid: VRMHumanBoneName;
  }> = [
    { label: 'Left', sgn: +1, ua: 'leftUpperArm', la: 'leftLowerArm', hd: 'leftHand', mid: 'leftMiddleProximal' },
    { label: 'Right', sgn: -1, ua: 'rightUpperArm', la: 'rightLowerArm', hd: 'rightHand', mid: 'rightMiddleProximal' },
  ];

  for (const s of sides) {
    const pSh = worldPos(getBone(vrm, s.ua), new THREE.Vector3());
    const pEl = worldPos(getBone(vrm, s.la), new THREE.Vector3());
    const pWr = worldPos(getBone(vrm, s.hd), new THREE.Vector3());
    if (!pSh || !pEl || !pWr) continue;

    // A1.1: Torso Ellipsoid Penetration
    let sideMinU = 99;
    let minBone = '';
    let wdx = 0, wdf = 0, wdz = 0;
    const segs: Array<[string, THREE.Vector3, THREE.Vector3, number[]]> = [
      [`${s.label}UpperArm`, pSh, pEl, [0.38, 0.58, 0.78, 1.0]],
      [`${s.label}LowerArm`, pEl, pWr, [0.0, 0.25, 0.5, 0.75, 1.0]],
    ];
    for (const [bTag, a, b, ts] of segs) {
      for (const t of ts) {
        tmpV2.copy(a).lerp(b, t);
        const res = ellipsoidU(tf, tmpV2);
        if (res.u < sideMinU) {
          sideMinU = res.u;
          minBone = bTag;
          wdx = res.dx;
          wdf = res.df;
          wdz = res.dz;
        }
      }
    }
    if (sideMinU < minEllipsoidU) minEllipsoidU = sideMinU;
    if (sideMinU < 0.85) {
      violations.push({
        gate: 'A1_torso_penetration',
        shot,
        side: s.label,
        bone: minBone,
        frame,
        detail: `ellipsoid_u=${sideMinU.toFixed(3)} (<0.85) at dx=${wdx.toFixed(3)}, df=${wdf.toFixed(3)}, dz=${wdz.toFixed(3)}`,
      });
    }

    // A1.2: Sagittal Midline Core Piercing
    for (const [bTag, a, b] of [
      [`${s.label}UpperArm`, pSh, pEl],
      [`${s.label}LowerArm`, pEl, pWr],
    ] as Array<[string, THREE.Vector3, THREE.Vector3]>) {
      const sp = segmentPiercesSagittalCore(tf, a, b);
      if (sp.pierced) {
        violations.push({
          gate: 'A1_sagittal_pierce',
          shot,
          side: s.label,
          bone: bTag,
          frame,
          detail: `segment crosses dx=0 inside chest (df=${sp.dfC.toFixed(3)}m, dz=${sp.dzC.toFixed(3)}m)`,
        });
      }
    }

    // A2: Cross-Midline Elbow & Wrong-Side Reach
    const [elDx, elDf] = toTorsoCoords(tf, pEl);
    const [wrDx, wrDf, wrDz] = toTorsoCoords(tf, pWr);
    const elSideProj = elDx * s.sgn;
    const wrSideProj = wrDx * s.sgn;
    if (elSideProj < -0.025) {
      violations.push({
        gate: 'A2_cross_midline_elbow',
        shot,
        side: s.label,
        bone: `${s.label}LowerArm`,
        frame,
        detail: `elbow crossed midline by ${(-elSideProj).toFixed(3)}m (el_dx=${elDx.toFixed(3)}, el_df=${elDf.toFixed(3)})`,
      });
    }
    if (wrSideProj < -0.10 && wrDf < 0.20 && Math.abs(wrDz) < 1.15 * tf.rz) {
      violations.push({
        gate: 'A2_wrong_side_reach',
        shot,
        side: s.label,
        bone: `${s.label}Hand`,
        frame,
        detail: `wrist reached across chest without clearance (wr_dx=${wrDx.toFixed(3)}, wr_df=${wrDf.toFixed(3)})`,
      });
    }

    // A3.1: Severe Arm Hyperextension
    const lenU = Math.max(1e-4, pEl.distanceTo(pSh));
    const lenF = Math.max(1e-4, pWr.distanceTo(pEl));
    const ext = pWr.distanceTo(pSh) / (lenU + lenF);
    if (ext > 0.9992) {
      violations.push({
        gate: 'A3_arm_hyperext',
        shot,
        side: s.label,
        bone: `${s.label}LowerArm`,
        frame,
        detail: `arm extension=${ext.toFixed(4)} (>0.9992)`,
      });
    }

    // A3.2: Wrist Overbend (> 78 deg)
    const pMid = worldPos(getBone(vrm, s.mid), new THREE.Vector3());
    if (pMid && pWr.distanceTo(pEl) > 1e-4 && pMid.distanceTo(pWr) > 1e-4) {
      const vFa = tmpV2.copy(pWr).sub(pEl).normalize();
      const vHd = tmpV3.copy(pMid).sub(pWr).normalize();
      const deg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(vFa.dot(vHd), -1, 1)));
      if (deg > maxWristBendDeg) maxWristBendDeg = deg;
      if (deg > 78.0) {
        const arr = wristOverbends.get(s.label) ?? [];
        arr.push({ frame, deg });
        wristOverbends.set(s.label, arr);
      }
    }
  }

  // A3.3: Backward Knee Flip
  for (const leg of [
    { label: 'Left' as const, ul: 'leftUpperLeg' as VRMHumanBoneName, ll: 'leftLowerLeg' as VRMHumanBoneName, ft: 'leftFoot' as VRMHumanBoneName },
    { label: 'Right' as const, ul: 'rightUpperLeg' as VRMHumanBoneName, ll: 'rightLowerLeg' as VRMHumanBoneName, ft: 'rightFoot' as VRMHumanBoneName },
  ]) {
    const pHip = worldPos(getBone(vrm, leg.ul), new THREE.Vector3());
    const pKnee = worldPos(getBone(vrm, leg.ll), new THREE.Vector3());
    const pAnk = worldPos(getBone(vrm, leg.ft), new THREE.Vector3());
    if (!pHip || !pKnee || !pAnk) continue;
    const chord = pAnk.clone().sub(pHip);
    if (chord.length() > 0.15) {
      const v1 = pKnee.clone().sub(pHip).normalize();
      const v2 = pAnk.clone().sub(pKnee).normalize();
      const bendDeg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(v1.dot(v2), -1, 1)));
      if (bendDeg > 18.0) {
        const tProj = pKnee.clone().sub(pHip).dot(chord) / chord.lengthSq();
        const mid = pHip.clone().lerp(pAnk, tProj);
        const kneeFwd = pKnee.clone().sub(mid).dot(tf.fwd);
        if (kneeFwd < -0.035) {
          violations.push({
            gate: 'A3_backward_knee',
            shot,
            side: leg.label,
            bone: `${leg.label}LowerLeg`,
            frame,
            detail: `knee bends backward by ${(-kneeFwd).toFixed(3)}m at bend=${bendDeg.toFixed(1)}deg`,
          });
        }
      }
    }
  }

  // A4.1: Head Over-Rotation vs Chest/Spine (using normalized bone rotations which are relative to rest!)
  const nChest = vrm.humanoid.getNormalizedBoneNode('chest');
  const nNeck = vrm.humanoid.getNormalizedBoneNode('neck');
  const nHead = vrm.humanoid.getNormalizedBoneNode('head');
  if (nHead) {
    tmpQ1.copy(nHead.quaternion);
    if (nNeck) tmpQ1.premultiply(nNeck.quaternion);
    tmpEul.setFromQuaternion(tmpQ1, 'YXZ');
    const yawD = Math.abs(THREE.MathUtils.radToDeg(tmpEul.y));
    const pitchD = Math.abs(THREE.MathUtils.radToDeg(tmpEul.x));
    maxHeadYawDeg = Math.max(maxHeadYawDeg, yawD);
    maxHeadPitchDeg = Math.max(maxHeadPitchDeg, pitchD);
    if (yawD > 95.0 || pitchD > 68.0) {
      violations.push({
        gate: 'A4_head_overrotate',
        shot,
        side: 'Center',
        bone: 'head',
        frame,
        detail: `head relative yaw=${yawD.toFixed(1)}deg, pitch=${pitchD.toFixed(1)}deg`,
      });
    }
  }
  void nChest;

  // A4.2: Frame-to-Frame Gimbal Snap (> 145 deg)
  const checkBones: VRMHumanBoneName[] = [
    'chest',
    'head',
    'leftUpperArm',
    'leftLowerArm',
    'rightUpperArm',
    'rightLowerArm',
  ];
  for (const bName of checkBones) {
    const node = vrm.humanoid.getNormalizedBoneNode(bName);
    if (!node) continue;
    const qCur = node.quaternion.clone().normalize();
    const key = `${shot}:${bName}`;
    const qPrev = prevQuats.get(key);
    if (qPrev) {
      const dot = Math.min(1, Math.max(-1, Math.abs(qCur.dot(qPrev))));
      const ang = THREE.MathUtils.radToDeg(2 * Math.acos(dot));
      if (ang > 145.0) {
        violations.push({
          gate: 'A4_gimbal_snap',
          shot,
          side: 'Center',
          bone: bName,
          frame,
          detail: `frame-to-frame joint rotation snap of ${ang.toFixed(1)}deg`,
        });
      }
    }
    prevQuats.set(key, qCur);
  }

  return { violations, minEllipsoidU, maxWristBendDeg, maxHeadYawDeg, maxHeadPitchDeg };
}

export interface QaShotSpec {
  id: string;
  frames: number;
  step: (frameIdx: number, totalFrames: number) => void;
}

export function runShotSuite(vrm: VRM, rootObj: THREE.Object3D, specs: QaShotSpec[]): AnatomicalQaReport {
  const allViolations: AnatomicalViolation[] = [];
  const shots: ShotQaSummary[] = [];

  for (const spec of specs) {
    const prevQuats = new Map<string, THREE.Quaternion>();
    const wristOverbends = new Map<'Left' | 'Right', Array<{ frame: number; deg: number }>>();
    const shotViolations: AnatomicalViolation[] = [];
    let minU = 99;
    let maxWr = 0;
    let maxHy = 0;
    let maxHp = 0;

    for (let f = 0; f < spec.frames; f++) {
      spec.step(f, spec.frames);
      const m = auditVrmFrame(vrm, rootObj, spec.id, f, prevQuats, wristOverbends);
      shotViolations.push(...m.violations);
      if (m.minEllipsoidU < minU) minU = m.minEllipsoidU;
      if (m.maxWristBendDeg > maxWr) maxWr = m.maxWristBendDeg;
      if (m.maxHeadYawDeg > maxHy) maxHy = m.maxHeadYawDeg;
      if (m.maxHeadPitchDeg > maxHp) maxHp = m.maxHeadPitchDeg;
    }

    // Aggregate A3_wrist_overbend (>= 8 sampled frames > 78 deg, or >= 50% of short action shots)
    const sustainThreshold = Math.min(8, Math.max(4, Math.floor(spec.frames * 0.45)));
    for (const [side, list] of wristOverbends.entries()) {
      if (list.length >= sustainThreshold) {
        const worst = list.reduce((a, b) => (b.deg > a.deg ? b : a), list[0]);
        shotViolations.push({
          gate: 'A3_wrist_overbend',
          shot: spec.id,
          side,
          bone: `${side}Hand`,
          frame: worst.frame,
          detail: `sustained wrist bend >78deg across ${list.length}/${spec.frames} frames (max=${worst.deg.toFixed(1)}deg at f=${worst.frame})`,
        });
      }
    }

    allViolations.push(...shotViolations);
    shots.push({
      shot: spec.id,
      framesSampled: spec.frames,
      passed: shotViolations.length === 0,
      minEllipsoidU: Number(minU.toFixed(3)),
      maxWristBendDeg: Number(maxWr.toFixed(1)),
      maxHeadYawDeg: Number(maxHy.toFixed(1)),
      maxHeadPitchDeg: Number(maxHp.toFixed(1)),
      violationCount: shotViolations.length,
      firstViolation: shotViolations[0] ? `${shotViolations[0].gate}: ${shotViolations[0].detail}` : undefined,
    });
  }

  const failingShots = shots.filter((s) => !s.passed).length;
  return {
    passed: allViolations.length === 0,
    totalShots: shots.length,
    failingShots,
    totalViolations: allViolations.length,
    shots,
    violations: allViolations,
  };
}

export function buildKimukiQaSpecs(
  avatar: KimukiAvatar,
  applyCutscenePose: (style: 'ready' | 'salute' | 'hip' | 'relief' | 'calm', elapsed: number, progress: number, dt: number) => void,
  applySofaRemotePose: (t: number, dt: number) => void
): QaShotSpec[] {
  const dt = 1 / 30;
  const resetPose = () => {
    avatar.sceneRig?.humanoid?.resetNormalizedPose();
    avatar.modelPivot.rotation.set(0, 0, 0);
    avatar.modelPivot.position.set(0, 0, 0);
    avatar.root.rotation.set(0, 0, 0);
  };

  const makeLocoShot = (
    id: string,
    state: AvatarAnimState,
    walkStyle: WalkStyleId,
    speed: number,
    swordEquipped: boolean
  ): QaShotSpec => ({
    id,
    frames: 24,
    step: (f) => {
      if (f === 0) {
        resetPose();
        // Settle blend smoothly for 12 ticks before sampling
        for (let w = 0; w < 14; w++) {
          avatar.update(dt, w * dt, state, walkStyle, speed, swordEquipped, 0);
        }
      }
      avatar.update(dt, (14 + f) * dt, state, walkStyle, speed, swordEquipped, 0);
    },
  });

  const makeActionShot = (
    id: string,
    trigger: () => void,
    durationSec: number,
    baseState: AvatarAnimState = 'idle',
    swordEquipped = true
  ): QaShotSpec => ({
    id,
    frames: 18,
    step: (f, total) => {
      const stepDt = durationSec / total;
      if (f === 0) {
        resetPose();
        for (let w = 0; w < 10; w++) {
          avatar.update(dt, w * dt, baseState, 'relaxed', 0, swordEquipped, 0);
        }
        trigger();
      }
      avatar.update(stepDt, 1.0 + f * stepDt, baseState, 'relaxed', 0, swordEquipped, 0);
    },
  });

  const specs: QaShotSpec[] = [
    makeLocoShot('loco_idle', 'idle', 'relaxed', 0, false),
    makeLocoShot('loco_idle_sword_seal', 'idle', 'relaxed', 0, true),
    makeLocoShot('loco_walk_relaxed', 'walk', 'relaxed', 0.65, false),
    makeLocoShot('loco_walk_strut', 'walk', 'strut', 0.65, false),
    makeLocoShot('loco_walk_stealth', 'walk', 'stealth', 0.55, false),
    makeLocoShot('loco_run_sprint', 'run', 'relaxed', 1.0, false),
    makeLocoShot('loco_jump', 'jump', 'relaxed', 0.5, false),
    makeLocoShot('loco_swim', 'swim', 'relaxed', 0.6, false),
    makeLocoShot('loco_crawl', 'crawl', 'relaxed', 0.6, false),
    makeLocoShot('loco_hoverboard', 'hoverboard', 'relaxed', 0.8, false),
    makeLocoShot('loco_sail', 'sail', 'relaxed', 0.5, false),
    makeActionShot('act_slash1', () => avatar.triggerSlashAnim(1), 0.30),
    makeActionShot('act_slash2', () => avatar.triggerSlashAnim(2), 0.32),
    makeActionShot('act_slash3_cyclone', () => avatar.triggerSlashAnim(3), 0.48),
    makeActionShot('act_martial1_jab', () => avatar.triggerMartialAnim(1), 0.26, 'idle', false),
    makeActionShot('act_martial2_knee', () => avatar.triggerMartialAnim(2), 0.30, 'idle', false),
    makeActionShot('act_martial3_roundhouse', () => avatar.triggerMartialAnim(3), 0.36, 'idle', false),
    makeActionShot('act_martial4_tornado', () => avatar.triggerMartialAnim(4), 0.50, 'idle', false),
    makeActionShot('act_pulse', () => avatar.triggerPulseAnim(), 0.44),
    makeActionShot('act_vortex', () => avatar.triggerVortexAnim(), 0.62),
    makeActionShot('act_starfall', () => avatar.triggerStarfallAnim(), 0.72),
    makeActionShot('act_tk', () => avatar.triggerTkAnim(), 0.36),
    makeActionShot('act_dash', () => avatar.triggerDashAnim(), 0.38),
    makeActionShot('act_flip', () => avatar.triggerFlipAnim(), 0.54, 'jump', false),
  ];

  for (const style of ['ready', 'salute', 'hip', 'relief', 'calm'] as const) {
    specs.push({
      id: `cutscene_${style}`,
      frames: 16,
      step: (f, total) => {
        if (f === 0) resetPose();
        const prog = f / Math.max(1, total - 1);
        applyCutscenePose(style, prog * 3.0, prog, 1 / 20);
      },
    });
  }

  specs.push({
    id: 'sofa_sit_remote',
    frames: 24,
    step: (f, total) => {
      if (f === 0) resetPose();
      // Sample t from 0s to 16s across the sofa sit / reach / remote-lift sequence
      const t = (f / Math.max(1, total - 1)) * 16.0;
      applySofaRemotePose(t, 1 / 20);
    },
  });

  // Live continuous transition shots (testing A1-A4 across chained transitions with NO pose resets!)
  specs.push({
    id: 'trans_combat_combo_chain',
    frames: 36,
    step: (f) => {
      const stepDt = 1 / 30;
      if (f === 0) {
        resetPose();
        for (let w = 0; w < 8; w++) avatar.update(stepDt, w * stepDt, 'run', 'relaxed', 1.0, true, 0);
        avatar.triggerSlashAnim(1);
      } else if (f === 9) {
        avatar.triggerSlashAnim(2);
      } else if (f === 18) {
        avatar.triggerSlashAnim(3);
      }
      avatar.update(stepDt, 1.0 + f * stepDt, f < 28 ? 'run' : 'idle', 'relaxed', f < 28 ? 0.9 : 0, true, 0);
    },
  });

  specs.push({
    id: 'trans_martial_combo_chain',
    frames: 40,
    step: (f) => {
      const stepDt = 1 / 30;
      if (f === 0) {
        resetPose();
        for (let w = 0; w < 6; w++) avatar.update(stepDt, w * stepDt, 'idle', 'relaxed', 0, false, 0);
        avatar.triggerMartialAnim(1);
      } else if (f === 8) {
        avatar.triggerMartialAnim(2);
      } else if (f === 17) {
        avatar.triggerMartialAnim(3);
      } else if (f === 28) {
        avatar.triggerMartialAnim(4);
      }
      avatar.update(stepDt, 1.0 + f * stepDt, 'idle', 'relaxed', 0, false, 0);
    },
  });

  specs.push({
    id: 'trans_cutscene_beats',
    frames: 30,
    step: (f) => {
      const styles: Array<'ready' | 'salute' | 'hip' | 'relief' | 'calm'> = ['ready', 'salute', 'hip', 'relief', 'calm'];
      const beatIdx = Math.min(styles.length - 1, Math.floor(f / 6));
      const localP = (f % 6) / 5;
      if (f === 0) resetPose();
      applyCutscenePose(styles[beatIdx], f * (1 / 20), localP, 1 / 20);
    },
  });

  return specs;
}

/** Positions camera at an unoccluded Front-3/4 view facing Kimuki's sternum (Gate A5). */
export function positionFront34DiagCamera(
  vrm: VRM,
  rootObj: THREE.Object3D,
  camera: THREE.PerspectiveCamera,
  sideSign = 1
): void {
  rootObj.updateMatrixWorld(true);
  const tf = buildTorsoFrame(vrm, rootObj);
  if (!tf) return;
  // Offset look target toward character's left (+tf.left = viewer's left when facing camera)
  // Wait: when camera looks along -tf.fwd, viewer's RIGHT is -tf.left, so looking toward +tf.left shifts hero RIGHT;
  // increase offset to +0.58 * tf.left from a wider angle so hero sits cleanly centered in the open right 55% of viewport!
  const target = tf.ctr
    .clone()
    .addScaledVector(tf.up, 0.04)
    .addScaledVector(tf.left, -0.58);
  const camPos = tf.ctr
    .clone()
    .addScaledVector(tf.fwd, 2.25)
    .addScaledVector(tf.left, sideSign * 0.65 - 0.58)
    .addScaledVector(tf.up, 0.14);
  camera.position.copy(camPos);
  camera.lookAt(target);
}
