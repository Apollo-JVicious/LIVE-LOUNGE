import './style.css';
import { titleMenu } from './ui/TitleMenu.ts';
import { SofaScene } from './game/SofaScene.ts';
import * as THREE from 'three';
import {
  FramingId,
  InputPromptOverride,
  OutfitId,
  StoryCutsceneId,
  VibeId,
  WORLD_LOCATIONS,
  WalkStyleId,
  ZoneId,
} from './types.ts';
import { WorldMaterials } from './world/materials.ts';
import { LightingVibesController } from './world/LightingVibes.ts';
import { WorldBuilder } from './world/WorldBuilder.ts';
import { WeatherSystem, type WeatherFrameState } from './world/WeatherSystem.ts';
import { BETA_HAIR_MODE_META, KimukiAvatar } from './game/KimukiAvatar.ts';
import { InputController, formatKeyCodeLabel } from './game/InputController.ts';
import { PlayerController } from './game/PlayerController.ts';
import {
  CombatAndMonstersController,
  MartialExecutionResult,
  SlashExecutionResult,
} from './game/CombatAndMonsters.ts';
import { SailingAndBuilderController } from './game/SailingAndBuilder.ts';
import { CompanionAndAudioController } from './game/CompanionAndAudio.ts';
import { LORE_ENTRIES, StoryCampaign, getWeaponArtForLevel } from './game/StoryCampaign.ts';
import { StoryCutsceneContext, StoryCutsceneDirector, applyStoryCutscenePose } from './game/StoryCutsceneDirector.ts';
import {
  AnatomicalQaReport,
  buildKimukiQaSpecs,
  positionFront34DiagCamera,
  runShotSuite,
} from './qa/AnatomicalQaAuditor.ts';
import { KaijuEventController } from './game/KaijuEventController.ts';
import { FloatingPopupKind, HudController } from './ui/HudController.ts';

declare global {
  interface Window {
    kimukiApp?: KimukiThreeApp;
  }
}

export class KimukiThreeApp {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly mats: WorldMaterials;
  public readonly lighting: LightingVibesController;
  public readonly world: WorldBuilder;
  public readonly weather: WeatherSystem;
  public readonly avatar: KimukiAvatar;
  public readonly player: PlayerController;
  public readonly combat: CombatAndMonstersController;
  public readonly sailingBuilder: SailingAndBuilderController;
  public readonly companion: CompanionAndAudioController;
  public readonly story: StoryCampaign;
  public readonly kaiju: KaijuEventController;
  public readonly input: InputController;
  public readonly hud: HudController;

  public currentZone: ZoneId = 'street';
  public sparks = 140;
  public chillMode = false;
  private kaijuSirenTimer = 0;
  private bookshelfIdx = 0;
  private plantWateredAt = 0;
  private lastWeatherState: WeatherFrameState | null = null;
  private qaModeActive = false;
  private qaFreezePose = false;
  public lastQaReport: AnatomicalQaReport | null = null;

  private statusLine = 'Harbor Ward · Active Patrol';
  private toastText = 'Ch.1 Breach in Midtown Alley · Left-Click / [J] Slash · Right-Click Move';
  private toastTtl = 0;
  private replyText = '';
  private replyTtl = 0;

  private readonly raycaster = new THREE.Raycaster();
  private lastTime = performance.now();
  private elapsed = 0;

