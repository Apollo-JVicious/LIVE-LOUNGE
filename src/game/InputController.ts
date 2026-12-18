import * as THREE from 'three';
import type { FramingId, InputMode, InputPromptOverride, WallHit } from '../types.ts';

export interface InputActions {
  jump: () => void;
  toggleSpider: () => void;
  toggleSword: () => void;
  swordSlash: () => void;
  martialStrike: () => void;
  webZipOrDash: () => void;
  pulseBlast: () => void;
  telekinesis: () => void;
  toggleHoverboard: () => void;
  starfallStrike: () => void;
  gravityVortex: () => void;
  toggleRailGrind: () => void;
  toggleSailing: () => void;
  toggleBuildMode: () => void;
  toggleWorldMap: () => void;
  toggleSettings: () => void;
  toggleControlsGuide: () => void;
  toggleMinimalHud: () => void;
  toggleAnimeLook: () => void;
  toggleAura?: () => void;
  triggerKaijuAlert: () => void;
  closeActiveDrawer: () => boolean;
  cycleVibe: () => void;
  cycleZone: (step: number) => void;
  adjustFloor: (delta: number) => void;
  toggleGridSnap: () => void;
  rotateBuildPreview: () => void;
  undoBuild: () => void;
  buildPlaceOrInteract: () => void;
  interactNearest?: () => boolean;
  canAutoSlash?: () => boolean;
  handleWorldClick: (ndcX: number, ndcY: number) => void;
  handleRightClick: (ndcX: number, ndcY: number) => void;
}

export function applyRadialDeadzone(
  x: number,
  y: number,
  deadzone = 0.18,
  exponent = 1.35
): [number, number] {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone) return [0, 0];
  const norm = Math.min(1, (mag - deadzone) / Math.max(1e-5, 1 - deadzone));
  const scaled = Math.pow(norm, exponent);
  return [(x / mag) * scaled, (y / mag) * scaled];
}

const SLASH_KEY_STORAGE = 'kimuki_slash_key_v1';
const CAMERA_FLOW_STORAGE = 'kimuki_camera_flow_v1';
const UI_HOVER_SELECTOR =
  '.hud-card, .hud-btn, .drawer-panel, .touch-controls, .touch-btn, .touch-util-btn, .touch-joy-pad, .interact-pill, .controller-pill, button, input, select, a, #harbor-title, #sofa-scene, #story-cutscene, .loading-overlay';

export type CameraFlowMode = 'walk_edge' | 'walk_only' | 'manual';

const CAMERA_FLOW_ORDER: readonly CameraFlowMode[] = ['walk_edge', 'walk_only', 'manual'];

export function formatKeyCodeLabel(code: string): string {
  if (!code) return 'J';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return 'Space';
  if (code === 'Enter') return 'Enter';
  if (code === 'Mouse0') return 'L-Click';
  if (code.startsWith('Arrow')) return code.slice(5);
  return code;
}

export class InputController {
  public yaw = 180;
  public pitch = 16;
  public dist = 5.4;

  public targetYaw = 180;
  public targetPitch = 16;
  public targetDist = 5.4;

  public inputDeviceMode: InputMode = 'keyboard';
  public inputPromptOverride: InputPromptOverride = 'auto';
  public lbShiftHeld = false;
  public gamepadName = '';

  public slashKeyCode = 'KeyJ';
  public awaitingSlashRebind = false;
  public onSlashRebound?: (newCode: string) => void;
  public cameraFlowMode: CameraFlowMode = 'walk_edge';
  public isEdgePanning: -1 | 0 | 1 = 0;

  public moveInput = new THREE.Vector2(0, 0);
  public sprintHeld = false;
  public sailThrottle = 0;
  public sailSteer = 0;

  private readonly touchMoveVec = new THREE.Vector2(0, 0);
  private touchSprintHeld = false;
  private touchLookId: number | null = null;
  private readonly touchLookLast = new THREE.Vector2();
  private readonly touchLookStart = new THREE.Vector2();
  private touchLookDragged = false;
  private touchPinchDist = 0;

  private readonly keysDown = new Set<string>();
  private readonly prevPadButtons = new Set<number>();
  private wasRtPressed = false;

  private lmbDown = false;
  private rmbDown = false;
  private dragStart = new THREE.Vector2();
  private rmbDragStart = new THREE.Vector2();
  private lastPointer = new THREE.Vector2();
  private dragged = false;
  private rmbDragged = false;
  private autoFollowGrace = 0;
  private lmbAutoRepeatTtl = 0;
  private isKitingMove = false;
  private backpedalHoldTtl = 0;
  private lastPlayerYawDeg = 0;
  private lastClientX = 0;
  private lastClientY = 0;
  private pointerInWindow = false;
  private pointerOverUi = false;
  private lastTouchInputMs = -Infinity;
  private lastPointerType = 'mouse';
  private shakeTrauma = 0;
  private shakeTime = 0;
  private fovCur = 60;
  private camDistCur = 5.4;