  private readonly opening = new SofaScene();
  public readonly cutscenes = new StoryCutsceneDirector();
  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const isMobileViewport =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobileViewport, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobileViewport ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.15, 780);

    const bar = document.getElementById('loading-bar-fill');
    const lbl = document.getElementById('loading-status');
    const setLoad = (pct: number, msg: string) => {
      if (bar) bar.style.width = `${pct}%`;
      if (lbl) lbl.textContent = msg;
    };

    setLoad(35, 'Building PBR textures, 10-train coastal ocean & world zones...');
    this.mats = new WorldMaterials(this.renderer);
    this.lighting = new LightingVibesController(this.renderer, this.scene, this.camera);
    this.world = new WorldBuilder(this.mats);
    this.scene.add(this.world.group);
    this.weather = new WeatherSystem(this.scene);
    this.lighting.bindOceanMaterial(this.world.oceanMat);

    setLoad(60, 'Spawning combat monsters, sailboat & sandbox builder...');
    this.avatar = new KimukiAvatar();
    this.scene.add(this.avatar.root);
    this.player = new PlayerController(this.scene);
    this.player.onFootstep = () => this.companion.playFootstepSfx();
    this.player.onLand = () => this.companion.playFootstepSfx();

    this.combat = new CombatAndMonstersController(
      this.scene,
      (sp, msg) => {
        this.sparks += sp;
        this.showToast(msg, 3.0);
      },
      (amt) => this.input.addShake(amt)
    );
    this.combat.onBufferedSlash = (res) => this.applySlashFeedback(res);
    this.combat.onBufferedMartial = (res) => this.applyMartialFeedback(res);
    this.story = new StoryCampaign(this.scene, {
      onReward: (sp, msg) => {
        this.sparks += sp;
        this.showToast(msg, 4.0);
      },
      onLevelUp: (lvl, maxHp, dmgMult, swords, orbs) => {
        this.combat.setProgressionStats(maxHp, dmgMult, swords, orbs, lvl);
        this.combat.healPlayer(maxHp);
        const art = getWeaponArtForLevel(lvl);
        this.spawnWorldPopup(this.player.pos, `LV.${lvl} · ${art.label.toUpperCase()}!`, 'waystone', 2.1);
        this.showToast(`LV.${lvl} ${art.label}! ${art.unlockSummary} · HP ${maxHp}`, 4.5);
        this.companion.playTransformSfx(true);
      },
      onChapterCleared: (_chNum, chId) => {
        window.setTimeout(() => {
          if (this.cutscenes.play(chId as StoryCutsceneId, this.getCutsceneContext(), false)) {
            this.hud.setCutsceneActive(true);
          }
        }, 420);
      },
      onUnlockMilestone: (milestone) => {
        if (milestone === 'katana') {
          window.setTimeout(() => {
            if (this.cutscenes.play('unlock_katana', this.getCutsceneContext(), false)) {
              this.hud.setCutsceneActive(true);
            }
          }, 360);
        } else if (milestone === 'dual_wield') {
          window.setTimeout(() => {
            if (this.cutscenes.play('unlock_dual_wield', this.getCutsceneContext(), false)) {
              this.hud.setCutsceneActive(true);
            }
          }, 360);
        } else if (milestone === 'tri_blade') {
          this.showToast('⚔⚔⚔ TRI-BLADE SOVEREIGN (3⚔ MAX) UNLOCKED!', 5.0);
        }
      },
    });
    this.combat.setProgressionStats(
      this.story.maxHp,
      this.story.damageMultiplier,
      this.story.unlockedSwords,
      this.story.unlockedOrbs,
      this.story.level
    );
    this.combat.onCombatHit = (resGain) => this.story.addResonance(resGain);
    this.combat.onMonsterSlain = (arch, name, pos) => {
      const xpGain = this.story.recordKill(arch, name);
      this.spawnWorldPopup(pos, `+${xpGain} XP`, 'shard', 2.0);
    };
    this.combat.onHordeCleared = (_groupKey, label) => {
      this.sparks += 75;
      this.story.addXp(80);
      this.showToast(`HORDE CLEARED: ${label}! +75✦ · +80 XP`, 3.6);
      if (!this.cutscenes.isPlaying && !this.opening.isPlaying) {
        window.setTimeout(() => {
          if (!this.story.completed) {
            this.cutscenes.play('horde_clear', this.getCutsceneContext(), false);
          }
        }, 550);
      }
    };
    this.combat.onPlayerDowned = () => {
      this.travelToLocation('street');
      this.showToast('Ward Recall! Recovered at Harbor Plaza', 3.2);
    };
    (
      this.combat as CombatAndMonstersController & {
        onDamageEvent?: (worldPos: THREE.Vector3, amount: number, label?: string) => void;
      }
    ).onDamageEvent = (worldPos, amount, label) => {
      const rounded = Math.round(amount);
      const isDeflect = Boolean(label && label.toLowerCase().includes('deflect'));
      const text = label
        ? rounded > 0 && !label.includes(String(rounded))
          ? `${label} -${rounded}`
          : label
        : `-${rounded}`;
      const kind: FloatingPopupKind = isDeflect ? 'deflect' : rounded >= 110 ? 'crit' : 'damage';
      this.spawnWorldPopup(worldPos, text, kind, 1.0);
    };

    this.sailingBuilder = new SailingAndBuilderController(this.scene, this.mats, (msg) =>
      this.showToast(msg, 2.8)
    );

    this.kaiju = new KaijuEventController(this.scene, this.world.npcs, this.world, {
      onAlertStart: (name, district) => {
        if (!this.opening.isPlaying && !this.chillMode) {
          this.companion.playKaijuSirenSfx();
          this.kaijuSirenTimer = 1.9;
        }
        this.showToast(`⚠ RED ALERT: ${name} approaching ${district}! Citizens evacuating!`, 4.5);
        this.showReply(`Vanguard Alert: ${name} breaching ${district}! Evacuating civilians to Emerald Shelter — heading to intercept!`, 7.0);
      },
      onKaijuSpawn: (name) => {
        if (!this.opening.consumeLanding() && !this.opening.isPlaying && !this.chillMode) {
          this.companion.playKaijuSirenSfx();
        }
        this.showToast(`⚠ ${name} LANDED! Press [T] or click Intercept to engage!`, 3.6);
      },
      onKaijuDefeated: (name, sp, xp) => {
        this.sparks += sp;
        this.story.addXp(xp);
        this.companion.playAllClearSfx();
        this.opening.victory(this);
        this.showToast(`ALL CLEAR · ${name} Defeated! +${sp}✦ · +${xp} XP`, 4.5);
        this.showReply(`Harbor secured! ${name} is down — all citizens returning safely from Emerald Shelter!`, 6.5);
      },
      onKaijuDefeatedCutscene: () => {
        if (!this.opening.isPlaying) {
          window.setTimeout(() => {
            if (this.cutscenes.play('kaiju_victory', this.getCutsceneContext(), false)) {
              this.hud.setCutsceneActive(true);
            }
          }, 450);
        }
      },
      onReward: (sp, msg) => {
        this.sparks += sp;
        this.showToast(msg, 3.2);
      },
      onDamagePlayer: (dmg) => this.combat.applyExternalDamage(dmg),
      onDamageEvent: (worldPos, amount, label) => {
        const rounded = Math.round(amount);
        const text = label
          ? rounded > 0 && !label.includes(String(rounded))
            ? `${label} -${rounded}`
            : label
          : `-${rounded}`;
        const kind: FloatingPopupKind = label?.includes('Deflect') ? 'deflect' : rounded >= 65 ? 'crit' : 'damage';
        this.spawnWorldPopup(worldPos, text, kind, 1.0);
      },
      onCombatHit: (resGain) => this.story.addResonance(resGain),
      onShake: (amt) => this.input.addShake(amt),
      onStylePoints: (pts, label) => {
        this.combat.styleScore += pts;
        this.combat.styleLabel = label;
      },
    });
    this.combat.externalBossHook = {
      getPos: () => this.kaiju.getActivePosition(),
      getRadius: () => 4.2,
      damage: (dmg, label) => this.kaiju.damageKaiju(dmg, label),
    };

    this.companion = new CompanionAndAudioController({
      setVibe: (v) => this.setVibe(v),
      setOutfit: (o) => void this.setOutfit(o),
      gotoZone: (z) => this.gotoZone(z),
      sailTo: (name) => {
        this.sailingBuilder.sailToIsland(name);
      },
      toggleSpider: (force) => this.toggleSpider(force),
      toggleSword: (force) => this.toggleSword(force),
      huntNearestMonster: () => this.huntNearestMonster(),
      openStory: () => this.hud.toggleDrawer('quests', true),
      trackObjective: () => this.trackStoryObjective(),
      healSelf: () => this.useResonanceHeal(),
      triggerKaiju: () => this.triggerOrInterceptKaiju(),
      buildPreset: (id) => {
        this.sailingBuilder.setSelectedItem(id);
        this.sailingBuilder.updateGhostAim(this.player.pos, this.input.yaw, this.world);
        this.sailingBuilder.placeAtGhost();
      },
    });

    this.hud = new HudController({
      gotoZone: (z) => this.gotoZone(z),
      travelToLocation: (id) => this.travelToLocation(id),
      sailToIsland: (id) => {
        this.sailingBuilder.sailToIsland(id);
      },
      setVibe: (v) => this.setVibe(v),
      cycleVibe: () => this.cycleVibe(),
      cycleWeather: () => this.cycleWeatherMode(),
      setOutfit: (o) => void this.setOutfit(o),
      setFraming: (f) => this.input.applyFraming(f),
      cycleWalkStyle: () => this.cycleWalkStyle(),
      cycleCameraFlow: () => {
        const mode = this.input.cycleCameraFlow();
        const lbl =
          mode === 'walk_edge'
            ? 'Walk + Edge Pan'
            : mode === 'walk_only'
              ? 'Walk Follow Only'
              : 'Manual Orbit';
        this.showToast(`Camera Flow: ${lbl}`, 2.0);
      },
      toggleMusic: () => void this.companion.toggleMusic(),
      toggleSound: () => void this.handleToggleSound(),
      toggleVoice: () => {
        this.companion.voiceOn = !this.companion.voiceOn;
      },
      toggleVoiceDuck: () => {
        this.companion.voiceDuck = !this.companion.voiceDuck;
      },
      toggleAutoAi: () => {
        this.companion.autoAi = !this.companion.autoAi;
      },
      cycleBetaHair: () => void this.handleCycleBetaHair(),
      toggleSailing: () => this.toggleSailing(),
      toggleBuildMode: () => this.toggleBuildMode(),
      selectBuildItem: (id) => this.sailingBuilder.setSelectedItem(id),
      rotateBuild: () => this.sailingBuilder.rotatePreview(45),
      toggleGridSnap: () => {
        this.sailingBuilder.gridSnap = !this.sailingBuilder.gridSnap;
        this.showToast(`Grid Snap: ${this.sailingBuilder.gridSnap ? 'ON' : 'OFF'}`, 1.8);
      },
      undoBuild: () => this.sailingBuilder.undoLastBuild(),
      placeBuild: () => {
        if (this.sailingBuilder.buildMode) this.sailingBuilder.placeAtGhost();
      },
      jump: () => this.performJump(),
      slash: () => this.doSwordSlash(),
      martial: () => this.doMartialStrike(),
      toggleSword: () => this.toggleSword(),
      toggleSpider: () => this.toggleSpider(),
      blast: () => this.triggerPulseBlast(),
      webZip: () => this.performWebZipOrDash(),
      starfall: () => this.triggerStarfallStrike(),
      vortex: () => this.triggerGravityVortex(),
      tk: () => {
        this.avatar.triggerTkAnim();
        this.companion.playAbilitySfx('tk');
        this.showToast(this.combat.toggleTelekinesis(this.player.pos, this.input.yaw), 2.4);
      },
      hoverboard: () => this.toggleHoverboard(),
      railGrind: () => this.toggleRailGrind(),
      sendChat: (txt) => void this.handleChat(txt),
      useResonanceHeal: () => this.useResonanceHeal(),
      huntNearest: () => this.huntNearestMonster(),
      trackStoryObjective: () => this.trackStoryObjective(),
      dismissStoryBanner: () => this.story.dismissBanner(),
      replayIntro: () => {
        this.opening.play(this, 'replay');
        this.hud.setCutsceneActive(this.opening.isPlaying);
      },
      playCutscene: (id) => {
        const started = this.cutscenes.play(id, this.getCutsceneContext(), true);
        if (started) this.hud.setCutsceneActive(true);
      },
      toggleChillMode: () => this.toggleChillMode(),
      sipCoffee: () => this.runActivity('coffee'),
      interactNearest: () => {
        this.interactNearestObject();
      },
      resetStory: () => {
        this.opening.reset(this);
        this.story.resetProgress();
        this.travelToLocation('street');
        this.showToast('Campaign reset — Ch.1 Breach in Midtown Alley!', 2.8);
      },
      triggerOrInterceptKaiju: () => this.triggerOrInterceptKaiju(),
      setColabUrl: (url) => {
        const res = this.companion.setColabUrl(url);
        this.showToast(res ? `Colab GPU endpoint saved: ${res}` : 'Cleared Colab endpoint', 3.0);
      },
      setPromptOverride: (m) => {
        this.input.inputPromptOverride = m;
        this.showToast(`HUD Prompts: ${m.toUpperCase()}`, 1.8);
      },
      toggleAnimeStyle: () => this.toggleAnimeStyle(),
      cycleAuraMode: () => this.handleCycleAuraMode(),
      startSlashRebind: () => {
        this.input.awaitingSlashRebind = true;
        this.showToast('Press any key for Dedicated Slash (Esc to cancel)...', 4.0);
      },
      setSlashPreset: (code) => {
        const saved = this.input.setSlashKey(code);
        this.showToast(`Slash Key set to [${formatKeyCodeLabel(saved)}]`, 2.2);
      },
      setTouchMove: (nx, ny, sprint) => this.input?.setTouchMove(nx, ny, sprint),
      rematchBoss: () => {
        this.combat.rematchBoss();
        this.showToast('Obsidian Titan awaits in Obsidian Cavern!', 2.8);
      },
    });

    this.input = new InputController(
      canvas,
      this.camera,
      {
        jump: () => this.performJump(),
        interactNearest: () => this.interactNearestObject(),
        canAutoSlash: () => !this.isPeacefulNonBattleMode(),
        toggleSpider: () => this.toggleSpider(),
        toggleSword: () => this.toggleSword(),
        swordSlash: () => this.doSwordSlash(),
        martialStrike: () => this.doMartialStrike(),
        webZipOrDash: () => this.performWebZipOrDash(),
        pulseBlast: () => this.triggerPulseBlast(),
        telekinesis: () => {
          this.avatar.triggerTkAnim();
          this.companion.playAbilitySfx('tk');
          this.showToast(this.combat.toggleTelekinesis(this.player.pos, this.input.yaw), 2.4);
        },
        toggleHoverboard: () => this.toggleHoverboard(),
        starfallStrike: () => this.triggerStarfallStrike(),
        gravityVortex: () => this.triggerGravityVortex(),
        toggleRailGrind: () => this.toggleRailGrind(),
        toggleSailing: () => this.toggleSailing(),
        toggleBuildMode: () => this.toggleBuildMode(),
        toggleWorldMap: () => this.hud.toggleDrawer('atlas'),
        toggleSettings: () => this.hud.toggleSettingsDrawer(),
        toggleControlsGuide: () => this.hud.toggleControlsDrawer(),
        toggleMinimalHud: () => this.hud.toggleMinimalHud(),
        toggleAnimeLook: () => this.toggleAnimeStyle(),
        toggleAura: () => this.handleCycleAuraMode(),
        triggerKaijuAlert: () => this.triggerOrInterceptKaiju(),
        closeActiveDrawer: () => this.hud.closeActiveDrawer(),
        cycleVibe: () => this.cycleVibe(),
        cycleZone: (step) => this.cycleZone(step),
        adjustFloor: (d) =>
          this.showToast(`Build Height: ${(this.sailingBuilder.adjustFloor(d) * 0.5).toFixed(1)}m`, 1.5),
        toggleGridSnap: () => {
          this.sailingBuilder.gridSnap = !this.sailingBuilder.gridSnap;
          this.showToast(`Grid Snap: ${this.sailingBuilder.gridSnap ? 'ON' : 'OFF'}`, 1.5);
        },
        rotateBuildPreview: () =>
          this.showToast(`Rotated ${this.sailingBuilder.rotatePreview(45)}°`, 1.5),
        undoBuild: () => this.sailingBuilder.undoLastBuild(),
        buildPlaceOrInteract: () => {
          if (this.sailingBuilder.buildMode) {
            this.sailingBuilder.placeAtGhost();
          }
        },
        handleWorldClick: (ndcX, ndcY) => this.handleWorldClick(ndcX, ndcY),
        handleRightClick: (ndcX, ndcY) => this.handleRightClick(ndcX, ndcY),
      },
      () => this.hud.isTextInputFocused(),
      () => this.sailingBuilder.buildMode,
      () => this.sailingBuilder.isSailing
    );

    this.input.onSlashRebound = (newCode) => {
      this.showToast(`Slash Key updated to [${formatKeyCodeLabel(newCode)}]`, 2.4);
    };

    window.addEventListener('blur', () => this.player.setWalkTarget(null));
    window.addEventListener('resize', () => this.onResize());
    window.addEventListener(
      'pointerdown',
      () => this.companion.ensureAudioUnlocked(),
      { once: true }
    );

    setLoad(82, 'Loading Kimuki VRM character rig...');
    void this.avatar.setOutfit('default').finally(() => {
      setLoad(100, 'Ready!');
      setTimeout(() => {
        const ov = document.getElementById('loading-overlay');
        if (ov) {
          ov.classList.add('done');
          ov.style.pointerEvents = 'none';
        }
      }, 220);
    });

    window.kimukiApp = this;
    const qaParam = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('qa') : null;
    if (qaParam === 'anatomical') {
      this.qaModeActive = true;
      void this.startAnatomicalQaOverlay();
    } else {
      this.opening.mount(this);
    }
    this.syncHudNow();
    requestAnimationFrame((t) => this.loop(t));
  }

  public runAnatomicalQa(): AnatomicalQaReport | null {
    const vrm = this.avatar.sceneRig;
    if (!vrm) return null;
    const savedPos = this.avatar.root.position.clone();
    const savedRot = this.avatar.root.rotation.clone();
    const savedPivPos = this.avatar.modelPivot.position.clone();
    const savedPivRot = this.avatar.modelPivot.rotation.clone();
    const savedPose = vrm.humanoid.getNormalizedPose();
    try {
      const specs = buildKimukiQaSpecs(
        this.avatar,
        (style, elapsed, progress, dt) => applyStoryCutscenePose(vrm, style, elapsed, progress, dt),
        (t, dt) => this.opening.applySitPoseSample(this, t, dt, false)
      );
      const report = runShotSuite(vrm, this.avatar.root, specs);
      this.lastQaReport = report;
      return report;
    } finally {
      this.avatar.root.position.copy(savedPos);
      this.avatar.root.rotation.copy(savedRot);
      this.avatar.modelPivot.position.copy(savedPivPos);
      this.avatar.modelPivot.rotation.copy(savedPivRot);
      vrm.humanoid.resetNormalizedPose();
      vrm.humanoid.setNormalizedPose(savedPose);
      vrm.update(0);
    }
  }

  private async startAnatomicalQaOverlay(): Promise<void> {
    this.toggleChillMode(true);
    // Wait until default VRM rig finishes streaming in
    const waitStart = performance.now();
    while (!this.avatar.sceneRig && performance.now() - waitStart < 25000) {
      await new Promise((r) => setTimeout(r, 120));
    }
    const vrm = this.avatar.sceneRig;
    if (!vrm) return;

    const hudRoot = document.getElementById('hud-root');
    if (hudRoot) hudRoot.style.visibility = 'hidden';
    this.avatar.plumbob.visible = false;

    const panel = document.createElement('aside');
    panel.id = 'anatomical-qa-panel';
    panel.style.cssText =
      'position:fixed;left:14px;top:14px;bottom:14px;width:min(490px,46vw);z-index:20000;overflow:auto;padding:14px 16px;background:rgba(10,14,26,0.92);border:1px solid rgba(92,242,226,0.5);border-left:4px solid #3df2a7;color:#f4f7ff;font:12.5px/1.45 ui-monospace,Consolas,monospace;border-radius:6px;box-shadow:0 12px 32px rgba(0,0,0,0.6)';

    const header = document.createElement('div');
    header.style.cssText = 'font-weight:700;font-size:14px;margin-bottom:8px';
    panel.appendChild(header);

    const outfitRow = document.createElement('div');
    outfitRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px';
    panel.appendChild(outfitRow);

    const poseLabel = document.createElement('div');
    poseLabel.id = 'qa-diag-pose';
    poseLabel.style.cssText = 'margin-bottom:8px;color:#7ff8ff';
    panel.appendChild(poseLabel);

    const btnWrap = document.createElement('div');
    btnWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px';
    panel.appendChild(btnWrap);

    const pre = document.createElement('pre');
    pre.id = 'qa-report-json';
    pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;margin:0;font-size:11px;color:#d6e4ff';
    panel.appendChild(pre);
    document.body.appendChild(panel);

    let activeSpecs = buildKimukiQaSpecs(
      this.avatar,
      (style, elapsed, progress, dt) => applyStoryCutscenePose(vrm, style, elapsed, progress, dt),
      (t, dt) => this.opening.applySitPoseSample(this, t, dt, false)
    );

    const inspectShot = (shotId: string, frameFrac = 0.5) => {
      const liveVrm = this.avatar.sceneRig;
      if (!liveVrm) return;
      const spec = activeSpecs.find((s) => s.id === shotId);
      if (!spec) return;
      this.qaFreezePose = true;
      this.avatar.root.position.set(0, 0.08, 12.5);
      this.avatar.root.rotation.set(0, 0, 0);
      const targetFrame = Math.min(spec.frames - 1, Math.max(0, Math.round((spec.frames - 1) * frameFrac)));
      for (let f = 0; f <= targetFrame; f++) {
        spec.step(f, spec.frames);
      }
      positionFront34DiagCamera(liveVrm, this.avatar.root, this.camera, 1);
      poseLabel.textContent = `A5 Front-3/4 Diag [${this.avatar.currentOutfit}]: ${shotId} (frame ${targetFrame}/${spec.frames - 1})`;
    };

    const renderSingleReport = (outfit: OutfitId, report: AnatomicalQaReport) => {
      const liveVrm = this.avatar.sceneRig!;
      activeSpecs = buildKimukiQaSpecs(
        this.avatar,
        (style, elapsed, progress, dt) => applyStoryCutscenePose(liveVrm, style, elapsed, progress, dt),
        (t, dt) => this.opening.applySitPoseSample(this, t, dt, false)
      );
      panel.style.borderLeftColor = report.passed ? '#3df2a7' : '#ff556c';
      header.textContent = `ANATOMICAL QA (A1-A5) [${outfit.toUpperCase()}]: ${report.passed ? 'PASSED' : 'FAILED'} · ${report.totalShots - report.failingShots}/${report.totalShots} shots clean · ${report.totalViolations} violations`;
      btnWrap.replaceChildren();
      for (const sh of report.shots) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = `${sh.passed ? '✓' : '✕'} ${sh.shot}`;
        b.style.cssText =
          'cursor:pointer;padding:3px 7px;border-radius:4px;font:11.5px ui-monospace,Consolas,monospace;color:#fff;border:1px solid ' +
          (sh.passed ? 'rgba(61,242,167,0.5)' : 'rgba(255,85,108,0.85)') +
          ';background:' +
          (sh.passed ? 'rgba(24,58,52,0.8)' : 'rgba(110,20,38,0.88)');
        b.onclick = () => inspectShot(sh.shot, 0.5);
        btnWrap.appendChild(b);
      }
      pre.textContent = JSON.stringify(
        {
          outfit,
          passed: report.passed,
          totalShots: report.totalShots,
          failingShots: report.failingShots,
          totalViolations: report.totalViolations,
          failingDetails: report.shots.filter((s) => !s.passed),
          passingSummary: report.shots
            .filter((s) => s.passed)
            .map((s) => `${s.shot} (minU=${s.minEllipsoidU}, maxWr=${s.maxWristBendDeg}°)`)
            .join(', '),
        },
        null,
        2
      );
      const firstFail = report.shots.find((s) => !s.passed);
      if (firstFail) {
        const firstV = report.violations.find((v) => v.shot === firstFail.shot);
        const frac = firstV ? firstV.frame / Math.max(1, firstFail.framesSampled - 1) : 0.5;
        inspectShot(firstFail.shot, frac);
      } else {
        inspectShot('loco_idle_sword_seal', 0.5);
      }
    };

    const switchAndAuditOutfit = async (outfit: OutfitId) => {
      poseLabel.textContent = `Loading VRM outfit "${outfit}" and running 28-shot A1-A5 audit...`;
      await this.avatar.setOutfit(outfit);
      const r = this.runAnatomicalQa();
      if (r) renderSingleReport(outfit, r);
    };

    const auditAllOutfits = async () => {
      const results: Array<{
        outfit: OutfitId;
        passed: boolean;
        totalShots: number;
        failingShots: number;
        totalViolations: number;
        worstMinU: number;
        maxWristDeg: number;
      }> = [];
      for (const oid of ['default', 'knit', 'studio'] as OutfitId[]) {
        poseLabel.textContent = `Multi-Outfit QA: loading & auditing "${oid}"...`;
        await this.avatar.setOutfit(oid);
        const r = this.runAnatomicalQa();
        if (r) {
          results.push({
            outfit: oid,
            passed: r.passed,
            totalShots: r.totalShots,
            failingShots: r.failingShots,
            totalViolations: r.totalViolations,
            worstMinU: Math.min(...r.shots.map((s) => s.minEllipsoidU)),
            maxWristDeg: Math.max(...r.shots.map((s) => s.maxWristBendDeg)),
          });
          if (oid === 'studio') renderSingleReport(oid, r);
        }
      }
      const totalShots = results.reduce((a, b) => a + b.totalShots, 0);
      const totalViolations = results.reduce((a, b) => a + b.totalViolations, 0);
      const allPassed = results.every((x) => x.passed);
      panel.style.borderLeftColor = allPassed ? '#3df2a7' : '#ff556c';
      header.textContent = `MULTI-OUTFIT QA (A1-A5): ${allPassed ? 'PASSED' : 'FAILED'} · ${totalShots - results.reduce((a, b) => a + b.failingShots, 0)}/${totalShots} shots clean · ${totalViolations} violations`;
      pre.textContent = JSON.stringify({ passed: allPassed, totalShots, totalViolations, outfits: results }, null, 2);
      inspectShot('loco_idle_sword_seal', 0.5);
    };

    const mkOutfitBtn = (lbl: string, fn: () => void, accent = false) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = lbl;
      b.style.cssText =
        'cursor:pointer;padding:5px 9px;border-radius:4px;font:700 11.5px ui-monospace,Consolas,monospace;color:#fff;border:1px solid ' +
        (accent ? '#f8ad3d' : 'rgba(92,242,226,0.65)') +
        ';background:' +
        (accent ? 'rgba(130,82,18,0.88)' : 'rgba(20,38,60,0.9)');
      b.onclick = fn;
      return b;
    };
    outfitRow.append(
      mkOutfitBtn('Outfit: Default', () => void switchAndAuditOutfit('default')),
      mkOutfitBtn('Outfit: Knit', () => void switchAndAuditOutfit('knit')),
      mkOutfitBtn('Outfit: Studio', () => void switchAndAuditOutfit('studio')),
      mkOutfitBtn('Audit All 3 Outfits (99 Shots)', () => void auditAllOutfits(), true)
    );

    const initialReport = this.runAnatomicalQa();
    if (initialReport) renderSingleReport(this.avatar.currentOutfit, initialReport);
  }

  private getCutsceneContext(): StoryCutsceneContext {
    return {
      camera: this.camera,
      renderer: this.renderer,
      world: this.world,
      avatar: this.avatar,
      player: this.player,
      input: this.input,
      lighting: this.lighting,
      companion: this.companion,
      isOpeningPlaying: () => this.opening.isPlaying,
    };
  }

  public triggerPulseBlast(): void {
    if (this.combat.pulseCooldown > 0) {
      this.showToast(`Pulse Blast recharging (${this.combat.pulseCooldown.toFixed(1)}s)`, 1.6);
      return;
    }
    if (!this.story.consumeResonance(15)) {
      this.showToast('Need 15 Spirit Resonance for Pulse Blast!', 2.0);
      return;
    }
    this.avatar.triggerPulseAnim();
    this.companion.playAbilitySfx('blast');
    this.lighting.triggerImpactFlash(
      0.58,
      this.avatar.auraMode !== 'off' ? this.avatar.getAuraAccentHex() : '#7cf6ff'
    );
    this.showToast(this.combat.pulseBlast(this.player.pos), 2.2);
  }

  public triggerGravityVortex(): void {
    if (this.combat.vortexCooldown > 0) {
      this.showToast(`Gravity Vortex recharging (${this.combat.vortexCooldown.toFixed(1)}s)`, 1.6);
      return;
    }
    if (!this.story.consumeResonance(25)) {
      this.showToast('Need 25 Spirit Resonance for Gravity Vortex [Z]!', 2.0);
      return;
    }
    this.avatar.triggerVortexAnim();
    this.companion.playAbilitySfx('vortex');
    this.showToast(this.combat.gravityVortex(this.player.pos, this.player.yawDeg), 2.4);
  }

  public triggerStarfallStrike(): void {
    if (this.combat.starfallCooldown > 0) {
      this.showToast(`Starfall recharging (${this.combat.starfallCooldown.toFixed(1)}s)`, 1.6);
      return;
    }
    if (!this.story.consumeResonance(35)) {
      this.showToast('Need 35 Spirit Resonance for Starfall Strike [X]!', 2.0);
      return;
    }
    this.avatar.triggerStarfallAnim();
    this.companion.playAbilitySfx('starfall');
    this.showToast(this.combat.starfallStrike(this.player.pos, this.player.yawDeg), 2.4);
  }

  public performJump(): void {
    if (this.combat.railGrinding) {
      this.combat.railGrinding = false;
      const a = this.combat.railAngle;
      this.player.vel.set(-Math.sin(a) * 8.5, 9.2, Math.cos(a) * 8.5);
      this.player.grounded = false;
      this.player.jumpsLeft = 1;
      this.avatar.triggerFlipAnim();
      this.companion.playJumpSfx();
      this.showToast('Leapt off Solstice Sky-Rail! Press [B] anytime to re-grind', 2.2);
      return;
    }
    const isDoubleJump = !this.player.grounded && !this.player.isSwimming && !this.player.isWallCrawling;
    if (this.player.jump()) {
      if (isDoubleJump) this.avatar.triggerFlipAnim();
      this.companion.playJumpSfx();
    }
  }

  public toggleChillMode(force?: boolean): void {
    this.chillMode = force ?? !this.chillMode;
    this.kaiju.setChillMode(this.chillMode);
    this.combat.chillMode = this.chillMode;
    if (this.chillMode) {
      this.lighting.redAlertAmount = 0;
    }
    this.showToast(
      this.chillMode
        ? '☕ Chill Mode ON — Kaiju paused & wild monsters peaceful! Grab coffee or [N] Build'
        : 'Chill Mode OFF — Harbor patrol & Kaiju alerts active',
      3.2
    );
  }

  public showToast(msg: string, sec = 2.4): void {
    this.toastText = msg;
    this.toastTtl = sec;
  }

  public showReply(msg: string, sec = 7.0): void {
    this.replyText = msg;
    this.replyTtl = sec;
  }

  public setVibe(v: VibeId): void {
    this.lighting.setVibe(v);
    void this.companion.playStemForVibe(v);
    this.showToast(`Vibe: ${v.replace('_', ' ')}`, 2.0);
  }

  public cycleVibe(): void {
    const order: VibeId[] = ['golden_lounge', 'lofi_chill', 'midnight_vibe', 'studio_focus'];
    const next = order[(order.indexOf(this.lighting.currentVibe) + 1) % order.length];
    this.setVibe(next);
  }

  public cycleWeatherMode(): void {
    const mode = this.weather.cycleMode();
    const labelMap: Record<typeof mode, string> = {
      auto: 'Auto (Dynamic Rain + Mountain Snow)',
      rain: 'Harbor Rain',
      storm: 'Coastal Storm',
      snow: 'Alpine Snowfall',
      clear: 'Clear Skies',
    };
    this.showToast(`Weather: ${labelMap[mode]}`, 2.4);
  }

  public async setOutfit(o: OutfitId): Promise<void> {
    this.showToast(`Switching outfit: ${o}...`, 1.5);
    await this.avatar.setOutfit(o);
    this.showToast(`Outfit ready: ${o}`, 2.0);
  }

  public cycleWalkStyle(): void {
    const order: WalkStyleId[] = ['relaxed', 'strut', 'stealth'];
    this.player.walkStyle = order[(order.indexOf(this.player.walkStyle) + 1) % order.length];
    this.showToast(`Walk Style: ${this.player.walkStyle}`, 1.8);
  }

  private async handleToggleSound(): Promise<void> {
    const enabled = await this.companion.enableOrToggleSound();
    if (enabled && this.companion.isAudioRunning()) {
      this.showToast('🔊 Sound ON — Music & SFX active', 2.0);
    } else if (!this.companion.isAudioRunning()) {
      this.showToast('🔇 Audio blocked by browser — click Sound again', 2.4);
    } else {
      this.showToast('🔇 Sound Muted', 1.8);
    }
  }

  private async handleCycleBetaHair(): Promise<void> {
    const mode = await this.avatar.cycleBetaHairMode();
    this.showToast(`StrandFluid 3D (Beta): ${BETA_HAIR_MODE_META[mode].toastLabel}`, 2.2);
  }

  public gotoZone(zone: ZoneId): void {
    const target = WORLD_LOCATIONS.find((l) => l.zone === zone) ?? WORLD_LOCATIONS[0];
    this.travelToLocation(target.id);
  }

  public cycleZone(step: number): void {
    const zones: ZoneId[] = ['loft', 'rooftop', 'street', 'boulevard', 'island', 'dungeon'];
    const next = zones[(zones.indexOf(this.currentZone) + step + zones.length) % zones.length];
    this.gotoZone(next);
  }

  public travelToLocation(locId: string): void {
    const loc = WORLD_LOCATIONS.find((l) => l.id === locId);
    if (!loc) return;
    this.sailingBuilder.isSailing = false;
    this.combat.railGrinding = false;
    this.currentZone = loc.zone;
    this.player.teleportTo(loc.spawn[0], loc.spawn[1], loc.spawn[2]);

    if (loc.id === 'loft' || loc.id === 'rooftop') {
      (this.combat as { clearTransientCombatVfx?: () => void }).clearTransientCombatVfx?.();
    }

    if (loc.id === 'boulevard') {
      this.player.yawDeg = 90;
      this.input.snapCamera(this.player.pos, 270, 18, 5.4);
    } else if (loc.id === 'loft') {
      this.player.yawDeg = 180;
      this.input.snapCamera(this.player.pos, 180, 18, 5.4);
    } else {
      this.player.yawDeg = 0;
      this.input.snapCamera(this.player.pos, 180, 18, 5.4);
    }

    this.statusLine = `${loc.name} · Cozy & Grounded`;
    this.showToast(`Entered ${loc.name}`, 2.4);
  }

  public toggleSpider(force?: boolean): void {
    this.player.spiderMode = force ?? !this.player.spiderMode;
    this.showToast(
      `Spider-Man Parkour ${this.player.spiderMode ? 'ON — run at any building to climb!' : 'OFF'}`,
      2.4
    );
  }

  public toggleSword(force?: boolean): void {
    if (force !== undefined && this.combat.swordEquipped === force) return;
    const on = this.combat.toggleSword();
    const weaponName = this.story.level < 2 ? 'Psychic Remote' : 'Psychic Floating Blade';
    this.showToast(`${weaponName} ${on ? 'ON' : 'SHEATHED'}`, 2.0);
  }

  private handleCycleAuraMode(): void {
    const mode = this.avatar.cycleAuraMode();
    const active = mode !== 'off';
    const accent = this.avatar.getAuraAccentHex();
    this.combat.auraEmpower = active;
    this.combat.auraColorHex = accent;
    this.companion.playAuraPowerUpSfx(active);
    if (active) {
      this.lighting.triggerImpactFlash(0.65, accent);
      this.input.addShake(0.18);
    }
    const label =
      mode === 'astral'
        ? 'Astral Surge (+25% DMG)'
        : mode === 'solar'
          ? 'Solar Flare (+25% DMG)'
          : mode === 'crimson'
            ? 'Crimson Nova (+25% DMG)'
            : 'OFF';
    this.showToast(`✦ Powered Aura Mode: ${label}`, 2.4);
  }

  public toggleAnimeStyle(force?: boolean): void {
    const on = this.lighting.toggleAnimeStyle(force);
    this.showToast(on ? 'Render Style: Anime Cel & Ink (L)' : 'Render Style: Cinematic PBR (L)', 2.2);
  }

  public doSwordSlash(explicitTarget?: THREE.Vector3 | null): void {
    const res = this.combat.requestSwordSlash(
      this.player.pos,
      this.player.yawDeg,
      this.input.yaw,
      explicitTarget
    );
    if (res.didSlash) this.applySlashFeedback(res);
  }

  public performWebZipOrDash(): void {
    this.avatar.triggerDashAnim();
    const pd = this.combat.tryTriggerPerfectDodge(this.player.pos);
    if (pd.triggered) {
      this.companion.playPerfectDodgeSfx();
      this.lighting.triggerImpactFlash(0.88, '#6cf7ff');
      this.spawnWorldPopup(this.player.pos, '⚡ PERFECT DODGE!', 'waystone', 2.05);
      this.player.webZipOrDash(this.world, this.input.yaw, () => undefined);
      this.showToast(`⚡ PERFECT DODGE (${pd.sourceLabel})! Press [Q] for FLASH COUNTER-KICK!`, 2.6);
      return;
    }
    this.companion.playDashSfx();
    this.player.webZipOrDash(this.world, this.input.yaw, (msg) => this.showToast(msg, 1.8));
  }

  public doMartialStrike(explicitTarget?: THREE.Vector3 | null): void {
    if (this.sailingBuilder.isSailing) return;
    const res = this.combat.requestMartialStrike(
      this.player.pos,
      this.player.yawDeg,
      this.input.yaw,
      explicitTarget
    );
    if (res.didStrike) this.applyMartialFeedback(res);
  }

  private applyMartialFeedback(res: MartialExecutionResult): void {
    this.input.notifyCombatAction();
    this.player.combatFaceTimer = 0.38;
    this.player.yawDeg = (THREE.MathUtils.radToDeg(res.aimYawRad) + 360) % 360;

    const fx = Math.sin(res.aimYawRad);
    const fz = Math.cos(res.aimYawRad);
    const moveMag = this.input.moveInput.length();
    const moveDot =
      moveMag > 0.05 ? (this.input.moveInput.x * fx + this.input.moveInput.y * fz) / moveMag : 1;
    if (moveDot >= 0.2) {
      this.player.applyCombatImpulse(fx, fz, res.lungeSpeed, !this.player.grounded);
    }

    this.avatar.triggerMartialAnim(res.stage);
    this.companion.playMartialStrikeSfx(res.stage, res.hitCount > 0, res.killedCount > 0);
    if (res.isCounterKick) {
      this.spawnWorldPopup(this.player.pos, '⚡ FLASH COUNTER-KICK!', 'crit', 2.15);
      this.lighting.triggerImpactFlash(0.92, '#ffd052');
    } else if (res.hitCount > 0) {
      this.lighting.triggerImpactFlash(
        res.killedCount > 0 || res.stage === 4 ? 0.86 : 0.48,
        res.stage >= 3 ? '#ffd052' : '#7ef7ff'
      );
    }
    if (res.message) this.showToast(res.message, 2.0);
  }

  private applySlashFeedback(res: SlashExecutionResult): void {
    this.input.notifyCombatAction();
    this.player.combatFaceTimer = 0.36;
    this.player.yawDeg = (THREE.MathUtils.radToDeg(res.aimYawRad) + 360) % 360;

    // Kite-aware impulse: only lunge forward if pressing toward target or stationary
    const fx = Math.sin(res.aimYawRad);
    const fz = Math.cos(res.aimYawRad);
    const moveMag = this.input.moveInput.length();
    const moveDot =
      moveMag > 0.05 ? (this.input.moveInput.x * fx + this.input.moveInput.y * fz) / moveMag : 1;
    if (moveDot >= 0.25) {
      this.player.applyCombatImpulse(fx, fz, res.lungeSpeed, !this.player.grounded);
    }

    this.avatar.triggerSlashAnim(res.stage);
    this.companion.playSwordSlashSfx(res.stage, res.hitCount > 0, res.killedCount > 0);
    if (res.hitCount > 0) {
      this.lighting.triggerImpactFlash(
        res.killedCount > 0 || res.stage === 3 ? 0.82 : 0.45,
        res.stage === 3 ? '#ffe08a' : '#8ef7ff'
      );
    }
    if (res.message) this.showToast(res.message, 2.0);
  }

  public toggleHoverboard(): void {
    this.player.hoverboardActive = !this.player.hoverboardActive;
    if (this.player.hoverboardActive && this.combat.railGrinding) this.combat.railGrinding = false;
    this.showToast(`Hoverboard ${this.player.hoverboardActive ? 'ON' : 'OFF'}`, 2.0);
  }

  public toggleRailGrind(): void {
    if (this.combat.railGrinding) {
      this.combat.railGrinding = false;
      this.showToast('Hopped off Solstice Sky-Rail', 1.8);
      return;
    }
    this.sailingBuilder.isSailing = false;
    this.currentZone = 'island';
    this.combat.railGrinding = true;
    const c = this.world.skyRailCenter;
    const r = this.world.skyRailRadius;
    this.player.teleportTo(c.x + r, c.y + 0.1, c.z);
    this.showToast('Grinding Solstice Sky-Rail! Press [Space] or [B] to jump off', 2.8);
  }

  public toggleSailing(): void {
    this.combat.railGrinding = false;
    const on = this.sailingBuilder.toggleSailing(this.player.pos, this.world);
    if (!on) {
      // Disembark cleanly near nearest shore or Street Pier
      this.player.teleportTo(23.5, 0.2, 14.0);
      this.showToast('Docked back at Sakura Pier', 2.0);
    }
  }

  public toggleBuildMode(): void {
    const on = this.sailingBuilder.toggleBuildMode();
    this.showToast(on ? 'Sandbox Builder ON · Click / (A) to place' : 'Sandbox Builder OFF', 2.2);
  }

  public huntNearestMonster(): void {
    const nearest = this.combat.getNearestMonsterPos(this.player.pos, 140);
    if (!nearest) {
      this.travelToLocation('street');
      return;
    }
    this.player.teleportTo(nearest.x - 3.5, nearest.y + 0.1, nearest.z - 2.5);
    this.combat.enterCombatStance(7.0);
    this.input.recenterBehind(this.player.yawDeg);
    this.showToast('Engaged wild monster — Left-Click / [J] / (X) for Wind Wave!', 2.6);
  }

  public triggerOrInterceptKaiju(): void {
    if (this.kaiju.phase === 'calm' || this.kaiju.phase === 'cleared') {
      this.kaiju.triggerKaijuNow();
      return;
    }
    // Warp to intercept vantage 9.5m north of Kaiju with Psychic Blade drawn!
    this.sailingBuilder.isSailing = false;
    this.combat.railGrinding = false;
    this.currentZone = 'street';
    const kPos = this.kaiju.kaijuPos;
    this.player.teleportTo(kPos.x, Math.max(0.08, kPos.y), kPos.z - 9.5);
    this.player.yawDeg = 0;
    this.input.snapCamera(this.player.pos, 180, 16, 6.2);
    this.combat.enterCombatStance(8.0);
    this.showToast(`Intercepting ${this.kaiju.getHudState().kaijuName}!`, 2.6);
  }

  public useResonanceHeal(): void {
    if (this.combat.playerHp >= this.combat.playerMaxHp) {
      this.showToast('HP is already full!', 1.8);
      return;
    }
    if (!this.story.consumeResonance(35)) {
      this.showToast('Need 35 Spirit Resonance (attack foes to charge)!', 2.4);
      return;
    }
    const gained = this.combat.healPlayer(45);
    this.spawnWorldPopup(this.player.pos, `+${gained} HP`, 'shard', 1.7);
    this.showToast(`Resonance Heal +${gained} HP!`, 2.2);
    void this.companion.playSfx('SW_SFX_UiChime.mp3');
  }

  public trackStoryObjective(): void {
    if (this.story.completed) {
      this.travelToLocation('dungeon');
      return;
    }
    const locId = this.story.getActiveTargetLocationId();
    const targetPt = this.story.getActiveBeaconPosition();
    const dist = Math.hypot(targetPt.x - this.player.pos.x, targetPt.z - this.player.pos.z);
    if (dist > 28) {
      this.travelToLocation(locId);
    } else {
      const yawToTarget =
        (THREE.MathUtils.radToDeg(Math.atan2(targetPt.x - this.player.pos.x, targetPt.z - this.player.pos.z)) +
          360) %
        360;
      this.player.yawDeg = yawToTarget;
      this.input.recenterBehind(yawToTarget);
    }
    const snap = this.story.getHudSnapshot(this.combat.playerHp);
    this.showToast(`Objective: ${snap.objectiveText}`, 2.6);
  }

  public runActivity(act: string): void {
    if (act === 'coffee') {
      const gained = this.combat.healPlayer(25);
      this.story.addResonance(15);
      this.statusLine = this.chillMode
        ? 'Bean There Cafe · Peaceful Espresso & Calm Waters'
        : 'Field Espresso · +25 HP & +15 Spirit';
      this.spawnWorldPopup(this.player.pos, gained > 0 ? `+${gained} HP +15 Spirit` : '☕ Espresso Buff', 'shard', 1.8);
      this.showToast(
        gained > 0 ? `☕ Bean There Espresso: +${gained} HP · +15 Spirit!` : `☕ Espresso sipped · ${this.statusLine}`,
        2.6
      );
      void this.companion.playSfx('SW_SFX_CoffeeSip.mp3');
    } else if (act === 'laptop') {
      this.hud.toggleDrawer('quests', true);
    } else if (act === 'window') {
      this.cycleVibe();
      void this.companion.playSfx('SW_SFX_WindowChime.mp3');
    } else if (act === 'vinyl') {
      void this.companion.playSfx('SW_SFX_TurntableNeedle.mp3');
      void this.companion.toggleMusic();
    }
  }

  private async handleChat(msg: string): Promise<void> {
    const lower = msg.trim().toLowerCase();
    if (lower === 'rain' || lower.includes('make it rain') || lower === 'weather rain') {
      this.weather.setMode('rain');
      this.showToast('Weather: Harbor Rain', 2.4);
      this.showReply('Harbor Rain rolling in over the bay — cozy if you watch from the Floor 5 window!', 5.0);
      return;
    }
    if (lower === 'storm' || lower === 'thunder' || lower === 'weather storm') {
      this.weather.setMode('storm');
      this.showToast('Weather: Coastal Storm', 2.4);
      this.showReply('Coastal Storm front active — distant thunder and slanted rain over Harbor Ward!', 5.0);
      return;
    }
    if (lower === 'snow' || lower.includes('make it snow') || lower === 'weather snow') {
      this.weather.setMode('snow');
      this.showToast('Weather: Alpine Snowfall', 2.4);
      this.showReply('Soft mountain snowfall drifting across Harbor Ward!', 5.0);
      return;
    }
    if (lower === 'clear' || lower === 'sunny' || lower === 'weather clear') {
      this.weather.setMode('clear');
      this.showToast('Weather: Clear Skies', 2.4);
      this.showReply('Skies cleared over Harbor Ward!', 4.5);
      return;
    }
    if (lower === 'weather' || lower === 'weather auto') {
      this.weather.setMode('auto');
      this.showToast('Weather: Auto (Dynamic Rain + Mountain Snow)', 2.4);
      this.showReply('Automated Harbor weather active — coastal showers cycle naturally, with snow near Obsidian Mountain!', 5.5);
      return;
    }
    this.showReply('Relaying to Vanguard comms...');
    const reply = await this.companion.askKimuki(msg);
    this.showReply(reply, 8.5);
  }

  private isPeacefulNonBattleMode(): boolean {
    const onRoofDojo = this.currentZone === 'rooftop' || this.player.pos.y >= 17.0;
    if (onRoofDojo) return false;
    return (
      this.player.pos.y > 10.0 ||
      this.currentZone === 'loft' ||
      ((this.chillMode || this.combat.isInsideSafeRing(this.player.pos)) && !this.combat.swordEquipped)
    );
  }

  private getClickableWorldPos(mesh: THREE.Object3D): THREE.Vector3 {
    const pos = new THREE.Vector3();
    mesh.getWorldPosition(pos);
    if (pos.lengthSq() < 0.001) {
      const box = new THREE.Box3().setFromObject(mesh);
      if (!box.isEmpty()) box.getCenter(pos);
    }
    return pos;
  }

  private findNearestClickable(refPos: THREE.Vector3, maxDist = 3.2): (typeof this.world.clickables)[number] | null {
    let best: (typeof this.world.clickables)[number] | null = null;
    let bestD = maxDist;
    for (const c of this.world.clickables) {
      const p = this.getClickableWorldPos(c.mesh);
      // Keep Loft interactions on Loft floor and Street interactions on Street level
      if (Math.abs(p.y - refPos.y) > 4.2) continue;
      const d = Math.hypot(p.x - refPos.x, p.z - refPos.z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  public interactNearestObject(): boolean {
    if (this.sailingBuilder.buildMode || this.sailingBuilder.isSailing) return false;
    const nearest = this.findNearestClickable(this.player.pos, 3.6);
    if (!nearest) return false;
    return this.executeClickableInteraction(nearest);
  }

  private executeClickableInteraction(c: (typeof this.world.clickables)[number]): boolean {
    if (c.kind === 'loft_door') {
      if (c.mesh.name === 'Live Lounge street lift') {
        this.gotoZone('loft');
      } else {
        this.gotoZone('street');
        this.player.teleportTo(4.94, 0.08, 0.2);
        this.player.yawDeg = 0;
        this.input.snapCamera(this.player.pos, 206, 16, 4.8);
        this.showToast('Harbor Street · Bean There is just ahead', 2.6);
      }
      return true;
    }
    if (c.kind === 'sofa') {
      this.player.teleportTo(-1.6, 12.82, -1.12);
      this.player.yawDeg = 0;
      const gained = this.combat.healPlayer(this.combat.playerMaxHp);
      this.story.addResonance(25);
      this.statusLine = 'Floor 5 Loft · Lounging on Teal Velvet Sofa';
      this.spawnWorldPopup(this.player.pos, gained > 0 ? `+${gained} HP · Rested` : '🛋 Cozy Rest +25 Spirit', 'shard', 1.8);
      this.showToast('🛋 Lounging on Teal Velvet Sofa · Full HP & +25 Spirit!', 2.8);
      void this.companion.playSfx('SW_SFX_UiChime.mp3');
      return true;
    }
    if (c.kind === 'desk_lamp') {
      if (this.world.deskLampLight) {
        const isOn = this.world.deskLampLight.intensity > 0.1;
        this.world.deskLampLight.intensity = isOn ? 0.0 : 2.2;
        this.showToast(`💡 Studio Brass Lamp: ${isOn ? 'OFF' : 'ON'}`, 2.0);
      } else {
        this.showToast('💡 Toggled Studio Brass Lamp', 2.0);
      }
      void this.companion.playSfx('SW_SFX_UiChime.mp3');
      return true;
    }
    if (c.kind === 'window') {
      this.runActivity('window');
      return true;
    }
    if (c.kind === 'turntable') {
      this.runActivity('vinyl');
      return true;
    }
    if (c.kind === 'laptop') {
      this.runActivity('laptop');
      return true;
    }
    if (c.kind === 'bean_there' || c.kind === 'coffee') {
      this.runActivity('coffee');
      return true;
    }
    if (c.kind === 'bookshelf') {
      const entry = LORE_ENTRIES[this.bookshelfIdx % LORE_ENTRIES.length];
      this.bookshelfIdx += 1;
      this.story.addResonance(10);
      this.showReply(`📚 ${entry.title}: ${entry.body}`, 8.5);
      this.showToast(`Read "${entry.title}" · +10 Spirit`, 2.6);
      void this.companion.playSfx('SW_SFX_UiChime.mp3');
      return true;
    }
    if (c.kind === 'plant') {
      const nowMs = performance.now();
      if (nowMs - this.plantWateredAt > 15000) {
        this.plantWateredAt = nowMs;
        this.sparks += 10;
        this.spawnWorldPopup(this.player.pos, '+10✦ Cozy Plant', 'shard', 1.7);
        this.showToast('🪴 Watered the Monstera Plant · +10✦ Fresh Loft Vibe!', 2.5);
      } else {
        this.showToast('🪴 Monstera Plant looks lush and thriving!', 2.0);
      }
      void this.companion.playSfx('SW_SFX_UiChime.mp3');
      return true;
    }
    if (c.kind === 'pet_store') {
      this.story.addResonance(10);
      this.showReply('Harbor Pet Store: Three sleepy tuxedo cats blink at you from the warm display window.', 5.5);
      this.showToast('🐾 Visited Harbor Pet Store · +10 Spirit', 2.2);
      void this.companion.playSfx('SW_SFX_UiChime.mp3');
      return true;
    }
    if (c.kind === 'civilian') {
      const npcName = c.label.split(' ')[0];
      const dlg = this.story.getNpcDialogue(npcName);
      this.showReply(dlg.line, 6.5);
      if (dlg.healAmount > 0) {
        const gained = this.combat.healPlayer(dlg.healAmount);
        if (gained > 0) {
          this.spawnWorldPopup(this.player.pos, `+${gained} HP`, 'shard', 1.7);
        }
      }
      return true;
    }
    this.showToast(`Interacted with ${c.label}`, 1.8);
    return true;
  }

  private triggerWorldClickable(obj: THREE.Object3D): boolean {
    for (const c of this.world.clickables) {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur === c.mesh) {
          return this.executeClickableInteraction(c);
        }
        cur = cur.parent;
      }
    }
    return false;
  }

  private handleWorldClick(ndcX: number, ndcY: number): void {
    this.companion.ensureAudioUnlocked();

    if (this.sailingBuilder.buildMode) {
      this.sailingBuilder.placeAtGhost();
      return;
    }

    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    // 1. Direct click on a monster / Boss / Kaiju unleashes an aimed Psychic Slash immediately!
    const monsterTargets = this.combat.getMonsterRaycastTargets();
    const kaijuTarget = this.kaiju.getKaijuRaycastTarget();
    if (kaijuTarget) monsterTargets.push(kaijuTarget);
    if (monsterTargets.length > 0 && (this.player.pos.y <= 10.0 || this.player.pos.y >= 17.0)) {
      const mHits = this.raycaster.intersectObjects(monsterTargets, true);
      if (mHits.length > 0 && mHits[0].distance <= 48.0) {
        const targetPos =
          this.combat.findMonsterWorldPosFromHit(mHits[0].object) ??
          this.kaiju.getActivePosition() ??
          mHits[0].point;
        this.player.setWalkTarget(null);
        this.doSwordSlash(targetPos);
        return;
      }
    }

    // 2. Check raycast hits for interactive room & plaza objects
    const hits = this.raycaster.intersectObjects(this.world.group.children, true);
    for (const hit of hits.slice(0, 8)) {
      if (this.triggerWorldClickable(hit.object)) {
        return;
      }
    }

    // 3. Outside battle mode (Loft, Emerald Safe Zone, or Chill Mode with blade sheathed):
    //    never swing a sword at furniture — match nearby clicked prop or show room interact hint!
    if (this.isPeacefulNonBattleMode()) {
      if (hits.length > 0) {
        const nearClick = this.findNearestClickable(hits[0].point, 1.65);
        if (nearClick && this.executeClickableInteraction(nearClick)) {
          return;
        }
      }
      const nearHero = this.findNearestClickable(this.player.pos, 3.2);
      if (nearHero) {
        this.executeClickableInteraction(nearHero);
      } else {
        this.showToast(
          this.player.pos.y > 10.0
            ? 'Room Mode: Click Sofa, Lamp, Coffee Mug, Laptop, Vinyl, Bookshelf, Plant, or Window (or press [E])'
            : 'Peaceful Mode: Click Cafe / NPCs / Props to interact · Press [O] or [J] to draw Blade',
          2.6
        );
      }
      return;
    }

    // 4. Active field combat: Pure Left-Click Attack (no click-walk, no camera turn — kite freely!)
    if (!this.sailingBuilder.isSailing) {
      this.doSwordSlash(hits[0]?.point ?? null);
    }
  }

  private handleRightClick(ndcX: number, ndcY: number): void {
    this.companion.ensureAudioUnlocked();

    if (this.sailingBuilder.buildMode) {
      this.showToast(`Rotated ${this.sailingBuilder.rotatePreview(45)}°`, 1.4);
      return;
    }
    if (this.sailingBuilder.isSailing) return;

    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects(this.world.group.children, true);
    if (hits.length === 0) return;

    const first = hits[0];
    if (this.triggerWorldClickable(first.object)) return;
    if (first.face && first.face.normal.y > 0.45) {
      this.player.setWalkTarget(first.point.clone());
      this.showToast('Moving there (Right-Click)...', 1.1);
    }
  }

  private spawnWorldPopup(
    worldPos: THREE.Vector3,
    text: string,
    kind: FloatingPopupKind,
    yOffset = 1.2
  ): void {
    const p = worldPos.clone();
    p.y += yOffset;
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    if (p.clone().sub(this.camera.position).dot(camFwd) <= 0.1) return;
    p.project(this.camera);
    if (p.z < -1 || p.z > 1) return;

    const screenX = (p.x * 0.5 + 0.5) * window.innerWidth + (Math.random() - 0.5) * 22;
    const screenY = (-p.y * 0.5 + 0.5) * window.innerHeight + (Math.random() - 0.5) * 10;
    if (
      screenX < -40 ||
      screenX > window.innerWidth + 40 ||
      screenY < -40 ||
      screenY > window.innerHeight + 40
    ) {
      return;
    }
    this.hud.spawnFloatingPopup(screenX, screenY, text, kind);
  }

  private checkCollectiblesAndWaystones(): void {
    for (const sh of this.world.shards) {
      if (sh.collected) continue;
      const shardPos = new THREE.Vector3(...sh.position);
      if (this.player.pos.distanceTo(shardPos) < 1.8) {
        sh.collected = true;
        if (sh.mesh) sh.mesh.visible = false;
        this.sparks += 35;
        const collectedCount = this.world.shards.filter((s) => s.collected).length;
        this.story.recordShard(collectedCount);
        this.showToast('Collected Astral Shard! +35✦ · +45 XP', 2.8);
        this.spawnWorldPopup(shardPos, '+35✦ +45 XP', 'shard', 0.9);
        void this.companion.playSfx('SW_SFX_UiChime.mp3');
      }
    }

    for (const ws of this.world.waystones) {
      if (ws.discovered) continue;
      const wsPos = new THREE.Vector3(...ws.position);
      if (this.player.pos.distanceTo(wsPos) < 4.5) {
        ws.discovered = true;
        this.sparks += 100;
        this.story.recordWaystone(ws.id, ws.name);
        this.showToast(`SYNCED ${ws.name.toUpperCase()}! +100✦ · +80 XP`, 3.2);
        this.spawnWorldPopup(wsPos, `+100✦ ${ws.name}`, 'waystone', 2.0);
        void this.companion.playSfx('SW_SFX_WindowChime.mp3');
      }
    }
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.lighting.resize(w, h);
  }

  private syncHudNow(): void {
    const shardsFound = this.world.shards.filter((s) => s.collected).length;
    const wayDisc = this.world.waystones.filter((w) => w.discovered).length;
    const district = this.sailingBuilder.isSailing
      ? 'Sailing Open Harbor Bay'
      : this.world.getDistrictName(this.player.pos.x, this.player.pos.z, this.player.pos.y);

    this.hud.sync({
      district,
      vibe: this.lighting.currentVibe,
      zone: this.currentZone,
      outfit: this.avatar.currentOutfit,
      walkStyle: this.player.walkStyle,
      aiBadge: this.companion.activeBadge,
      colabUrl: this.companion.colabUrl,
      sparks: this.sparks,
      shardsFound,
      shardsTotal: this.world.shards.length,
      statusLine: this.statusLine,
      story: { ...this.story.getHudSnapshot(this.combat.playerHp), unlockedSwords:this.combat.liveBlades, unlockedOrbs:this.combat.liveOrbs },
      loreEntries: LORE_ENTRIES,
      kaiju: this.kaiju.getHudState(),
      musicOn: this.companion.musicOn,
      audioRunning: this.companion.isAudioRunning(),
      voiceOn: this.companion.voiceOn,
      voiceDuck: this.companion.voiceDuck,
      autoAi: this.companion.autoAi,
      betaHairMode: this.avatar.betaHairMode,
      betaHairLoading: this.avatar.betaHairLoading,
      auraMode: this.avatar.auraMode,
      cameraFlowMode: this.input.cameraFlowMode,
      edgePanDir: this.input.isEdgePanning,
      isSailing: this.sailingBuilder.isSailing,
      buildMode: this.sailingBuilder.buildMode,
      selectedBuildId: this.sailingBuilder.selectedItemId,
      gridSnap: this.sailingBuilder.gridSnap,
      spiderMode: this.player.spiderMode,
      swordEquipped: this.combat.swordEquipped,
      hoverboardActive: this.player.hoverboardActive,
      railGrinding: this.combat.railGrinding,
      inputMode: this.input.getEffectiveInputMode(),
      promptOverride: this.input.inputPromptOverride,
      gamepadName: this.input.gamepadName,
      lbShiftHeld: this.input.lbShiftHeld,
      animeStyle: this.lighting.animeStyle,
      slashKeyLabel: formatKeyCodeLabel(this.input.slashKeyCode),
      awaitingSlashRebind: this.input.awaitingSlashRebind,
      styleRank: this.combat.getStyleRank(),
      styleLabel: this.combat.styleLabel,
      target: this.combat.getHudTarget(this.player.pos),
      toastText:
        this.toastTtl > 0
          ? this.toastText
          : this.input.getEffectiveInputMode() === 'gamepad'
            ? '(L-Stick) Move · (A) Jump · (RB) Spider · (X) Slash · (Y) Blade · (LB) +Powers'
            : `WASD Move · L-Click / [${formatKeyCodeLabel(this.input.slashKeyCode)}] Slash · R-Click Move · Space Jump · K Spider · L Cel`,
      replyText: this.replyTtl > 0 ? this.replyText : '',
      waystonesDiscovered: wayDisc,
      waystonesTotal: this.world.waystones.length,
      chillMode: this.chillMode,
      inSafeZone: this.combat.isInsideSafeRing(this.player.pos),
      slashArtLabel: this.combat.getSlashArtName(),
      nearbyInteractLabel:
        !this.sailingBuilder.buildMode && !this.sailingBuilder.isSailing && this.isPeacefulNonBattleMode()
          ? (this.findNearestClickable(this.player.pos, 3.4)?.label ?? '')
          : '',
      slainCount: this.combat.slainCount,
      weatherMode: this.weather.mode,
      weatherLabel: this.lastWeatherState?.label ?? 'Clear',
      weatherIcon: this.lastWeatherState?.icon ?? '☀',
    });
  }

  private loop(now: number): void {
    if (this.qaFreezePose) {
      this.lastTime = now;
      this.lighting.render();
      requestAnimationFrame((t) => this.loop(t));
      return;
    }
    const dt = Math.max(0.001, Math.min(0.05, (now - this.lastTime) / 1000));
    const cutscenePlaying =
      this.opening.tick(this, dt) || this.cutscenes.tick(this.getCutsceneContext(), dt);
    this.hud.setCutsceneActive(cutscenePlaying);
    if (cutscenePlaying) {
      this.lastTime = now;
      this.lighting.render();
      requestAnimationFrame((t) => this.loop(t));
      return;
    }
    const timeScale = this.combat.consumeTimeScale(dt);
    const simDt = dt * timeScale;
    this.lastTime = now;
    this.elapsed += simDt;

    if (this.toastTtl > 0) this.toastTtl -= dt;
    if (this.replyTtl > 0) this.replyTtl -= dt;

    // Gentle sky-rail orbit kinematics when grinding
    if (this.combat.railGrinding) {
      this.combat.railAngle += simDt * 1.45;
      const c = this.world.skyRailCenter;
      const r = this.world.skyRailRadius;
      this.player.pos.set(
        c.x + Math.cos(this.combat.railAngle) * r,
        c.y + 0.15,
        c.z + Math.sin(this.combat.railAngle) * r
      );
      this.player.yawDeg = (THREE.MathUtils.radToDeg(-this.combat.railAngle) + 360) % 360;
    }

    const animState = this.player.update(
      simDt,
      this.input.moveInput,
      this.input.sprintHeld,
      this.world,
      this.sailingBuilder.isSailing,
      this.combat.railGrinding,
      (lbl) => this.showToast(`Arrived at ${lbl}`, 2.0)
    );

    this.sailingBuilder.update(
      simDt,
      this.elapsed,
      this.input.sailThrottle,
      this.input.sailSteer,
      this.input.sprintHeld,
      this.player.pos,
      this.world,
      (deg) => {
        this.player.yawDeg = deg;
      }
    );
    this.sailingBuilder.updateGhostAim(this.player.pos, this.input.yaw, this.world);

    this.combat.auraEmpower = this.avatar.auraMode !== 'off';
    this.combat.auraColorHex = this.avatar.getAuraAccentHex();
    this.combat.update(simDt, this.elapsed, this.player.pos, this.player.yawDeg, this.input.yaw);
    if (this.combat.isInsideSafeRing(this.player.pos)) {
      this.story.addResonance(12.0 * simDt);
    }
    this.kaiju.update(simDt, this.elapsed, this.player.pos, this.combat.windWallsActive);
    this.chillMode = this.kaiju.chillMode;
    this.lighting.redAlertAmount = this.kaiju.alertIntensity;
    if ((this.kaiju.phase === 'warning' || this.kaiju.phase === 'active') && !this.opening.isPlaying && !this.chillMode) {
      this.kaijuSirenTimer -= dt;
      if (this.kaijuSirenTimer <= 0) {
        this.kaijuSirenTimer = this.kaiju.phase === 'warning' ? 1.9 : 7.5;
        this.companion.playKaijuSirenSfx();
      }
    } else {
      this.kaijuSirenTimer = 0;
    }
    this.story.update(simDt, this.elapsed, this.player.pos);
    this.checkCollectiblesAndWaystones();

    this.avatar.root.position.copy(this.player.pos);
    this.avatar.root.rotation.y = THREE.MathUtils.degToRad(this.player.yawDeg);
    const spdRatio = Math.min(1, Math.hypot(this.player.vel.x, this.player.vel.z) / 8.8);
    this.avatar.setSpeakingLevel(this.companion.speakingLevel);
    this.avatar.update(
      simDt,
      this.elapsed,
      animState,
      this.player.walkStyle,
      spdRatio,
      this.combat.swordEquipped,
      0,
      {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        velocityX: this.player.vel.x,
        velocityY: this.player.vel.y,
        velocityZ: this.player.vel.z,
        isSwimming: animState === 'swim',
        isSailing: this.sailingBuilder.isSailing,
        windWallsActive: this.combat.windWallsActive,
        auraActive: this.avatar.auraMode !== 'off',
        animeStyle: this.lighting.animeStyle,
        sunDir: this.lighting.skyMat.uniforms.uSunDir.value as THREE.Vector3,
        sunColor: this.lighting.sunLight.color,
        hemiSkyColor: this.lighting.hemiLight.color,
      }
    );

    this.input.update(
      dt,
      this.player.pos,
      this.player.yawDeg,
      new THREE.Vector2(this.player.vel.x, this.player.vel.z),
      this.player.isWallCrawling,
      this.player.wallNormal,
      (o, d, m) => this.world.raycastWall(o, d, m)
    );

    const camDistLoft = this.camera.position.distanceTo(new THREE.Vector3(0, 14.0, 0));
    this.world.update(this.elapsed, camDistLoft);

    const groundY = this.world.getGroundHeight(this.player.pos.x, this.player.pos.z, this.player.pos.y);
    const wState = this.weather.update(
      simDt,
      this.elapsed,
      this.player.pos,
      groundY,
      this.kaiju.phase === 'warning' || this.kaiju.phase === 'active'
    );
    this.lastWeatherState = wState;
    this.lighting.setWeatherTint(
      wState.rainIntensity,
      wState.snowIntensity,
      wState.stormIntensity,
      wState.lightningFlash
    );
    this.companion.updateWeatherAudio(wState.rainIntensity, wState.stormIntensity, wState.isIndoors);
    if (wState.thunderTriggered) this.companion.playThunderRumbleSfx();
    if (
      wState.mountainSnowFactor > 0.5 &&
      !this.cutscenes.isPlaying &&
      !this.opening.isPlaying &&
      !this.sailingBuilder.isSailing
    ) {
      if (this.cutscenes.play('mountain_snow', this.getCutsceneContext(), false)) {
        this.hud.setCutsceneActive(true);
      }
    }

    this.lighting.update(
      dt,
      this.elapsed,
      this.player.pos.x,
      this.player.pos.y,
      this.player.pos.z
    );

    this.syncHudNow();
    this.lighting.render();
    requestAnimationFrame((t) => this.loop(t));
  }
}

const qaDirect = typeof location !== 'undefined' && new URLSearchParams(location.search).get('qa') === 'anatomical';
if (qaDirect) {
  const app = new KimukiThreeApp();
  app.companion.unlockOnFirstGesture();
} else {
  titleMenu(()=>{
    const app=new KimukiThreeApp();
    app.companion.unlockOnFirstGesture();
  });
}