  private focusCur = new THREE.Vector3(0, 1.4, 4.5);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly actions: InputActions,
    private readonly isTextFocused: () => boolean,
    private readonly isBuildMode: () => boolean,
    private readonly isSailing: () => boolean
  ) {
    try {
      const savedSlash = localStorage.getItem(SLASH_KEY_STORAGE);
      if (savedSlash) this.slashKeyCode = savedSlash;
      const savedFlow = localStorage.getItem(CAMERA_FLOW_STORAGE);
      if (savedFlow === 'walk_edge' || savedFlow === 'walk_only' || savedFlow === 'manual') {
        this.cameraFlowMode = savedFlow;
      }
    } catch {
      // ignore storage access issues
    }
    this.bindDomEvents();
  }

  /** Set and persist the camera flow preset (`'walk_edge' | 'walk_only' | 'manual'`). */
  public setCameraFlow(mode: CameraFlowMode): void {
    this.cameraFlowMode = mode;
    if (mode !== 'walk_edge') {
      this.isEdgePanning = 0;
    }
    try {
      localStorage.setItem(CAMERA_FLOW_STORAGE, mode);
    } catch {
      // ignore
    }
  }

  /** Cycle camera flow presets (`walk_edge -> walk_only -> manual -> walk_edge`) and persist. */
  public cycleCameraFlow(): CameraFlowMode {
    const idx = CAMERA_FLOW_ORDER.indexOf(this.cameraFlowMode);
    const next = CAMERA_FLOW_ORDER[(idx + 1) % CAMERA_FLOW_ORDER.length];
    this.setCameraFlow(next);
    return next;
  }

  public setSlashKey(code: string): string {
    this.slashKeyCode = code || 'KeyJ';
    this.awaitingSlashRebind = false;
    try {
      localStorage.setItem(SLASH_KEY_STORAGE, this.slashKeyCode);
    } catch {
      // ignore
    }
    return this.slashKeyCode;
  }

  public clearInputs(): void {
    this.keysDown.clear();
    this.lmbDown = false;
    this.rmbDown = false;
    this.dragged = false;
    this.rmbDragged = false;
    this.moveInput.set(0, 0);
    this.sprintHeld = false;
    this.sailThrottle = 0;
    this.sailSteer = 0;
    this.lbShiftHeld = false;
    this.touchMoveVec.set(0, 0);
    this.touchSprintHeld = false;
    this.touchLookId = null;
    this.touchPinchDist = 0;
    this.pointerInWindow = false;
    this.pointerOverUi = false;
    this.isEdgePanning = 0;
    this.backpedalHoldTtl = 0;
  }

  public setTouchMove(nx: number, ny: number, sprint = false): void {
    this.touchMoveVec.set(Math.max(-1, Math.min(1, nx)), Math.max(-1, Math.min(1, ny)));
    this.touchSprintHeld = sprint;
  }

  private isTouchCompatMouseEvent(e: MouseEvent): boolean {
    const sc = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities;
    if (sc?.firesTouchEvents) return true;
    return this.lastPointerType === 'touch' && performance.now() - this.lastTouchInputMs < 700;
  }

  private bindDomEvents(): void {
    window.addEventListener('blur', () => this.clearInputs());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearInputs();
    });

    const noteTouchStart = () => {
      this.lastTouchInputMs = performance.now();
      this.lastPointerType = 'touch';
      this.pointerInWindow = false;
      this.pointerOverUi = false;
      this.isEdgePanning = 0;
    };
    const noteTouchEnd = () => {
      this.lastTouchInputMs = performance.now();
      this.lastPointerType = 'touch';
    };
    window.addEventListener('touchstart', noteTouchStart, { capture: true, passive: true });
    window.addEventListener('touchend', noteTouchEnd, { capture: true, passive: true });
    window.addEventListener('touchcancel', noteTouchEnd, { capture: true, passive: true });
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') {
          noteTouchStart();
        } else if (e.pointerType) {
          this.lastPointerType = e.pointerType;
          this.lastTouchInputMs = -Infinity;
        }
      },
      { capture: true, passive: true }
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch') {
          noteTouchEnd();
        } else if (e.pointerType) {
          this.lastPointerType = e.pointerType;
          this.lastTouchInputMs = -Infinity;
        }
      },
      { capture: true, passive: true }
    );

    window.addEventListener('keydown', (e) => {
      if (this.awaitingSlashRebind) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          this.awaitingSlashRebind = false;
          this.onSlashRebound?.(this.slashKeyCode);
        } else if (!['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) {
          this.setSlashKey(e.code);
          this.onSlashRebound?.(this.slashKeyCode);
        }
        return;
      }
      if (this.isTextFocused()) {
        this.keysDown.clear();
        if (e.code === 'Escape') (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        this.keysDown.clear();
        return;
      }
      const firstPress = !this.keysDown.has(e.code);
      this.keysDown.add(e.code);
      if (
        ['Space', 'Tab', 'F1', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault();
      }
      this.markKeyboardActivity();
      if (firstPress) this.handleKeyDown(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.code);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.isTouchCompatMouseEvent(e)) return;
      this.markKeyboardActivity();
      this.lastPointer.set(e.clientX, e.clientY);
      if (e.button === 0) {
        this.lmbDown = true;
        this.dragStart.set(e.clientX, e.clientY);
        this.dragged = false;
        this.lmbAutoRepeatTtl = 0.17;
        const rect = this.canvas.getBoundingClientRect();
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        this.actions.handleWorldClick(ndcX, ndcY);
      } else if (e.button === 2) {
        this.rmbDown = true;
        this.rmbDragStart.set(e.clientX, e.clientY);
        this.rmbDragged = false;
      }
    });

    const onPointerLeave = () => {
      this.pointerInWindow = false;
      this.pointerOverUi = false;
      this.isEdgePanning = 0;
    };
    window.addEventListener('mouseleave', onPointerLeave);
    document.addEventListener('mouseleave', onPointerLeave);

    window.addEventListener('mousemove', (e) => {
      if (this.isTouchCompatMouseEvent(e)) return;
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      this.pointerInWindow = true;
      this.pointerOverUi =
        e.target instanceof Element && Boolean(e.target.closest(UI_HOVER_SELECTOR));

      if (this.rmbDown && (e.buttons & 2) === 0) {
        this.rmbDown = false;
      }
      if (!this.rmbDown) return;
      const dx = Math.max(-45, Math.min(45, e.clientX - this.lastPointer.x));
      const dy = Math.max(-45, Math.min(45, e.clientY - this.lastPointer.y));
      this.lastPointer.set(e.clientX, e.clientY);
      if (Math.hypot(e.clientX - this.rmbDragStart.x, e.clientY - this.rmbDragStart.y) > 5) {
        this.rmbDragged = true;
      }
      if (this.rmbDragged) {
        this.targetYaw = (this.targetYaw - dx * 0.36 + 360) % 360;
        this.targetPitch = Math.max(-6, Math.min(62, this.targetPitch + dy * 0.28));
        this.autoFollowGrace = 1.15;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.lmbDown && !this.rmbDown && this.isTouchCompatMouseEvent(e)) return;
      if (e.button === 0) {
        this.lmbDown = false;
        this.dragged = false;
      } else if (e.button === 2) {
        if (this.rmbDown && !this.rmbDragged) {
          const rect = this.canvas.getBoundingClientRect();
          const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          this.actions.handleRightClick(ndcX, ndcY);
        }
        this.rmbDown = false;
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.11 : 0.9;
        this.targetDist = Math.max(2.2, Math.min(28, this.targetDist * factor));
      },
      { passive: false }
    );

    // Touch camera orbit (1 canvas finger) & pinch zoom (2 canvas fingers) using targetTouches
    // so left-thumb joystick and right-thumb action buttons work simultaneously without interference
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        const ct = e.targetTouches;
        if (ct.length === 1) {
          const t = ct[0];
          this.touchLookId = t.identifier;
          this.touchLookLast.set(t.clientX, t.clientY);
          this.touchLookStart.set(t.clientX, t.clientY);
          this.touchLookDragged = false;
        } else if (ct.length >= 2) {
          this.touchLookId = null;
          this.touchPinchDist = Math.hypot(
            ct[0].clientX - ct[1].clientX,
            ct[0].clientY - ct[1].clientY
          );
        }
      },
      { passive: true }
    );

    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        const ct = e.targetTouches;
        if (ct.length >= 2) {
          if (e.cancelable) e.preventDefault();
          const d = Math.hypot(
            ct[0].clientX - ct[1].clientX,
            ct[0].clientY - ct[1].clientY
          );
          if (this.touchPinchDist > 1 && d > 1) {
            const ratio = this.touchPinchDist / d;
            this.targetDist = Math.max(2.2, Math.min(28, this.targetDist * ratio));
          }
          this.touchPinchDist = d;
          return;
        }
        if (ct.length === 1 && this.touchLookId !== null) {
          const t = Array.from(ct).find((x) => x.identifier === this.touchLookId);
          if (!t) return;
          if (e.cancelable) e.preventDefault();
          const dx = Math.max(-45, Math.min(45, t.clientX - this.touchLookLast.x));
          const dy = Math.max(-45, Math.min(45, t.clientY - this.touchLookLast.y));
          this.touchLookLast.set(t.clientX, t.clientY);
          if (Math.hypot(t.clientX - this.touchLookStart.x, t.clientY - this.touchLookStart.y) > 8) {
            this.touchLookDragged = true;
          }
          if (this.touchLookDragged) {
            this.targetYaw = (this.targetYaw + dx * 0.42 + 360) % 360;
            this.targetPitch = Math.max(-6, Math.min(62, this.targetPitch + dy * 0.32));
            this.autoFollowGrace = 1.15;
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e: TouchEvent) => {
      const ct = e.targetTouches;
      if (ct.length < 2) this.touchPinchDist = 0;
      if (this.touchLookId !== null) {
        const endedLook = Array.from(e.changedTouches).find((x) => x.identifier === this.touchLookId);
        if (endedLook) {
          if (e.type !== 'touchcancel' && !this.touchLookDragged) {
            const rect = this.canvas.getBoundingClientRect();
            const ndcX = ((endedLook.clientX - rect.left) / rect.width) * 2 - 1;
            const ndcY = -((endedLook.clientY - rect.top) / rect.height) * 2 + 1;
            this.actions.handleWorldClick(ndcX, ndcY);
          }
          this.touchLookId = null;
          this.touchLookDragged = false;
        }
      }
      if (ct.length === 1 && this.touchLookId === null) {
        const t = ct[0];
        this.touchLookId = t.identifier;
        this.touchLookLast.set(t.clientX, t.clientY);
        this.touchLookStart.set(t.clientX, t.clientY);
        this.touchLookDragged = true;
      }
    };
    this.canvas.addEventListener('touchend', endTouch, { passive: true });
    this.canvas.addEventListener('touchcancel', endTouch, { passive: true });

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadName = e.gamepad.id;
    });
    window.addEventListener('gamepaddisconnected', () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const active = Array.from(pads).find((p) => p && p.connected);
      this.gamepadName = active ? active.id : '';
    });
  }

  private markKeyboardActivity(): void {
    this.inputDeviceMode = 'keyboard';
  }

  private handleKeyDown(code: string): void {
    if (code === this.slashKeyCode || (code === 'KeyP' && this.slashKeyCode === 'KeyJ')) {
      this.actions.swordSlash();
      return;
    }
    switch (code) {
      case 'Space':
        this.actions.jump();
        break;
      case 'KeyK':
        this.actions.toggleSpider();
        break;
      case 'KeyO':
        this.actions.toggleSword();
        break;
      case 'KeyQ':
        this.actions.martialStrike();
        break;
      case 'KeyL':
        this.actions.toggleAnimeLook();
        break;
      case 'KeyY':
        this.actions.toggleAura?.();
        break;
      case 'KeyT':
        this.actions.triggerKaijuAlert();
        break;
      case 'AltLeft':
      case 'AltRight':
        this.actions.webZipOrDash();
        break;
      case 'KeyF':
        this.actions.pulseBlast();
        break;
      case 'KeyG':
        this.actions.telekinesis();
        break;
      case 'KeyV':
        this.actions.toggleHoverboard();
        break;
      case 'KeyX':
        this.actions.starfallStrike();
        break;
      case 'KeyZ':
        this.actions.gravityVortex();
        break;
      case 'KeyB':
        this.actions.toggleRailGrind();
        break;
      case 'KeyE':
        if (this.slashKeyCode !== 'KeyE') {
          this.actions.interactNearest?.();
        }
        break;
      case 'KeyI':
        this.actions.interactNearest?.();
        break;
      case 'KeyM':
        this.actions.toggleSailing();
        break;
      case 'KeyN':
        this.actions.toggleBuildMode();
        break;
      case 'Tab':
        this.actions.toggleWorldMap();
        break;
      case 'F1':
        this.actions.toggleControlsGuide();
        break;
      case 'KeyH':
        this.actions.toggleMinimalHud();
        break;
      case 'KeyC':
        this.recenterBehind(this.lastPlayerYawDeg);
        break;
      case 'KeyR':
        if (this.isBuildMode()) this.actions.rotateBuildPreview();
        else this.actions.webZipOrDash();
        break;
      case 'KeyU':
        this.actions.toggleGridSnap();
        break;
      case 'BracketRight':
      case 'PageUp':
        this.actions.adjustFloor(1);
        break;
      case 'BracketLeft':
      case 'PageDown':
        this.actions.adjustFloor(-1);
        break;
      case 'Backspace':
        this.actions.undoBuild();
        break;
      case 'Escape':
        if (!this.actions.closeActiveDrawer() && this.isBuildMode()) {
          this.actions.toggleBuildMode();
        }
        break;
      case 'Digit1':
        this.applyFraming('wide');
        break;
      case 'Digit2':
        this.applyFraming('full_body');
        break;
      case 'Digit3':
        this.applyFraming('portrait');
        break;
      case 'Digit4':
        this.applyFraming('closeup');
        break;
    }
  }

  public getEffectiveInputMode(): InputMode {
    if (this.inputPromptOverride === 'gamepad') return 'gamepad';
    if (this.inputPromptOverride === 'keyboard') return 'keyboard';
    return this.inputDeviceMode;
  }

  public applyFraming(preset: FramingId): void {
    if (preset === 'wide') {
      this.targetDist = 6.2;
      this.targetPitch = 19;
    } else if (preset === 'full_body') {
      this.targetDist = 4.2;
      this.targetPitch = 14;
    } else if (preset === 'portrait') {
      this.targetDist = 2.8;
      this.targetPitch = 10;
    } else {
      this.targetDist = 2.0;
      this.targetPitch = 7;
    }
  }

  public recenterBehind(playerYawDeg: number): void {
    this.targetYaw = (((playerYawDeg + 180) % 360) + 360) % 360;
    this.targetPitch = 18;
    this.autoFollowGrace = 0.6;
  }

  /** Immediately snap camera framing & focus onto a teleport destination to avoid wall swooping. */
  public snapCamera(
    playerPos: THREE.Vector3,
    yawDeg: number,
    pitchDeg = 18,
    dist = 5.4
  ): void {
    this.yaw = (yawDeg + 360) % 360;
    this.targetYaw = this.yaw;
    this.pitch = pitchDeg;
    this.targetPitch = pitchDeg;
    this.dist = dist;
    this.targetDist = dist;
    this.camDistCur = dist;
    this.focusCur.set(playerPos.x, playerPos.y + 1.35, playerPos.z);
    this.autoFollowGrace = 1.2;
  }

  public addShake(amount: number): void {
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + amount);
  }

  public notifyCombatAction(): void {
    this.autoFollowGrace = Math.max(this.autoFollowGrace, 1.25);
  }

  private pollGamepad(
    dt: number,
    playerYawDeg: number
  ): { moveX: number; moveZ: number; sprint: boolean; localX: number; localY: number } {
    if (typeof document !== 'undefined' && !document.hasFocus()) {
      this.lbShiftHeld = false;
      return { moveX: 0, moveZ: 0, sprint: false, localX: 0, localY: 0 };
    }
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected);
    if (!pad) {
      this.lbShiftHeld = false;
      this.gamepadName = '';
      return { moveX: 0, moveZ: 0, sprint: false, localX: 0, localY: 0 };
    }
    this.gamepadName = pad.id;

    const btnDown = (idx: number): boolean => Boolean(pad.buttons[idx]?.pressed);
    const btnEdge = (idx: number): boolean => {
      const pressed = btnDown(idx);
      const was = this.prevPadButtons.has(idx);
      return pressed && !was;
    };

    const anyBtnPressed = pad.buttons.some((b) => b.pressed);
    const [lx, ly] = applyRadialDeadzone(pad.axes[0] ?? 0, -(pad.axes[1] ?? 0), 0.18, 1.35);
    const [rx, ry] = applyRadialDeadzone(pad.axes[2] ?? 0, -(pad.axes[3] ?? 0), 0.16, 1.35);

    if (anyBtnPressed || Math.hypot(lx, ly) > 0.05 || Math.hypot(rx, ry) > 0.05) {
      this.inputDeviceMode = 'gamepad';
    }

    // LB (4) acts as Power Shift Modifier
    this.lbShiftHeld = btnDown(4);

    // Right Stick 360° camera orbit + R3 (11) recenter
    if (Math.abs(rx) > 0.01 || Math.abs(ry) > 0.01) {
      this.targetYaw = (this.targetYaw - rx * 145 * dt + 360) % 360;
      this.targetPitch = Math.max(-6, Math.min(62, this.targetPitch - ry * 95 * dt));
      this.autoFollowGrace = 1.4;
    }
    if (btnEdge(11)) this.recenterBehind(playerYawDeg);

    // Triggers: LT (6) sprint/brake, RT (7) Pulse Blast
    const ltVal = pad.buttons[6]?.value ?? 0;
    const rtVal = pad.buttons[7]?.value ?? 0;
    const rtPressed = rtVal > 0.55 || btnDown(7);
    const rtEdge = rtPressed && !this.wasRtPressed;
    this.wasRtPressed = rtPressed;

    // Face, Shoulder, D-Pad edges
    if (this.lbShiftHeld) {
      if (btnEdge(0)) this.actions.starfallStrike(); // LB+A
      if (btnEdge(1)) this.actions.gravityVortex(); // LB+B
      if (btnEdge(2)) this.actions.telekinesis(); // LB+X
      if (btnEdge(3)) this.actions.toggleHoverboard(); // LB+Y
      if (btnEdge(5)) this.actions.toggleRailGrind(); // LB+RB
      if (btnEdge(12)) this.actions.cycleVibe(); // LB+DPad Up
      if (btnEdge(13)) this.actions.toggleMinimalHud(); // LB+DPad Down
      if (btnEdge(14)) this.actions.cycleZone(-1); // LB+DPad Left
      if (btnEdge(15)) this.actions.cycleZone(1); // LB+DPad Right
      if (btnEdge(8)) this.actions.toggleControlsGuide(); // LB+View
    } else {
      const building = this.isBuildMode();
      if (btnEdge(0)) {
        if (building) this.actions.buildPlaceOrInteract();
        else this.actions.jump();
      }
      if (btnEdge(2)) {
        if (building) this.actions.rotateBuildPreview();
        else this.actions.swordSlash();
      }
      if (btnEdge(3)) {
        if (building) this.actions.toggleGridSnap();
        else this.actions.toggleSword();
      }
      if (btnEdge(1)) {
        if (!this.actions.closeActiveDrawer()) {
          if (building) this.actions.toggleBuildMode();
          else this.actions.webZipOrDash();
        }
      }
      if (btnEdge(5)) this.actions.toggleSpider(); // RB
      if (rtEdge && !this.isSailing()) this.actions.pulseBlast(); // RT
      if (btnDown(12)) {
        if (building && btnEdge(12)) this.actions.adjustFloor(1);
        else if (!building) this.targetDist = Math.max(2.2, this.targetDist - 6.0 * dt);
      }
      if (btnDown(13)) {
        if (building && btnEdge(13)) this.actions.adjustFloor(-1);
        else if (!building) this.targetDist = Math.min(28, this.targetDist + 6.0 * dt);
      }
      if (btnEdge(14)) this.actions.toggleSailing(); // DPad Left
      if (btnEdge(15)) this.actions.toggleBuildMode(); // DPad Right
      if (btnEdge(8)) this.actions.toggleWorldMap(); // View / Select
      if (btnEdge(9)) this.actions.toggleSettings(); // Menu / Start
    }

    // Update previous button set
    this.prevPadButtons.clear();
    pad.buttons.forEach((b, i) => {
      if (b.pressed) this.prevPadButtons.add(i);
    });

    const sprint = btnDown(10) || ltVal > 0.35; // L3 or LT
    if (this.isSailing()) {
      this.sailThrottle = Math.max(-1, Math.min(1, ly + rtVal * 0.85 - ltVal * 0.6));
      this.sailSteer = lx;
    }

    const [moveX, moveZ] = this.projectLocalMove(lx, ly);
    return {
      moveX,
      moveZ,
      sprint,
      localX: lx,
      localY: ly,
    };
  }

  private projectLocalMove(nx: number, ny: number): [number, number] {
    const yawRad = THREE.MathUtils.degToRad(this.yaw);
    const fwdX = -Math.sin(yawRad);
    const fwdZ = -Math.cos(yawRad);
    const rightX = Math.cos(yawRad);
    const rightZ = -Math.sin(yawRad);
    return [fwdX * ny + rightX * nx, fwdZ * ny + rightZ * nx];
  }

  private updateEdgePan(dt: number): void {
    this.isEdgePanning = 0;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
    if (
      this.cameraFlowMode !== 'walk_edge' ||
      !this.pointerInWindow ||
      this.pointerOverUi ||
      this.isTextFocused() ||
      this.lmbDown ||
      this.rmbDown ||
      this.isBuildMode() ||
      this.touchLookId !== null ||
      vw < 640
    ) {
      return;
    }
    const edgePx = Math.min(64, vw * 0.055);
    if (edgePx <= 0) return;

    const x = Math.max(0, Math.min(vw, this.lastClientX));
    if (x < edgePx) {
      const strength = Math.pow(1 - x / edgePx, 1.4);
      this.targetYaw = (this.targetYaw + 82 * strength * dt) % 360;
      this.isEdgePanning = -1;
      this.autoFollowGrace = Math.max(this.autoFollowGrace, 0.35);
    } else if (x > vw - edgePx) {
      const strength = Math.pow(1 - (vw - x) / edgePx, 1.4);
      this.targetYaw = (this.targetYaw - 82 * strength * dt + 360) % 360;
      this.isEdgePanning = 1;
      this.autoFollowGrace = Math.max(this.autoFollowGrace, 0.35);
    }
  }

  private updateAutoFollow(
    dt: number,
    spd: number,
    playerVelXZ: THREE.Vector2,
    isCrawling: boolean,
    wallNormal: THREE.Vector3 | null
  ): void {
    if (this.autoFollowGrace > 0) return;
    if (isCrawling && wallNormal) {
      const desired = (THREE.MathUtils.radToDeg(Math.atan2(wallNormal.x, wallNormal.z)) + 360) % 360;
      const diff = ((desired - this.targetYaw + 540) % 360) - 180;
      this.targetYaw = (this.targetYaw + diff * Math.min(1, 3.6 * dt) + 360) % 360;
      return;
    }
    if (
      this.cameraFlowMode === 'manual' ||
      spd <= 1.6 ||
      this.lmbDown ||
      this.rmbDown ||
      this.touchLookId !== null
    ) {
      return;
    }
    const travelBehind =
      (THREE.MathUtils.radToDeg(Math.atan2(playerVelXZ.x, playerVelXZ.y)) + 180 + 360) % 360;
    const diff = ((travelBehind - this.targetYaw + 540) % 360) - 180;
    if (this.backpedalHoldTtl > 0 && Math.abs(diff) > 135) return;

    const followRate = this.isKitingMove ? 1.15 : 2.35;
    this.targetYaw = (this.targetYaw + diff * Math.min(1, followRate * dt) + 360) % 360;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerYawDeg: number,
    playerVelXZ: THREE.Vector2,
    isCrawling: boolean,
    wallNormal: THREE.Vector3 | null,
    raycastWall?: (origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => WallHit | null
  ): void {
    this.lastPlayerYawDeg = playerYawDeg;
    this.shakeTime += dt;
    if (this.shakeTrauma > 0) this.shakeTrauma = Math.max(0, this.shakeTrauma - 2.2 * dt);
    if (this.autoFollowGrace > 0) this.autoFollowGrace = Math.max(0, this.autoFollowGrace - dt);
    if (this.backpedalHoldTtl > 0) this.backpedalHoldTtl = Math.max(0, this.backpedalHoldTtl - dt);

    // Hold Left-Click for continuous combo slashes only when in battle-ready mode (zero room slashes!)
    if (
      this.lmbDown &&
      !this.isBuildMode() &&
      !this.isSailing() &&
      !this.isTextFocused() &&
      (this.actions.canAutoSlash?.() ?? true)
    ) {
      this.lmbAutoRepeatTtl -= dt;
      if (this.lmbAutoRepeatTtl <= 0) {
        this.lmbAutoRepeatTtl = 0.21;
        this.actions.swordSlash();
      }
    }

    // Keyboard WASD + Q/E/Arrows orbit
    let kbX = 0;
    let kbY = 0;
    if (this.isTextFocused()) {
      this.keysDown.clear();
    } else {
      if (this.keysDown.has('KeyW')) kbY += 1;
      if (this.keysDown.has('KeyS')) kbY -= 1;
      if (this.keysDown.has('KeyD')) kbX += 1;
      if (this.keysDown.has('KeyA')) kbX -= 1;
      if ((this.slashKeyCode !== 'KeyQ' && this.keysDown.has('KeyQ')) || this.keysDown.has('ArrowLeft')) {
        this.targetYaw = (this.targetYaw + 78 * dt) % 360;
        this.autoFollowGrace = 1.4;
      }
      if ((this.slashKeyCode !== 'KeyE' && this.keysDown.has('KeyE')) || this.keysDown.has('ArrowRight')) {
        this.targetYaw = (this.targetYaw - 78 * dt + 360) % 360;
        this.autoFollowGrace = 1.4;
      }
      if (this.keysDown.has('ArrowUp')) {
        this.targetPitch = Math.max(-6, this.targetPitch - 42 * dt);
      }
      if (this.keysDown.has('ArrowDown')) {
        this.targetPitch = Math.min(62, this.targetPitch + 42 * dt);
      }
    }

    const kbSprint = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const padVec = this.pollGamepad(dt, playerYawDeg);
    let isBackingUp = false;

    if (kbX !== 0 || kbY !== 0) {
      this.isKitingMove = kbY < 0 || (kbY === 0 && kbX !== 0);
      isBackingUp = kbY < 0;
      const len = Math.hypot(kbX, kbY);
      const nx = kbX / len;
      const ny = kbY / len;
      if (this.isSailing()) {
        this.sailThrottle = ny;
        this.sailSteer = nx;
      }
      const [mx, mz] = this.projectLocalMove(nx, ny);
      this.moveInput.set(mx, mz);
      this.sprintHeld = kbSprint;
    } else if (this.touchMoveVec.lengthSq() > 0.002) {
      const tx = this.touchMoveVec.x;
      const ty = this.touchMoveVec.y;
      this.isKitingMove = ty < -0.15 || (Math.abs(ty) <= 0.15 && Math.abs(tx) > 0.15);
      isBackingUp = ty < -0.35;
      if (this.isSailing()) {
        this.sailThrottle = ty;
        this.sailSteer = tx;
      }
      const [mx, mz] = this.projectLocalMove(tx, ty);
      this.moveInput.set(mx, mz);
      this.sprintHeld = this.touchSprintHeld;
    } else if (Math.hypot(padVec.moveX, padVec.moveZ) > 0.01) {
      this.isKitingMove =
        padVec.localY < -0.15 || (Math.abs(padVec.localY) <= 0.15 && Math.abs(padVec.localX) > 0.15);
      isBackingUp = padVec.localY < -0.35;
      this.moveInput.set(padVec.moveX, padVec.moveZ);
      this.sprintHeld = padVec.sprint;
    } else {
      this.isKitingMove = false;
      this.moveInput.set(0, 0);
      this.sprintHeld = false;
      if (this.isSailing() && Math.hypot(padVec.moveX, padVec.moveZ) <= 0.01) {
        this.sailThrottle = 0;
        this.sailSteer = 0;
      }
    }
    if (isBackingUp) {
      this.backpedalHoldTtl = 0.35;
    }

    // Smart screen-edge / corner flow pan (desktop cursor near open left/right edges)
    this.updateEdgePan(dt);

    // Gentle auto-follow behind travel direction when moving outdoors
    const spd = playerVelXZ.length();
    this.updateAutoFollow(dt, spd, playerVelXZ, isCrawling, wallNormal);

    // Exponential smooth damping
    const k = 1 - Math.exp(-10 * dt);
    const diffY = ((this.targetYaw - this.yaw + 540) % 360) - 180;
    this.yaw = (this.yaw + diffY * k + 360) % 360;
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.dist += (this.targetDist - this.dist) * k;

    const desiredFocus = new THREE.Vector3(playerPos.x, playerPos.y + 1.35, playerPos.z);
    this.focusCur.lerp(desiredFocus, k);

    const tgtFov = 58 + Math.min(8, spd * 0.45);
    this.fovCur += (tgtFov - this.fovCur) * Math.min(1, 6 * dt);
    if (Math.abs(this.camera.fov - this.fovCur) > 0.05) {
      this.camera.fov = this.fovCur;
      this.camera.updateProjectionMatrix();
    }

    const yawR = THREE.MathUtils.degToRad(this.yaw);
    const pitchR = THREE.MathUtils.degToRad(this.pitch);
    const shakeSq = this.shakeTrauma * this.shakeTrauma;
    const sx = shakeSq * 0.35 * Math.sin(this.shakeTime * 42);
    const sy = shakeSq * 0.35 * Math.cos(this.shakeTime * 37);

    const desiredDist = this.dist + (isCrawling ? 2.4 : this.isSailing() ? 4.8 : 0);
    const dirX = Math.sin(yawR) * Math.cos(pitchR);
    const dirY = Math.sin(pitchR);
    const dirZ = Math.cos(yawR) * Math.cos(pitchR);
    const inLoft =
      playerPos.y >= 11.5 &&
      playerPos.y < 17.0 &&
      Math.abs(playerPos.x) <= 6.2 &&
      Math.abs(playerPos.z) <= 5.6;

    let safeDist = desiredDist;
    if (raycastWall && !(inLoft && this.targetDist >= 11.0)) {
      const camDir = new THREE.Vector3(dirX, dirY, dirZ).normalize();
      const hit = raycastWall(this.focusCur, camDir, desiredDist + 0.45);
      if (hit && hit.distance > 0.35) {
        safeDist = Math.min(desiredDist, Math.max(1.1, hit.distance - 0.35));
      }
    }

    if (safeDist < this.camDistCur) {
      this.camDistCur = safeDist;
    } else {
      this.camDistCur += (safeDist - this.camDistCur) * Math.min(1, 10 * dt);
    }

    const cx = this.focusCur.x + dirX * this.camDistCur + sx;
    let cy = Math.max(0.35, this.focusCur.y + dirY * this.camDistCur) + sy;
    if (inLoft && this.camDistCur < 11.0) {
      cy = Math.min(cy, 16.95);
    }
    const cz = this.focusCur.z + dirZ * this.camDistCur;

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.focusCur);
  }
}
