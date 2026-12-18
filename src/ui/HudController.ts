import {
  FramingId,
  InputMode,
  InputPromptOverride,
  KaijuHudState,
  MonsterHUDTarget,
  OutfitId,
  StoryCutsceneId,
  StoryHudSnapshot,
  StoryLoreEntry,
  TextScaleMode,
  VIBE_PRESETS,
  VibeId,
  WORLD_LOCATIONS,
  WalkStyleId,
  WeatherMode,
  ZoneId,
} from '../types.ts';
import { BUILD_CATALOG } from '../game/SailingAndBuilder.ts';
import { BETA_HAIR_MODE_META, type BetaHairMode } from '../game/KimukiAvatar.ts';

export interface HudCallbacks {
  gotoZone: (z: ZoneId) => void;
  travelToLocation: (id: string) => void;
  sailToIsland: (id: string) => void;
  setVibe: (v: VibeId) => void;
  cycleVibe: () => void;
  cycleWeather: () => void;
  setOutfit: (o: OutfitId) => void;
  setFraming: (f: FramingId) => void;
  cycleWalkStyle: () => void;
  cycleCameraFlow: () => void;
  toggleMusic: () => void;
  toggleSound: () => void;
  toggleVoice: () => void;
  toggleVoiceDuck: () => void;
  toggleAutoAi: () => void;
  cycleBetaHair: () => void;
  toggleSailing: () => void;
  toggleBuildMode: () => void;
  selectBuildItem: (id: string) => void;
  rotateBuild: () => void;
  toggleGridSnap: () => void;
  undoBuild: () => void;
  placeBuild: () => void;
  jump: () => void;
  slash: () => void;
  martial: () => void;
  toggleSword: () => void;
  toggleSpider: () => void;
  blast: () => void;
  webZip: () => void;
  starfall: () => void;
  vortex: () => void;
  tk: () => void;
  hoverboard: () => void;
  railGrind: () => void;
  sendChat: (text: string) => void;
  useResonanceHeal: () => void;
  huntNearest: () => void;
  trackStoryObjective: () => void;
  dismissStoryBanner: () => void;
  replayIntro: () => void;
  playCutscene: (id: StoryCutsceneId) => void;
  toggleChillMode: () => void;
  sipCoffee: () => void;
  interactNearest: () => void;
  resetStory: () => void;
  triggerOrInterceptKaiju: () => void;
  setColabUrl: (url: string) => void;
  setPromptOverride: (mode: InputPromptOverride) => void;
  toggleAnimeStyle: () => void;
  cycleAuraMode: () => void;
  startSlashRebind: () => void;
  setSlashPreset: (code: string) => void;
  setTouchMove: (nx: number, ny: number, sprint: boolean) => void;
  rematchBoss: () => void;
}

export type TouchModeSetting = 'auto' | 'on' | 'off';

export type FloatingPopupKind = 'damage' | 'deflect' | 'shard' | 'waystone' | 'crit';

export interface HudRenderState {
  district: string;
  vibe: VibeId;
  zone: ZoneId;
  outfit: OutfitId;
  walkStyle: WalkStyleId;
  aiBadge: string;
  colabUrl: string;
  sparks: number;
  shardsFound: number;
  shardsTotal: number;
  statusLine: string;
  story: StoryHudSnapshot;
  loreEntries: StoryLoreEntry[];
  kaiju: KaijuHudState;
  musicOn: boolean;
  audioRunning: boolean;
  voiceOn: boolean;
  voiceDuck: boolean;
  autoAi: boolean;
  betaHairMode: BetaHairMode;
  betaHairLoading: boolean;
  auraMode: 'off' | 'astral' | 'solar' | 'crimson';
  cameraFlowMode: 'walk_edge' | 'walk_only' | 'manual';
  edgePanDir: -1 | 0 | 1;
  isSailing: boolean;
  buildMode: boolean;
  selectedBuildId: string;
  gridSnap: boolean;
  spiderMode: boolean;
  swordEquipped: boolean;
  hoverboardActive: boolean;
  railGrinding: boolean;
  inputMode: InputMode;
  promptOverride: InputPromptOverride;
  gamepadName?: string;
  lbShiftHeld: boolean;
  animeStyle: boolean;
  slashKeyLabel: string;
  awaitingSlashRebind: boolean;
  styleRank: { rank: string; mult: number; score: number };
  styleLabel: string;
  target: MonsterHUDTarget | null;
  toastText: string;
  replyText: string;
  waystonesDiscovered: number;
  waystonesTotal: number;
  targetWaystones?: number;
  chillMode: boolean;
  inSafeZone: boolean;
  slashArtLabel: string;
  nearbyInteractLabel: string;
  slainCount: number;
  weatherMode: WeatherMode;
  weatherLabel: string;
  weatherIcon: string;
}

type DrawerKind = 'none' | 'settings' | 'controls' | 'atlas' | 'ai' | 'quests' | 'builder';

export class HudController {
  public activeDrawer: DrawerKind = 'none';
  public minimalHud = false;
  public textScale: TextScaleMode = 'normal';
  public touchMode: TouchModeSetting = 'auto';
  public reticleEnabled = true;
  public cutsceneActive = false;
  public powersExpanded = false;

  private readonly root: HTMLElement;
  private readonly appRoot: HTMLElement;
  private chatInput!: HTMLInputElement;
  private colabInput!: HTMLInputElement;

  // Dynamic elements updated on state diff
  private heroCrest!: HTMLElement;
  private lblHeroLevel!: HTMLElement;
  private lblDistrict!: HTMLElement;
  private lblSparks!: HTMLElement;
  private lblSub!: HTMLElement;
  private hpRegenBadge!: HTMLElement;
  private lblMissionHdr!: HTMLElement;
  private lblMissionObj!: HTMLElement;
  private statFills: Record<'hp' | 'resonance' | 'xp', { bar: HTMLElement; val: HTMLElement }> = {} as Record<
    'hp' | 'resonance' | 'xp',
    { bar: HTMLElement; val: HTMLElement }
  >;

  private storyBanner!: HTMLElement;
  private storyBannerBadge!: HTMLElement;
  private storyBannerTitle!: HTMLElement;
  private storyBannerBody!: HTMLElement;
  private storyLoreList!: HTMLElement;
  private storyLoreBuilt = false;
  private storyCodexSummary!: HTMLElement;

  private zoneBtns = new Map<string, HTMLButtonElement>();
  private btnSail!: HTMLButtonElement;
  private btnBuild!: HTMLButtonElement;
  private btnChillQuick!: HTMLButtonElement;
  private btnKaijuQuick!: HTMLButtonElement;
  private btnVibeQuick!: HTMLButtonElement;
  private btnSoundQuick!: HTMLButtonElement;
  private btnControlsQuick!: HTMLButtonElement;
  private btnSettingsQuick!: HTMLButtonElement;
  private btnBetaHairQuick!: HTMLButtonElement;

  private kaijuRedScreen!: HTMLElement;
  private kaijuAlertCard!: HTMLElement;
  private kaijuAlertBadge!: HTMLElement;
  private kaijuTitleEl!: HTMLElement;
  private kaijuHpFill!: HTMLElement;
  private kaijuEvacEl!: HTMLElement;
  private kaijuAllyEl!: HTMLElement;

  private targetCard!: HTMLElement;
  private targetTitle!: HTMLElement;
  private targetHpFill!: HTMLElement;
  private targetState!: HTMLElement;
  private targetSub!: HTMLElement;

  private styleCard!: HTMLElement;
  private styleRankEl!: HTMLElement;
  private styleScoreEl!: HTMLElement;
  private styleLblEl!: HTMLElement;

  private dockPrimaryRow!: HTMLElement;
  private dockShiftRow!: HTMLElement;
  private interactPill!: HTMLButtonElement;
  private dockCacheKey = '';

  private replyBubble!: HTMLElement;
  private replyTextEl!: HTMLElement;
  private toastCard!: HTMLElement;
  private controllerBadge!: HTMLButtonElement;
  private safeZoneBadge!: HTMLButtonElement;
  private popupLayer!: HTMLElement;
  private touchLayer!: HTMLElement;
  private touchSpiderBtn!: HTMLButtonElement;
  private touchBoardBtn!: HTMLButtonElement;
  private touchSwordBtn!: HTMLButtonElement;
  private touchHairBtn!: HTMLButtonElement;
  private touchAuraBtn!: HTMLButtonElement;
  private touchExtraRow!: HTMLElement;
  private touchPowersExpanded = false;
  private readonly touchResetters: Array<() => void> = [];
  private btnMobileSound!: HTMLButtonElement;
  private btnMobileQuest!: HTMLButtonElement;
  private btnMobileMenu!: HTMLButtonElement;
  private mobileMenuOpen = false;
  private mobileQuestOpen = false;
  private reticleEl!: HTMLElement;
  private reticleX = typeof window !== 'undefined' ? Math.round(window.innerWidth * 0.5) : 640;
  private reticleY = typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.5) : 400;
  private reticlePointerInWindow = true;
  private reticleTouchSuppressed = false;
  private reticleUiHover = false;
  private lastMouseMoveMs = typeof performance !== 'undefined' ? performance.now() : 0;
  private lastGamepadInputMs = -1;
  private reticlePulseTimer: number | null = null;
  private isCoarseTouchDevice =
    typeof window !== 'undefined' &&
    (window.matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));

  private drawers = new Map<DrawerKind, HTMLElement>();
  private settingsBtns = new Map<string, HTMLButtonElement>();
  private lastStateSnapshot: HudRenderState | null = null;

  constructor(private readonly cb: HudCallbacks) {
    this.root = document.getElementById('hud-root')!;
    this.appRoot = document.getElementById('app')!;
    this.reticlePointerInWindow = !this.isCoarseTouchDevice;
    this.reticleTouchSuppressed = this.isCoarseTouchDevice;
    window.addEventListener('resize', () => {
      this.isCoarseTouchDevice =
        window.matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
      if (this.isCoarseTouchDevice) {
        this.reticleTouchSuppressed = true;
      }
      this.refreshTouchLayerVisibility();
      this.refreshReticleVisibility();
    });
    this.buildDom();
    this.bindReticleEvents();
  }

  private el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = '',
    text?: string
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  private btn(label: string, onClick: () => void, cls = 'hud-btn'): HTMLButtonElement {
    const b = this.el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  private skillBtn(label: string, onClick: () => void, cls = 'hud-btn badge-pill'): HTMLButtonElement {
    const m = label.match(/^(\[([^\]]+)\]|\(([^)]+)\)|(LB\+\S+))\s+(.+)$/);
    if (!m) return this.btn(label, onClick, cls);
    const b = this.btn('', onClick, cls);
    b.title = label;
    const key = this.el('kbd', 'keycap', m[2] ?? m[3] ?? m[4]);
    const txt = this.el('span', 'skill-lbl', m[5]);
    b.append(key, txt);
    return b;
  }

  private buildDom(): void {
    this.root.textContent = '';

    // Restore Minimal HUD Pill, Red Alert Screen Overlay & Floating 3D Popup Layer
    const showPill = this.btn('Show HUD (H)', () => this.toggleMinimalHud(false), 'hud-btn show-hud-pill');
    this.kaijuRedScreen = this.el('div', 'kaiju-red-screen');
    this.popupLayer = this.el('div', 'floating-popup-layer');
    this.touchLayer = this.buildTouchControls();
    this.reticleEl = this.buildReticleElement();
    this.root.append(showPill, this.kaijuRedScreen, this.popupLayer, this.touchLayer, this.reticleEl);
    this.refreshTouchLayerVisibility();
    this.refreshReticleVisibility();

    // ---- Top Band (Collision-free 3-column Grid: Left · Target Center · Right) ----
    const topBand = this.el('div', 'hud-top-band hud-main-only');
    const centerSlot = this.el('div', 'hud-center-slot');

    // ---- 1. Top-Left Action-RPG Hero Unit Frame ----
    const cardTl = this.el('div', 'hud-card card-tl rpg-frame');
    const heroRow = this.el('div', 'tl-hero-row');

    this.heroCrest = this.el('div', 'hero-crest');
    const crestIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    crestIcon.setAttribute('viewBox', '0 0 36 36');
    crestIcon.setAttribute('class', 'hero-crest-svg');
    crestIcon.setAttribute('aria-hidden', 'true');
    const earsPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    earsPath.setAttribute(
      'd',
      'M8 15 L10 5 L16 11 L20 11 L26 5 L28 15 L31 20 L18 30 L5 20 Z'
    );
    earsPath.setAttribute('fill', 'currentColor');
    earsPath.setAttribute('fill-opacity', '0.24');
    earsPath.setAttribute('stroke', 'currentColor');
    earsPath.setAttribute('stroke-width', '1.8');
    earsPath.setAttribute('stroke-linejoin', 'round');
    const starPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    starPath.setAttribute(
      'd',
      'M18 11.5 L20.1 17.4 L26 19.5 L20.1 21.6 L18 27.5 L15.9 21.6 L10 19.5 L15.9 17.4 Z'
    );
    starPath.setAttribute('fill', '#ffffff');
    crestIcon.append(earsPath, starPath);
    this.lblHeroLevel = this.el('span', 'hero-lvl-badge', 'LV 1');
    this.heroCrest.append(crestIcon, this.lblHeroLevel);

    const heroMeta = this.el('div', 'tl-hero-meta');
    const nameRow = this.el('div', 'tl-name-row');
    nameRow.appendChild(this.el('span', 'tl-title', 'KIMUKI'));
    this.lblDistrict = this.el('span', 'tl-district-pill', 'Harbor Plaza');
    this.lblSparks = this.el('span', 'tl-sparks-pill', '✦ 140');
    const mobileBtns = this.el('div', 'mobile-only-btns');
    this.btnMobileSound = this.btn('🔊', () => this.cb.toggleSound(), 'hud-btn hud-btn-mini mobile-hdr-btn');
    this.btnMobileSound.title = 'Toggle Sound';
    this.btnMobileQuest = this.btn('🎯', () => this.toggleMobileQuest(), 'hud-btn hud-btn-mini mobile-hdr-btn');
    this.btnMobileQuest.title = 'Show/Hide Mission Objective';
    this.btnMobileMenu = this.btn('☰', () => this.toggleMobileMenu(), 'hud-btn hud-btn-mini mobile-hdr-btn');
    this.btnMobileMenu.title = 'Zones, Story & Settings Menu';
    mobileBtns.append(this.btnMobileSound, this.btnMobileQuest, this.btnMobileMenu);
    nameRow.append(this.lblDistrict, this.lblSparks, mobileBtns);
    this.lblSub = this.el('div', 'tl-sub', 'Psychic Signal · 1📱 · Golden');
    heroMeta.append(nameRow, this.lblSub);
    heroRow.append(this.heroCrest, heroMeta);
    cardTl.appendChild(heroRow);

    const statsMeta: Array<['hp' | 'resonance' | 'xp', string, string]> = [
      ['hp', 'HP', '#4be594'],
      ['resonance', 'SP', '#4ee8ff'],
      ['xp', 'XP', '#f7b844'],
    ];
    for (const [k, label, col] of statsMeta) {
      const row = this.el('div', 'need-row rpg-gauge');
      row.appendChild(this.el('div', `need-label tag-${k}`, label));
      const track = this.el('div', 'need-track rpg-track');
      const fill = this.el('div', 'need-fill rpg-fill');
      fill.style.background = col;
      fill.style.width = k === 'xp' ? '8%' : '100%';
      track.appendChild(fill);
      const valWrap = this.el('div', 'need-val');
      const valText = this.el(
        'span',
        'need-val-num',
        k === 'hp' ? '100/100' : k === 'resonance' ? '40/100' : '8%'
      );
      valWrap.appendChild(valText);
      if (k === 'hp') {
        this.hpRegenBadge = this.el('span', 'hp-regen-plus', '+');
        this.hpRegenBadge.style.display = 'none';
        valWrap.appendChild(this.hpRegenBadge);
      }
      row.append(track, valWrap);
      cardTl.appendChild(row);
      this.statFills[k] = { bar: fill, val: valText };
    }

    const missionBox = this.el('div', 'mission-box rpg-quest');
    const missionTop = this.el('div', 'mission-hdr');
    const missionTitleGroup = this.el('span', 'mission-title-wrap');
    missionTitleGroup.appendChild(this.el('span', 'quest-diamond', '◆'));
    this.lblMissionHdr = this.el('span', '', 'CH.1: Breach in Midtown Alley');
    missionTitleGroup.appendChild(this.lblMissionHdr);
    const goBtn = this.btn('GO ▶', () => this.cb.trackStoryObjective(), 'hud-btn hud-btn-mini rpg-go-btn teal-active');
    missionTop.append(missionTitleGroup, goBtn);
    this.lblMissionObj = this.el('div', 'mission-obj', 'Defeat Shadow Stalkers (0/2)');
    missionBox.append(missionTop, this.lblMissionObj);
    cardTl.appendChild(missionBox);

    const tlBtns = this.el('div', 'btn-strip tl-btn-row');
    tlBtns.append(
      this.btn('Story', () => this.toggleDrawer('quests')),
      this.btn('Atlas', () => this.toggleDrawer('atlas')),
      this.btn('AI', () => this.toggleDrawer('ai')),
      this.btn('Controls', () => this.toggleControlsDrawer()),
      this.btn('Hide', () => this.toggleMinimalHud(true))
    );
    this.controllerBadge = this.btn(
      '🎮 Gamepad Active',
      () => this.toggleControlsDrawer(),
      'controller-pill'
    );
    this.controllerBadge.style.display = 'none';
    this.controllerBadge.title = 'Controller active · Click or press F1 for Controls Guide';
    this.safeZoneBadge = this.btn(
      '🛡 Safe Zone · +HP/Spirit',
      () => this.cb.sipCoffee(),
      'controller-pill safezone-pill'
    );
    this.safeZoneBadge.style.display = 'none';
    cardTl.append(tlBtns, this.controllerBadge, this.safeZoneBadge);

    // ---- 2. Top-Right 2-Row Quick Bar ----
    const cardTr = this.el('div', 'hud-card card-tr');
    const row1 = this.el('div', 'tr-row');
    for (const [zid, zlbl] of [
      ['loft', 'Base'],
      ['rooftop', 'Roof'],
      ['street', 'Plaza'],
      ['boulevard', 'Sakura'],
      ['island', 'Island'],
      ['dungeon', 'Cave'],
    ] as Array<[ZoneId, string]>) {
      const b = this.btn(zlbl, () => this.cb.gotoZone(zid));
      this.zoneBtns.set(zid, b);
      row1.appendChild(b);
    }
    row1.appendChild(this.el('div', 'divider-v'));
    this.btnSail = this.btn('[M] Sail', () => this.cb.toggleSailing());
    this.btnBuild = this.btn('[N] Build', () => this.cb.toggleBuildMode());
    this.btnChillQuick = this.btn('☕ Chill', () => this.cb.toggleChillMode());
    row1.append(this.btnSail, this.btnBuild, this.btnChillQuick);

    const row2 = this.el('div', 'tr-row');
    this.btnSoundQuick = this.btn('🔇 Sound Off', () => this.cb.toggleSound());
    this.btnKaijuQuick = this.btn('⚠ Kaiju [T]', () => this.cb.triggerOrInterceptKaiju());
    this.btnVibeQuick = this.btn('Vibe: Golden', () => this.cb.cycleVibe());
    this.btnControlsQuick = this.btn('Controls (?)', () => this.toggleControlsDrawer());
    this.btnSettingsQuick = this.btn('Settings ⚙', () => this.toggleSettingsDrawer());
    row2.append(
      this.btnSoundQuick,
      this.btnKaijuQuick,
      this.btnVibeQuick,
      this.btnControlsQuick,
      this.btnSettingsQuick
    );
    cardTr.append(row1, row2);

    // ---- 3. Top-Center Kaiju Emergency Card, Monster Target Card & Non-Blocking Chapter Banner ----
    this.kaijuAlertCard = this.el('div', 'hud-card kaiju-alert-card');
    this.kaijuAlertCard.style.display = 'none';
    const kaTop = this.el('div', 'story-banner-hdr');
    this.kaijuAlertBadge = this.el('div', 'kaiju-alert-badge', '⚠ KAIJU ALERT · EVACUATE TO SHELTER');
    kaTop.append(
      this.kaijuAlertBadge,
      this.btn('Intercept [T]', () => this.cb.triggerOrInterceptKaiju(), 'hud-btn hud-btn-mini danger-active')
    );
    this.kaijuTitleEl = this.el('div', 'target-title', 'CRIMSON BEHEMOTH · 650/650 HP');
    const kaTrack = this.el('div', 'hp-track');
    this.kaijuHpFill = this.el('div', 'hp-fill');
    kaTrack.appendChild(this.kaijuHpFill);
    const kaSub = this.el('div', 'kaiju-evac-row');
    this.kaijuEvacEl = this.el('span', 'kaiju-evac-pill', 'Shelter: 0/5 Safe');
    this.kaijuAllyEl = this.el('span', '', 'Ally Defender: June');
    kaSub.append(this.kaijuEvacEl, this.kaijuAllyEl);
    this.kaijuAlertCard.append(kaTop, this.kaijuTitleEl, kaTrack, kaSub);

    this.targetCard = this.el('div', 'hud-card card-tc-target');
    this.targetCard.style.display = 'none';
    this.targetTitle = this.el('div', 'target-title');
    const hpTrack = this.el('div', 'hp-track');
    this.targetHpFill = this.el('div', 'hp-fill');
    hpTrack.appendChild(this.targetHpFill);
    const subRow = this.el('div', 'target-subrow');
    this.targetState = this.el('div', 'target-state');
    this.targetSub = this.el('div');
    subRow.append(this.targetState, this.targetSub);
    this.targetCard.append(this.targetTitle, hpTrack, subRow);

    this.storyBanner = this.el('div', 'hud-card story-banner');
    this.storyBanner.style.display = 'none';
    const sbHdr = this.el('div', 'story-banner-hdr');
    this.storyBannerBadge = this.el('div', 'story-banner-badge', 'CHAPTER 1 / 5');
    sbHdr.append(
      this.storyBannerBadge,
      this.btn('Got it', () => this.cb.dismissStoryBanner(), 'hud-btn hud-btn-mini')
    );
    this.storyBannerTitle = this.el('div', 'story-banner-title', 'Breach in Midtown Alley');
    this.storyBannerBody = this.el('div', 'story-banner-body', '');
    this.storyBanner.append(sbHdr, this.storyBannerTitle, this.storyBannerBody);

    centerSlot.append(this.kaijuAlertCard, this.targetCard, this.storyBanner);

    topBand.append(cardTl, centerSlot, cardTr);
    this.root.appendChild(topBand);

    // ---- 4. Mid-Right Style Rank Card ----
    this.styleCard = this.el('div', 'hud-card card-style hud-main-only');
    this.styleCard.style.display = 'none';
    const shdr = this.el('div', 'style-hdr');
    this.styleRankEl = this.el('span', '', 'RANK A · 2.0x');
    this.styleScoreEl = this.el('span', '', '1400 PTS');
    shdr.append(this.styleRankEl, this.styleScoreEl);
    this.styleLblEl = this.el('div', 'style-sub', 'Psychic Wind Wave');
    this.styleCard.append(shdr, this.styleLblEl);
    this.root.appendChild(this.styleCard);

    // ---- Bottom Band (Collision-free 3-column Grid: Chat/Reply · Action Dock · Toast) ----
    const bottomBand = this.el('div', 'hud-bottom-band hud-main-only');
    const blCol = this.el('div', 'hud-bl-col');

    this.replyBubble = this.el('div', 'hud-card reply-bubble');
    this.replyBubble.style.display = 'none';
    this.replyBubble.appendChild(this.el('div', 'reply-name', '◆ KIMUKI · VANGUARD COMMS'));
    this.replyTextEl = this.el('div', 'reply-text');
    this.replyBubble.appendChild(this.replyTextEl);

    // ---- 6. Bottom-Left Vanguard Comms & Field Actions ----
    const cardBl = this.el('div', 'hud-card card-bl');
    const chatRow = this.el('div', 'chat-row');
    this.chatInput = this.el('input', 'chat-input');
    this.chatInput.type = 'text';
    this.chatInput.placeholder = 'Vanguard Comms ("hunt", "mission", "heal", "sail")...';
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && this.chatInput.value.trim()) {
        const msg = this.chatInput.value;
        this.chatInput.value = '';
        this.cb.sendChat(msg);
      }
    });
    const sendBtn = this.btn(
      'SEND ▶',
      () => {
        if (this.chatInput.value.trim()) {
          const msg = this.chatInput.value;
          this.chatInput.value = '';
          this.cb.sendChat(msg);
        }
      },
      'hud-btn active'
    );
    chatRow.append(this.chatInput, sendBtn);

    const actRow = this.el('div', 'tr-row bl-act-row');
    this.btnBetaHairQuick = this.btn('Hair β', () => this.cb.cycleBetaHair());
    this.btnBetaHairQuick.title = 'Toggle Beta Fluid Hair Simulator (Opt-In)';
    actRow.append(
      this.btn('Story', () => this.toggleDrawer('quests')),
      this.btn('Hunt', () => this.cb.huntNearest()),
      this.btn('Heal', () => this.cb.useResonanceHeal()),
      this.btn('Coffee', () => this.cb.sipCoffee()),
      this.btn('Base', () => this.cb.gotoZone('loft')),
      this.btn('Cel', () => this.cb.toggleAnimeStyle()),
      this.btnBetaHairQuick
    );
    cardBl.append(chatRow, actRow);
    blCol.append(this.replyBubble, cardBl);

    // ---- 5. Bottom-Center Context Action Dock ----
    const dockSlot = this.el('div', 'hud-dock-slot');
    this.interactPill = this.btn('[E / Click] Interact', () => this.cb.interactNearest(), 'interact-pill');
    this.interactPill.style.display = 'none';
    const cardDock = this.el('div', 'hud-card card-dock');
    this.dockPrimaryRow = this.el('div', 'dock-row');
    this.dockShiftRow = this.el('div', 'dock-row');
    this.dockShiftRow.style.display = 'none';
    cardDock.append(this.dockPrimaryRow, this.dockShiftRow);
    dockSlot.append(this.interactPill, cardDock);

    // ---- 7. Bottom-Right Hint / Toast Card ----
    this.toastCard = this.el('div', 'hud-card card-br', 'WASD Move · L-Click Attack · R-Drag Orbit · R-Click Move · O Blade · N Build');

    bottomBand.append(blCol, dockSlot, this.toastCard);
    this.root.appendChild(bottomBand);

    // ---- Drawers ----
    this.buildSettingsDrawer();
    this.buildControlsDrawer();
    this.buildAtlasDrawer();
    this.buildAiDrawer();
    this.buildQuestsDrawer();
    this.buildBuilderDrawer();
  }

  private makeDrawerShell(kind: DrawerKind, title: string, extraCls: string): HTMLElement {
    const d = this.el('div', `hud-card drawer-panel hud-main-only ${extraCls}`);
    d.style.display = 'none';
    const hdr = this.el('div', 'drawer-hdr');
    hdr.appendChild(this.el('div', 'drawer-title', title));
    hdr.appendChild(this.btn('✕ Close [Esc]', () => this.toggleDrawer(kind, false), 'hud-btn hud-btn-mini'));
    d.appendChild(hdr);
    this.root.appendChild(d);
    this.drawers.set(kind, d);
    return d;
  }

  private buildSettingsDrawer(): void {
    const d = this.makeDrawerShell('settings', 'SETTINGS & STYLE', 'drawer-settings');

    d.appendChild(this.el('div', 'sec-label', 'Lighting Vibe'));
    const rVibe = this.el('div', 'btn-strip');
    for (const v of Object.values(VIBE_PRESETS)) {
      const b = this.btn(v.label, () => this.cb.setVibe(v.id));
      this.settingsBtns.set(`vibe_${v.id}`, b);
      rVibe.appendChild(b);
    }
    d.appendChild(rVibe);

    d.appendChild(this.el('div', 'sec-label', 'Wardrobe Outfit'));
    const rOut = this.el('div', 'btn-strip');
    for (const [oid, olbl] of [
      ['default', 'Default'],
      ['knit', 'Knit'],
      ['studio', 'Studio'],
    ] as Array<[OutfitId, string]>) {
      const b = this.btn(olbl, () => this.cb.setOutfit(oid));
      this.settingsBtns.set(`outfit_${oid}`, b);
      rOut.appendChild(b);
    }
    d.appendChild(rOut);

    d.appendChild(this.el('div', 'sec-label', 'Camera Framing & Walk'));
    const rCam = this.el('div', 'btn-strip');
    for (const [fid, flbl] of [
      ['wide', '1 Wide'],
      ['full_body', '2 Full'],
      ['portrait', '3 Port'],
      ['closeup', '4 Close'],
    ] as Array<[FramingId, string]>) {
      rCam.appendChild(this.btn(flbl, () => this.cb.setFraming(fid)));
    }
    const bWalk = this.btn('Walk: Relaxed', () => this.cb.cycleWalkStyle());
    this.settingsBtns.set('walk_style', bWalk);
    const bCamFlow = this.btn('Cam Flow: Walk + Edge', () => this.cb.cycleCameraFlow());
    this.settingsBtns.set('cam_flow', bCamFlow);
    rCam.append(bWalk, bCamFlow);
    d.appendChild(rCam);

    d.appendChild(this.el('div', 'sec-label', 'Visual Render Style & Touch'));
    const rVis = this.el('div', 'btn-strip');
    const bAnime = this.btn('Style: Cinematic (L)', () => this.cb.toggleAnimeStyle());
    this.settingsBtns.set('anime_style', bAnime);
    const bTouch = this.btn('Touch Pad: Auto', () => this.cycleTouchMode());
    this.settingsBtns.set('touch_mode', bTouch);
    const bReticle = this.btn('Reticle: ON', () => this.toggleReticle());
    this.settingsBtns.set('reticle', bReticle);
    const bBetaHair = this.btn('Hair Sim (Beta): Off', () => this.cb.cycleBetaHair());
    this.settingsBtns.set('beta_hair', bBetaHair);
    const bAura = this.btn('Aura (Y): Off', () => this.cb.cycleAuraMode());
    this.settingsBtns.set('aura_mode', bAura);
    const bWeather = this.btn('Weather: Auto', () => this.cb.cycleWeather());
    this.settingsBtns.set('weather_mode', bWeather);
    rVis.append(bAnime, bTouch, bReticle, bBetaHair, bAura, bWeather);
    d.appendChild(rVis);

    d.appendChild(this.el('div', 'sec-label', 'Dedicated Slash Keybinding'));
    const rSlash = this.el('div', 'btn-strip');
    const bRebind = this.btn('Slash Key: J (Rebind)', () => this.cb.startSlashRebind());
    this.settingsBtns.set('slash_rebind', bRebind);
    rSlash.append(
      bRebind,
      this.btn('Use J', () => this.cb.setSlashPreset('KeyJ')),
      this.btn('Use E', () => this.cb.setSlashPreset('KeyE')),
      this.btn('Use P', () => this.cb.setSlashPreset('KeyP'))
    );
    d.appendChild(rSlash);

    d.appendChild(this.el('div', 'sec-label', 'Accessibility & Prompts'));
    const rAcc = this.el('div', 'btn-strip');
    const bScale = this.btn('Text: Normal', () => this.cycleTextScale());
    this.settingsBtns.set('text_scale', bScale);
    const bPrompts = this.btn('Prompts: Auto', () => this.cyclePromptMode());
    this.settingsBtns.set('prompt_mode', bPrompts);
    rAcc.append(bScale, bPrompts);
    d.appendChild(rAcc);

    d.appendChild(this.el('div', 'sec-label', 'Audio & Companion'));
    const rAud = this.el('div', 'btn-strip');
    for (const [key, lbl, act] of [
      ['music', 'Music', () => this.cb.toggleSound()],
      ['voice', 'Voice', () => this.cb.toggleVoice()],
      ['duck', 'Duck', () => this.cb.toggleVoiceDuck()],
      ['auto', 'Auto', () => this.cb.toggleAutoAi()],
    ] as Array<[string, string, () => void]>) {
      const b = this.btn(lbl, act);
      this.settingsBtns.set(`sys_${key}`, b);
      rAud.appendChild(b);
    }
    d.appendChild(rAud);
  }

  private buildControlsDrawer(): void {
    const d = this.makeDrawerShell('controls', 'CONTROLS GUIDE · KEYBOARD & CONTROLLER', 'drawer-center');
    const grid = this.el('div', 'grid-2col');

    const kbCol = this.el('div', 'guide-col');
    kbCol.appendChild(this.el('h4', '', 'Keyboard & Mouse'));
    for (const [k, v] of [
      ['WASD / Shift', 'Move / Sprint'],
      ['R-Drag / Wheel / C', 'Orbit Camera (Non-Inverted) / Zoom / Recenter'],
      ['Right-Click (Tap)', 'Walk / Move To Point'],
      ['Space (x2)', 'Jump / Double-Jump / Leap Off Sky-Rail [B]'],
      ['K · Alt / R', 'Spider Crawl · Web-Zip'],
      ['Left-Click / [J] (Rebindable) · O', 'Pure Attack (Zero Move/Turn) · Sheathe/Draw Blade'],
      ['[Q] Martial Arts 4-Hit Chi', 'Flash Jab → Dragon Knee → Mawashi Roundhouse → 360° Tornado Kick (+60% Spirit & Poise Break)'],
      ['Perfect Dodge & Counter', 'Dash [Alt/R/Zip] during enemy telegraph → Slow-Mo + [Q] Flash Counter-Kick (2.2× CRIT) · Practice on Roof Dojo!'],
      ['Weapon Arts & Leveling', 'Lv.1 Psychic Remote; Lv.2 Astral Katana (1⚔); Lv.3 Wave Mastery; Lv.4 Overdrive; Lv.5 Dual-Wield (2⚔); Lv.8 Tri-Blade (3⚔)'],
      ['Abilities & Cooldowns', '[F] Pulse (15 Spirit) · [Z] Gravity Vortex (25 Spirit) · [X] Starfall (35 Spirit)'],
      ['Emerald Safe Zone & Chill', 'Green plaza ring blocks attacks & heals +HP/Spirit · ☕ Chill pauses Kaiju'],
      ['[E / I / L-Click] Interact', 'Outside battle / in Loft: click or press [E] on Sofa, Lamp, Mug, Vinyl, Laptop, Window'],
      ['F · G · V · X · Z · B', 'Arcane Wave · TK · Board · Star · Vortex · Sky-Rail'],
      ['T · Y · L · M · N · Tab · F1', 'Kaiju Alert · Super Aura · Cel · Sail · Build · Atlas · Guide'],
    ]) {
      const row = this.el('div', 'guide-row');
      row.append(this.el('span', 'guide-key', k), this.el('span', '', v));
      kbCol.appendChild(row);
    }

    const gpCol = this.el('div', 'guide-col');
    gpCol.appendChild(this.el('h4', '', 'Controller (Xbox / PlayStation)'));
    for (const [k, v] of [
      ['Left Stick / L3 or LT', 'Analog Move / Sprint'],
      ['Right Stick / R3', '360° Orbit / Recenter Camera'],
      ['(A) · (B)', 'Jump / Dash or Close Menu'],
      ['(X) · (Y)', 'Psychic Wind Slash · Toggle Blade'],
      ['(RB) · (RT)', 'Spider-Man Mode · Pulse Blast'],
      ['(LB) + A / B / X / Y', 'Starfall · Vortex · TK · Board'],
      ['D-Pad · View / Menu', 'Zoom / Sail / Build · Atlas / Settings'],
      ['LB+D-Down · LB+View', 'Minimal HUD · Controls Guide'],
    ]) {
      const row = this.el('div', 'guide-row');
      row.append(this.el('span', 'guide-key', k), this.el('span', '', v));
      gpCol.appendChild(row);
    }

    grid.append(kbCol, gpCol);
    d.appendChild(grid);
  }

  private buildAtlasDrawer(): void {
    const d = this.makeDrawerShell('atlas', 'OPEN WORLD ATLAS · FAST TRAVEL & AI SAIL', 'drawer-center');
    for (const loc of WORLD_LOCATIONS) {
      const row = this.el('div', 'atlas-item');
      const meta = this.el('div', 'atlas-meta');
      meta.append(this.el('h5', '', loc.name), this.el('p', '', loc.description));
      const btns = this.el('div', 'btn-strip');
      btns.style.marginTop = '0';
      btns.append(
        this.btn('Go', () => {
          this.cb.travelToLocation(loc.id);
          this.toggleDrawer('atlas', false);
        }),
        this.btn('Sail AI', () => {
          this.cb.sailToIsland(loc.id);
          this.toggleDrawer('atlas', false);
        })
      );
      row.append(meta, btns);
      d.appendChild(row);
    }
  }

  private buildAiDrawer(): void {
    const d = this.makeDrawerShell('ai', 'KIMUKI AI & COLAB GPU BRIDGE', 'drawer-left');
    d.appendChild(
      this.el(
        'p',
        'tl-sub',
        'Paste your Colab trycloudflare.com /v1 URL (from Tools/colab_kimuki_offload.ipynb) or leave blank for built-in companion actions.'
      )
    );
    const row = this.el('div', 'chat-row');
    row.style.marginTop = '8px';
    this.colabInput = this.el('input', 'chat-input');
    this.colabInput.type = 'text';
    this.colabInput.placeholder = 'https://....trycloudflare.com/v1';
    this.colabInput.addEventListener('keydown', (e) => e.stopPropagation());
    const saveBtn = this.btn(
      'Save URL',
      () => this.cb.setColabUrl(this.colabInput.value),
      'hud-btn active'
    );
    const clrBtn = this.btn('Clear', () => {
      this.colabInput.value = '';
      this.cb.setColabUrl('');
    });
    row.append(this.colabInput, saveBtn, clrBtn);
    d.appendChild(row);
  }

  private buildQuestsDrawer(): void {
    const d = this.makeDrawerShell('quests', 'HARBOR WARD · STORY & LORE CODEX', 'drawer-center');
    this.storyCodexSummary = this.el('div', 'atlas-item');
    d.appendChild(this.storyCodexSummary);

    const qStats = this.el('div', 'atlas-item');
    qStats.id = 'quest_summary';
    d.appendChild(qStats);

    const actions = this.el('div', 'btn-strip');
    actions.style.marginBottom = '8px';
    actions.append(
      this.btn(
        'Warp to Objective',
        () => {
          this.cb.trackStoryObjective();
          this.toggleDrawer('quests', false);
        },
        'hud-btn active'
      ),
      this.btn('Rematch Obsidian Titan', () => {
        this.cb.rematchBoss();
        this.toggleDrawer('quests', false);
      }),
      this.btn('Replay Intro', () => { this.toggleDrawer('quests', false); this.cb.replayIntro(); }),
      this.btn('Main Menu', () => window.location.reload()),
      this.btn('Reset Campaign', () => this.cb.resetStory())
    );
    d.appendChild(actions);

    d.appendChild(this.el('div', 'sec-label', 'Story, Milestone & Victory Cutscenes'));
    const sceneRow = this.el('div', 'btn-strip');
    for (const [cid, clbl] of [
      ['ch1_alley', 'Ch.1 Alley'],
      ['ch2_sakura', 'Ch.2 Sakura'],
      ['ch3_bay', 'Ch.3 Bay'],
      ['ch4_golems', 'Ch.4 Golems'],
      ['ch5_titan', 'Ch.5 Finale'],
      ['horde_clear', 'Horde Victory'],
      ['unlock_katana', 'Lv.2 Katana'],
      ['unlock_dual_wield', 'Lv.5 Dual-Wield'],
      ['kaiju_victory', 'Kaiju Victory'],
      ['mountain_snow', 'Mountain Snow'],
    ] as Array<[StoryCutsceneId, string]>) {
      sceneRow.appendChild(
        this.btn(clbl, () => {
          this.toggleDrawer('quests', false);
          this.cb.playCutscene(cid);
        })
      );
    }
    d.appendChild(sceneRow);

    d.appendChild(this.el('div', 'sec-label', 'Aurelia Harbor Chronicles & Bestiary'));
    this.storyLoreList = this.el('div');
    d.appendChild(this.storyLoreList);
  }

  private buildBuilderDrawer(): void {
    const d = this.makeDrawerShell('builder', 'ARCHITECTURAL SANDBOX BUILDER', 'drawer-left');
    const cat = this.el('div', 'btn-strip');
    for (const item of BUILD_CATALOG) {
      const b = this.btn(item.label, () => this.cb.selectBuildItem(item.id));
      this.settingsBtns.set(`build_${item.id}`, b);
      cat.appendChild(b);
    }
    d.appendChild(cat);

    const actions = this.el('div', 'btn-strip');
    actions.append(
      this.btn('Rotate 45° (R / X)', () => this.cb.rotateBuild()),
      this.btn('Snap (U / Y)', () => this.cb.toggleGridSnap()),
      this.btn('Undo (Bksp)', () => this.cb.undoBuild()),
      this.btn('Place (Click / A)', () => this.cb.placeBuild())
    );
    d.appendChild(actions);
  }

  private buildTouchControls(): HTMLElement {
    const wrap = this.el('div', 'touch-controls hud-main-only');

    const pad = this.el('div', 'touch-joy-pad');
    const knob = this.el('div', 'touch-joy-knob');
    pad.appendChild(knob);

    let activePtr: number | null = null;
    const maxRadius = 38;
    const resetJoy = () => {
      activePtr = null;
      knob.style.transform = 'translate(0px, 0px)';
      this.cb.setTouchMove(0, 0, false);
    };
    const updateFromClient = (cx: number, cy: number) => {
      const rect = pad.getBoundingClientRect();
      const ox = cx - (rect.left + rect.width / 2);
      const oy = cy - (rect.top + rect.height / 2);
      const dist = Math.hypot(ox, oy);
      const clamped = Math.min(maxRadius, dist);
      const ang = Math.atan2(oy, ox);
      const kx = Math.cos(ang) * clamped;
      const ky = Math.sin(ang) * clamped;
      knob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
      const normMag = clamped / maxRadius;
      if (normMag < 0.14) {
        this.cb.setTouchMove(0, 0, false);
      } else {
        this.cb.setTouchMove(kx / maxRadius, -ky / maxRadius, normMag > 0.82);
      }
    };

    pad.addEventListener('pointerdown', (e) => {
      if (activePtr !== null && activePtr !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      activePtr = e.pointerId;
      try {
        pad.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported capture
      }
      updateFromClient(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (activePtr !== e.pointerId) return;
      e.preventDefault();
      updateFromClient(e.clientX, e.clientY);
    });
    const endJoy = (e: PointerEvent) => {
      if (activePtr === e.pointerId) resetJoy();
    };
    pad.addEventListener('pointerup', endJoy);
    pad.addEventListener('pointercancel', endJoy);
    pad.addEventListener('lostpointercapture', endJoy);
    window.addEventListener('blur', resetJoy);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resetJoy();
    });
    this.touchResetters.push(resetJoy);

    // True multi-touch buttons: fire immediately on pointerdown (0ms) so holding the left
    // joystick never suppresses right-thumb Slash/Jump/Zip taps on mobile browsers.
    const makeTouchBtn = (lbl: string, fn: () => void, cls = 'touch-btn', holdRepeatMs = 0) => {
      const b = this.el('button', cls, lbl);
      b.type = 'button';
      let heldPtr: number | null = null;
      let repeatId: number | null = null;
      const stopHold = (e?: PointerEvent) => {
        if (e && heldPtr !== e.pointerId) return;
        heldPtr = null;
        b.classList.remove('pressed');
        if (repeatId !== null) {
          window.clearInterval(repeatId);
          repeatId = null;
        }
      };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        heldPtr = e.pointerId;
        b.classList.add('pressed');
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          // ignore unsupported capture
        }
        fn();
        if (holdRepeatMs > 0) {
          if (repeatId !== null) window.clearInterval(repeatId);
          repeatId = window.setInterval(() => {
            if (heldPtr !== null) fn();
          }, holdRepeatMs);
        }
      });
      b.addEventListener('pointerup', stopHold);
      b.addEventListener('pointercancel', stopHold);
      b.addEventListener('lostpointercapture', stopHold);
      window.addEventListener('blur', () => stopHold());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopHold();
      });
      this.touchResetters.push(() => stopHold());
      // Keyboard fallback only (mouse/touch already handled on pointerdown)
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.detail === 0) fn();
      });
      return b;
    };

    const midWrap = this.el('div', 'touch-mid-wrap');
    this.touchExtraRow = this.el('div', 'touch-extra-row');
    this.touchExtraRow.style.display = 'none';
    this.touchSpiderBtn = makeTouchBtn('Spider', () => this.cb.toggleSpider(), 'touch-util-btn');
    this.touchBoardBtn = makeTouchBtn('Board', () => this.cb.hoverboard(), 'touch-util-btn');
    this.touchHairBtn = makeTouchBtn('Hair β', () => this.cb.cycleBetaHair(), 'touch-util-btn');
    this.touchAuraBtn = makeTouchBtn('✦ Aura', () => this.cb.cycleAuraMode(), 'touch-util-btn');
    this.touchExtraRow.append(
      makeTouchBtn('🥋 Kick', () => this.cb.martial(), 'touch-util-btn', 180),
      this.touchSpiderBtn,
      this.touchBoardBtn,
      makeTouchBtn('Star', () => this.cb.starfall(), 'touch-util-btn'),
      makeTouchBtn('Vortex', () => this.cb.vortex(), 'touch-util-btn'),
      makeTouchBtn('TK', () => this.cb.tk(), 'touch-util-btn'),
      makeTouchBtn('Rail', () => this.cb.railGrind(), 'touch-util-btn'),
      this.touchAuraBtn,
      this.touchHairBtn
    );

    const midStrip = this.el('div', 'touch-mid-strip');
    const healBtn = makeTouchBtn('Heal', () => this.cb.useResonanceHeal(), 'touch-util-btn');
    this.touchSwordBtn = makeTouchBtn('Blade', () => this.cb.toggleSword(), 'touch-util-btn');
    const moreBtn = makeTouchBtn('+', () => {
      this.touchPowersExpanded = !this.touchPowersExpanded;
      this.touchExtraRow.style.display = this.touchPowersExpanded ? 'flex' : 'none';
      moreBtn.textContent = this.touchPowersExpanded ? '✕' : '+';
      moreBtn.classList.toggle('active', this.touchPowersExpanded);
      this.root.classList.toggle('touch-powers-open', this.touchPowersExpanded);
    }, 'touch-util-btn');
    midStrip.append(healBtn, this.touchSwordBtn, moreBtn);
    midWrap.append(midStrip);

    const cluster = this.el('div', 'touch-action-cluster');
    const slashBtn = makeTouchBtn('Slash', () => this.cb.slash(), 'touch-btn touch-slash', 165);
    const jumpBtn = makeTouchBtn('Jump', () => this.cb.jump());
    const zipBtn = makeTouchBtn('Zip', () => this.cb.webZip());
    const blastBtn = makeTouchBtn('Blast', () => this.cb.blast());
    cluster.append(slashBtn, jumpBtn, zipBtn, blastBtn);

    wrap.append(pad, this.touchExtraRow, midWrap, cluster);
    return wrap;
  }

  private buildReticleElement(): HTMLElement {
    const wrap = this.el('div');
    wrap.id = 'custom-reticle';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.style.transform = `translate3d(${this.reticleX}px, ${this.reticleY}px, 0)`;

    const body = this.el('div', 'reticle-body');
    const ring = this.el('div', 'reticle-ring');
    const tickN = this.el('span', 'reticle-tick tick-n');
    const tickE = this.el('span', 'reticle-tick tick-e');
    const tickS = this.el('span', 'reticle-tick tick-s');
    const tickW = this.el('span', 'reticle-tick tick-w');
    const dot = this.el('div', 'reticle-dot');
    const chevL = this.el('span', 'reticle-chev chev-left');
    const chevR = this.el('span', 'reticle-chev chev-right');

    body.append(ring, tickN, tickE, tickS, tickW, dot, chevL, chevR);
    wrap.appendChild(body);
    return wrap;
  }

  private bindReticleEvents(): void {
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || this.isCoarseTouchDevice) {
        this.reticleTouchSuppressed = true;
        this.refreshReticleVisibility();
        return;
      }
      this.reticleTouchSuppressed = false;
      this.reticlePointerInWindow = true;
      this.lastMouseMoveMs = performance.now();
      this.reticleX = e.clientX;
      this.reticleY = e.clientY;
      this.reticleEl.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      this.updateReticleHover(e.target);
      this.refreshReticleVisibility();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || this.isCoarseTouchDevice) {
        this.reticleTouchSuppressed = true;
        this.reticleEl.classList.remove('pressing');
        this.refreshReticleVisibility();
        return;
      }
      if (e.button !== 0 && e.button !== 2) return;
      this.reticleTouchSuppressed = false;
      this.reticlePointerInWindow = true;
      this.lastMouseMoveMs = performance.now();
      this.reticleX = e.clientX;
      this.reticleY = e.clientY;
      this.reticleEl.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      this.updateReticleHover(e.target);
      this.reticleEl.classList.add('pressing');
      this.triggerReticlePulse();
      this.refreshReticleVisibility();
    };

    const onPointerUp = () => {
      this.reticleEl.classList.remove('pressing');
    };

    const onMouseLeaveWindow = () => {
      this.reticlePointerInWindow = false;
      this.reticleEl.classList.remove('pressing');
      this.refreshReticleVisibility();
    };

    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, { capture: true, passive: true });
    window.addEventListener('blur', onMouseLeaveWindow);
    window.addEventListener(
      'touchstart',
      () => {
        this.reticleTouchSuppressed = true;
        this.reticleEl.classList.remove('pressing');
        this.refreshReticleVisibility();
      },
      { capture: true, passive: true }
    );
    document.addEventListener('mouseleave', onMouseLeaveWindow);
    document.addEventListener('mouseenter', () => {
      if (!this.isCoarseTouchDevice) {
        this.reticlePointerInWindow = true;
        this.refreshReticleVisibility();
      }
    });
  }

  private triggerReticlePulse(): void {
    this.reticleEl.classList.remove('pulse');
    void this.reticleEl.offsetWidth;
    this.reticleEl.classList.add('pulse');
    if (this.reticlePulseTimer !== null) {
      window.clearTimeout(this.reticlePulseTimer);
    }
    this.reticlePulseTimer = window.setTimeout(() => {
      this.reticlePulseTimer = null;
      this.reticleEl.classList.remove('pulse');
    }, 230);
  }

  private updateReticleHover(target: EventTarget | null): void {
    const el = target instanceof Element ? target : null;
    const overUi = Boolean(
      el?.closest(
        '.hud-btn, .hud-card, .drawer-panel, .touch-btn, .interact-pill, .controller-pill, #harbor-title, #sofa-scene button, button, input, select, textarea, a'
      )
    );
    if (overUi !== this.reticleUiHover) {
      this.reticleUiHover = overUi;
      this.reticleEl.classList.toggle('ui-hover', overUi);
    }
  }

  private refreshReticleVisibility(gamepadSuppress = false): void {
    if (!this.reticleEl) return;
    const hudHiddenByCutscene =
      this.cutsceneActive ||
      this.root.style.visibility === 'hidden' ||
      document.body.classList.contains('cutscene-active');
    const visible =
      this.reticleEnabled &&
      !hudHiddenByCutscene &&
      this.reticlePointerInWindow &&
      !this.reticleTouchSuppressed &&
      !gamepadSuppress;
    this.reticleEl.classList.toggle('reticle-visible', visible);
    document.body.classList.toggle('reticle-active', visible);
  }

  public setCutsceneActive(active: boolean): void {
    if (this.cutsceneActive === active) {
      if (active) this.refreshReticleVisibility();
      return;
    }
    this.cutsceneActive = active;
    document.body.classList.toggle('cutscene-active', active);
    if (active) {
      this.reticleEl.classList.remove('pressing');
      this.resetAllTouchInputs();
    }
    this.refreshReticleVisibility();
  }

  private resetAllTouchInputs(): void {
    for (const reset of this.touchResetters) {
      reset();
    }
  }

  public toggleReticle(force?: boolean): void {
    this.reticleEnabled = force ?? !this.reticleEnabled;
    if (this.reticleEnabled && !this.isCoarseTouchDevice) {
      this.reticleTouchSuppressed = false;
      this.reticlePointerInWindow = true;
    }
    this.refreshReticleVisibility();
  }

  public cycleTouchMode(): void {
    this.touchMode = this.touchMode === 'auto' ? 'on' : this.touchMode === 'on' ? 'off' : 'auto';
    this.refreshTouchLayerVisibility();
  }

  private refreshTouchLayerVisibility(): void {
    if (!this.touchLayer) return;
    const wasVisible = this.touchLayer.classList.contains('active');
    const show =
      this.touchMode === 'on' || (this.touchMode === 'auto' && this.isCoarseTouchDevice);
    this.touchLayer.classList.toggle('active', show);
    if (wasVisible && !show) this.resetAllTouchInputs();
  }

  public isTextInputFocused(): boolean {
    const active = document.activeElement;
    return active === this.chatInput || active === this.colabInput;
  }

  public toggleMobileMenu(force?: boolean): void {
    this.mobileMenuOpen = force ?? !this.mobileMenuOpen;
    this.root.classList.toggle('mobile-menu-open', this.mobileMenuOpen);
    this.btnMobileMenu?.classList.toggle('active', this.mobileMenuOpen);
    if (this.btnMobileMenu) this.btnMobileMenu.textContent = this.mobileMenuOpen ? '✕' : '☰';
  }

  public toggleMobileQuest(force?: boolean): void {
    this.mobileQuestOpen = force ?? !this.mobileQuestOpen;
    this.root.classList.toggle('mobile-quest-open', this.mobileQuestOpen);
    this.btnMobileQuest?.classList.toggle('teal-active', this.mobileQuestOpen);
  }

  public toggleDrawer(kind: DrawerKind, force?: boolean): void {
    const show = force ?? this.activeDrawer !== kind;
    this.activeDrawer = show ? kind : 'none';
    if (show && this.mobileMenuOpen) this.toggleMobileMenu(false);
    for (const [k, el] of this.drawers) {
      el.style.display = k === this.activeDrawer ? 'block' : 'none';
    }
    this.updateReticleHover(document.elementFromPoint(this.reticleX, this.reticleY));
  }

  public toggleSettingsDrawer(force?: boolean): void {
    this.toggleDrawer('settings', force);
  }

  public toggleControlsDrawer(force?: boolean): void {
    this.toggleDrawer('controls', force);
  }

  public closeActiveDrawer(): boolean {
    if (this.activeDrawer === 'none') return false;
    this.toggleDrawer('none', false);
    return true;
  }

  public toggleMinimalHud(force?: boolean): void {
    this.minimalHud = force ?? !this.minimalHud;
    this.root.classList.toggle('hud-hidden', this.minimalHud);
    if (this.minimalHud) this.resetAllTouchInputs();
    this.updateReticleHover(document.elementFromPoint(this.reticleX, this.reticleY));
  }

  public cycleTextScale(): void {
    this.textScale = this.textScale === 'normal' ? 'large' : 'normal';
    this.appRoot.classList.toggle('large-text', this.textScale === 'large');
  }

  public cyclePromptMode(): void {
    const cur = this.lastStateSnapshot?.promptOverride ?? 'auto';
    const next: InputPromptOverride =
      cur === 'auto' ? 'keyboard' : cur === 'keyboard' ? 'gamepad' : 'auto';
    this.cb.setPromptOverride(next);
  }

  /** Spawn a crisp 3D-projected floating number or reward popup in viewport space. */
  public spawnFloatingPopup(
    screenX: number,
    screenY: number,
    text: string,
    kind: FloatingPopupKind = 'damage'
  ): void {
    if (this.popupLayer.childElementCount >= 28) {
      this.popupLayer.firstElementChild?.remove();
    }
    const node = this.el('div', `floating-popup popup-${kind}`, text);
    node.style.left = `${Math.round(screenX)}px`;
    node.style.top = `${Math.round(screenY)}px`;
    this.popupLayer.appendChild(node);
    node.addEventListener('animationend', () => node.remove(), { once: true });
    window.setTimeout(() => {
      if (node.isConnected) node.remove();
    }, 1250);
  }

  private formatGamepadName(raw: string): string {
    const cleaned = raw
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/\s+Controller$/i, '')
      .trim();
    if (!cleaned) return 'Gamepad';
    return cleaned.length > 18 ? `${cleaned.slice(0, 17).trimEnd()}…` : cleaned;
  }

  private renderDockPills(st: HudRenderState): void {
    const showShift = st.lbShiftHeld || this.powersExpanded;
    const isRemoteLv = st.story.level < 2;
    const key = `${st.inputMode}|${st.slashKeyLabel}|${st.animeStyle ? 1 : 0}|${showShift ? 1 : 0}|${st.spiderMode ? 1 : 0}|${st.swordEquipped ? 1 : 0}|${st.hoverboardActive ? 1 : 0}|${st.railGrinding ? 1 : 0}|${isRemoteLv ? 1 : 0}|${st.auraMode}`;
    if (key === this.dockCacheKey) return;
    this.dockCacheKey = key;

    this.dockPrimaryRow.textContent = '';
    this.dockShiftRow.textContent = '';
    this.dockShiftRow.style.display = showShift ? 'flex' : 'none';

    const gp = st.inputMode === 'gamepad';
    const primaryDefs: Array<[string, () => void, string?]> = gp
      ? [
          ['(A) Jump', () => this.cb.jump()],
          ['(X) Strike', () => this.cb.slash(), st.swordEquipped ? 'teal-active' : undefined],
          [isRemoteLv ? '(Y) Remote' : '(Y) Blade', () => this.cb.toggleSword(), st.swordEquipped ? 'teal-active' : undefined],
          ['(B) Zip/Dash', () => this.cb.webZip()],
          ['(RB) Spider', () => this.cb.toggleSpider(), st.spiderMode ? 'danger-active' : undefined],
          ['(RT) Blast', () => this.cb.blast()],
          ['(View) Atlas', () => this.toggleDrawer('atlas')],
          [showShift ? '(LB) Hide +' : '(LB) +Powers', () => { this.powersExpanded = !this.powersExpanded; this.dockCacheKey = ''; }],
        ]
      : [
          ['[Space] Jump', () => this.cb.jump()],
          [`[${st.slashKeyLabel}/Click] ${isRemoteLv ? 'Signal' : 'Slash'}`, () => this.cb.slash(), st.swordEquipped ? 'teal-active' : undefined],
          ['[Q] Martial', () => this.cb.martial()],
          [isRemoteLv ? '[O] Remote' : '[O] Blade', () => this.cb.toggleSword(), st.swordEquipped ? 'teal-active' : undefined],
          ['[Alt] Zip/Dash', () => this.cb.webZip()],
          ['[K] Spider', () => this.cb.toggleSpider(), st.spiderMode ? 'danger-active' : undefined],
          ['[F] Blast', () => this.cb.blast()],
          ['[L] Cel Look', () => this.cb.toggleAnimeStyle(), st.animeStyle ? 'teal-active' : undefined],
          ['[Tab] Atlas', () => this.toggleDrawer('atlas')],
          [showShift ? '[-] Less' : '[+] Powers', () => { this.powersExpanded = !this.powersExpanded; this.dockCacheKey = ''; }],
        ];

    for (const [lbl, fn, extraCls] of primaryDefs) {
      this.dockPrimaryRow.appendChild(
        this.skillBtn(lbl, fn, `hud-btn badge-pill ${extraCls ?? ''}`.trim())
      );
    }

    if (showShift) {
      const shiftDefs: Array<[string, () => void, string?]> = gp
        ? [
            ['LB+A Starfall', () => this.cb.starfall()],
            ['LB+B Vortex', () => this.cb.vortex()],
            ['LB+X TK Toss', () => this.cb.tk()],
            ['LB+Y Board', () => this.cb.hoverboard(), st.hoverboardActive ? 'teal-active' : undefined],
            ['LB+RB Rail', () => this.cb.railGrind(), st.railGrinding ? 'teal-active' : undefined],
          ]
        : [
            ['[X] Starfall', () => this.cb.starfall()],
            ['[Z] Vortex', () => this.cb.vortex()],
            ['[G] TK Toss', () => this.cb.tk()],
            ['[V] Board', () => this.cb.hoverboard(), st.hoverboardActive ? 'teal-active' : undefined],
            ['[B] Sky-Rail', () => this.cb.railGrind(), st.railGrinding ? 'teal-active' : undefined],
            [`[Y] ${st.auraMode === 'off' ? 'Aura' : `Aura:${st.auraMode[0].toUpperCase()}`}`, () => this.cb.cycleAuraMode(), st.auraMode !== 'off' ? 'teal-active' : undefined],
          ];
      for (const [lbl, fn, extraCls] of shiftDefs) {
        this.dockShiftRow.appendChild(
          this.skillBtn(lbl, fn, `hud-btn badge-pill ${extraCls ?? ''}`.trim())
        );
      }
    }
  }

  public sync(st: HudRenderState): void {
    this.lastStateSnapshot = st;
    const vMeta = VIBE_PRESETS[st.vibe];
    const s = st.story;

    this.lblHeroLevel.textContent = `LV ${s.level}`;
    this.lblDistrict.textContent = st.district;
    this.lblSparks.textContent = `✦ ${st.sparks.toLocaleString()}`;
    this.lblSub.textContent = `${st.slashArtLabel} · ${s.level < 2 ? '1📱' : `${s.unlockedSwords ?? 1}⚔`} · ${st.weatherIcon} ${st.weatherLabel} · ${vMeta.label}`;
    this.heroCrest.className = `hero-crest${st.auraMode !== 'off' ? ` aura-${st.auraMode}` : ''}`;

    const hpPct = Math.max(2, Math.min(100, (s.hp / Math.max(1, s.maxHp)) * 100));
    this.statFills.hp.bar.style.width = `${hpPct}%`;
    this.statFills.hp.bar.style.background = hpPct < 35
      ? 'linear-gradient(90deg, #e02b46, #ff6c7c)'
      : 'linear-gradient(90deg, #27c87e, #6af7b0)';
    this.statFills.hp.val.textContent = `${s.hp}/${s.maxHp}`;
    this.hpRegenBadge.style.display = s.hp < s.maxHp ? 'inline-block' : 'none';
    this.statFills.hp.bar.style.boxShadow = s.hp < s.maxHp ? '0 0 10px rgba(106, 247, 176, 0.75)' : 'none';

    const resPct = Math.max(2, Math.min(100, s.resonance));
    this.statFills.resonance.bar.style.width = `${resPct}%`;
    this.statFills.resonance.bar.style.background = 'linear-gradient(90deg, #1ea7df, #6df7ff)';
    this.statFills.resonance.val.textContent = `${s.resonance}/100`;

    const xpPct = Math.max(4, Math.min(100, (s.xp / Math.max(1, s.xpToNext)) * 100));
    this.statFills.xp.bar.style.width = `${xpPct}%`;
    this.statFills.xp.bar.style.background = 'linear-gradient(90deg, #e28725, #ffd66b)';
    this.statFills.xp.val.textContent = `${Math.round(xpPct)}%`;

    this.lblMissionHdr.textContent = s.completed
      ? 'HARBOR SECURED'
      : `CH.${s.chapterNumber}: ${s.chapterTitle}`;
    this.lblMissionObj.textContent = `${s.objectiveText} (${s.progressText})`;

    if (this.kaijuRedScreen) {
      const k = st.kaiju;
      this.kaijuRedScreen.style.opacity = k.alertIntensity > 0.02 ? String(Math.min(1, k.alertIntensity * 0.92)) : '0';
      this.kaijuRedScreen.classList.toggle('pulsing', k.phase === 'warning' || k.phase === 'active');
    }

    if (st.kaiju.phase === 'warning' || st.kaiju.phase === 'active') {
      this.btnKaijuQuick.textContent = '⚠ INTERCEPT [T]';
      this.btnKaijuQuick.classList.add('danger-active');
    } else if (st.chillMode) {
      this.btnKaijuQuick.textContent = '☕ Kaiju Paused [T]';
      this.btnKaijuQuick.classList.remove('danger-active');
    } else {
      this.btnKaijuQuick.textContent = `⚠ Kaiju (${st.kaiju.nextAlertSec}s)`;
      this.btnKaijuQuick.classList.remove('danger-active');
    }

    this.btnChillQuick.textContent = st.chillMode ? '☕ Chill: ON' : '☕ Chill';
    this.btnChillQuick.classList.toggle('teal-active', st.chillMode);

    if (st.inSafeZone || st.chillMode) {
      this.safeZoneBadge.style.display = 'inline-flex';
      this.safeZoneBadge.classList.toggle('chill', st.chillMode && !st.inSafeZone);
      this.safeZoneBadge.textContent = st.inSafeZone
        ? st.chillMode
          ? '🛡 Safe Zone · ☕ Chill ON'
          : '🛡 Emerald Safe Zone · +HP/Spirit'
        : '☕ Chill Mode · Peaceful Harbor';
    } else {
      this.safeZoneBadge.style.display = 'none';
    }

    if (s.activeBanner && this.activeDrawer === 'none' && st.kaiju.phase === 'calm') {
      this.storyBanner.style.display = 'block';
      this.storyBannerBadge.textContent = s.activeBanner.badge;
      this.storyBannerTitle.textContent = s.activeBanner.title;
      this.storyBannerBody.textContent = s.activeBanner.body;
    } else {
      this.storyBanner.style.display = 'none';
    }

    if (!this.storyLoreBuilt && st.loreEntries.length > 0 && this.storyLoreList) {
      this.storyLoreBuilt = true;
      for (const entry of st.loreEntries) {
        const card = this.el('div', 'lore-card');
        const hdr = this.el('div', 'lore-card-hdr');
        hdr.append(this.el('h5', '', entry.title), this.el('span', 'lore-cat', entry.category));
        card.append(hdr, this.el('p', '', entry.body));
        this.storyLoreList.appendChild(card);
      }
    }

    const rawPad = st.gamepadName?.trim() ?? '';
    const showController = Boolean(rawPad) || st.inputMode === 'gamepad' || st.promptOverride === 'gamepad';
    if (showController) {
      this.controllerBadge.style.display = 'inline-flex';
      const badgeLabel = rawPad
        ? `🎮 Controller: ${this.formatGamepadName(rawPad)}`
        : '🎮 Gamepad Active';
      if (this.controllerBadge.textContent !== badgeLabel) {
        this.controllerBadge.textContent = badgeLabel;
      }
    } else {
      this.controllerBadge.style.display = 'none';
    }

    for (const [zid, b] of this.zoneBtns) {
      b.classList.toggle('active', zid === st.zone);
    }
    this.btnSail.classList.toggle('teal-active', st.isSailing);
    this.btnBuild.classList.toggle('active', st.buildMode);
    const soundActive = st.musicOn && st.audioRunning;
    this.btnSoundQuick.textContent = soundActive ? '🔊 Sound' : '🔇 Sound Off';
    this.btnSoundQuick.classList.toggle('teal-active', soundActive);
    this.btnSoundQuick.classList.toggle('active', !st.audioRunning);
    if (this.btnMobileSound) {
      this.btnMobileSound.textContent = soundActive ? '🔊' : '🔇';
      this.btnMobileSound.classList.toggle('teal-active', soundActive);
      this.btnMobileSound.classList.toggle('active', !st.audioRunning);
    }
    this.btnSoundQuick.title = soundActive
      ? 'WebAudio active — Click to mute music'
      : !st.audioRunning
        ? 'Sound suspended — Click to unlock WebAudio'
        : 'Music muted — Click to enable sound';
    this.btnVibeQuick.textContent = `Vibe: ${vMeta.label}`;
    this.btnControlsQuick.classList.toggle('active', this.activeDrawer === 'controls');
    this.btnSettingsQuick.classList.toggle('active', this.activeDrawer === 'settings');

    if (st.inputMode === 'gamepad' && st.promptOverride !== 'gamepad') {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const activePad = Array.from(pads).some(
        (p) =>
          p &&
          p.connected &&
          (p.buttons.some((b) => b.pressed || b.value > 0.25) ||
            p.axes.some((a) => Math.abs(a) > 0.22))
      );
      if (activePad) this.lastGamepadInputMs = performance.now();
    }
    const gamepadSuppress =
      st.inputMode === 'gamepad' &&
      st.promptOverride !== 'gamepad' &&
      this.lastGamepadInputMs > this.lastMouseMoveMs;
    this.refreshReticleVisibility(gamepadSuppress);
    const uiHover = this.reticleUiHover;
    const isAlert = !uiHover && !st.buildMode && (st.kaiju.phase === 'warning' || st.kaiju.phase === 'active');
    const isCombat = !uiHover && !st.buildMode && !isAlert && (st.swordEquipped || Boolean(st.target));
    this.reticleEl.classList.toggle('build', !uiHover && st.buildMode);
    this.reticleEl.classList.toggle('alert', isAlert);
    this.reticleEl.classList.toggle('combat', isCombat);
    this.reticleEl.classList.toggle('edge-left', !uiHover && st.edgePanDir === -1);
    this.reticleEl.classList.toggle('edge-right', !uiHover && st.edgePanDir === 1);

    // Open builder palette automatically when entering Build Mode if no other drawer is open
    if (st.buildMode && this.activeDrawer === 'none') {
      this.toggleDrawer('builder', true);
    } else if (!st.buildMode && this.activeDrawer === 'builder') {
      this.toggleDrawer('none', false);
    }

    // Kaiju Emergency Alert Card & Regular Target Card
    const k = st.kaiju;
    if (k.phase === 'warning' || k.phase === 'active') {
      this.kaijuAlertCard.style.display = 'block';
      this.kaijuAlertBadge.textContent =
        k.phase === 'warning'
          ? '⚠ RED ALERT · CITIZENS EVACUATING TO SHELTER!'
          : '⚠ KAIJU BREACH ACTIVE · DEFEND HARBOR!';
      this.kaijuTitleEl.textContent = `${k.kaijuName} · ${k.district} · ${k.hp}/${k.maxHp} HP`;
      const kPct = Math.max(0, Math.min(100, (k.hp / Math.max(1, k.maxHp)) * 100));
      this.kaijuHpFill.style.width = `${kPct}%`;
      this.kaijuEvacEl.textContent = `Shelter Safe: ${k.evacuatedCount}/${k.evacTotal}`;
      this.kaijuAllyEl.textContent = `Deployed Ally: ${k.defenderName}`;
      this.targetCard.style.display = 'none';
    } else {
      this.kaijuAlertCard.style.display = 'none';
      if (st.target) {
        this.targetCard.style.display = 'block';
        this.targetTitle.textContent = st.target.name;
        const pct = Math.max(0, Math.min(100, (st.target.hp / Math.max(1, st.target.maxHp)) * 100));
        this.targetHpFill.style.width = `${pct}%`;
        this.targetState.textContent = st.target.stateLabel;
        this.targetSub.textContent = `Slain: ${st.target.slainCount} · HP: ${st.target.playerHp}/${st.target.playerMaxHp}`;
      } else {
        this.targetCard.style.display = 'none';
      }
    }

    // Style Card
    if (st.styleRank.score >= 80 && this.activeDrawer === 'none') {
      this.styleCard.style.display = 'block';
      this.styleRankEl.textContent = `RANK ${st.styleRank.rank} · ${st.styleRank.mult.toFixed(1)}x`;
      this.styleScoreEl.textContent = `${st.styleRank.score} PTS`;
      this.styleLblEl.textContent = st.styleLabel;
    } else {
      this.styleCard.style.display = 'none';
    }

    // Settings Buttons Sync
    for (const v of Object.values(VIBE_PRESETS)) {
      this.settingsBtns.get(`vibe_${v.id}`)?.classList.toggle('active', v.id === st.vibe);
    }
    for (const oid of ['default', 'knit', 'studio']) {
      this.settingsBtns.get(`outfit_${oid}`)?.classList.toggle('active', oid === st.outfit);
    }
    for (const item of BUILD_CATALOG) {
      this.settingsBtns.get(`build_${item.id}`)?.classList.toggle('active', item.id === st.selectedBuildId);
    }
    const wsBtn = this.settingsBtns.get('walk_style');
    if (wsBtn) wsBtn.textContent = `Walk: ${st.walkStyle[0].toUpperCase()}${st.walkStyle.slice(1)}`;
    const cfBtn = this.settingsBtns.get('cam_flow');
    if (cfBtn) {
      const cfLabel =
        st.cameraFlowMode === 'walk_edge'
          ? 'Walk + Edge'
          : st.cameraFlowMode === 'walk_only'
            ? 'Walk Only'
            : 'Manual';
      cfBtn.textContent = `Cam Flow: ${cfLabel}`;
      cfBtn.classList.toggle('teal-active', st.cameraFlowMode !== 'manual');
    }
    const animeBtn = this.settingsBtns.get('anime_style');
    if (animeBtn) {
      animeBtn.textContent = st.animeStyle ? 'Style: Anime Cel (L)' : 'Style: Cinematic (L)';
      animeBtn.classList.toggle('teal-active', st.animeStyle);
    }
    const touchBtn = this.settingsBtns.get('touch_mode');
    if (touchBtn) {
      const tm = this.touchMode === 'auto' ? 'Auto' : this.touchMode === 'on' ? 'On' : 'Off';
      touchBtn.textContent = `Touch Pad: ${tm}`;
      touchBtn.classList.toggle('active', this.touchMode === 'on');
    }
    const retBtn = this.settingsBtns.get('reticle');
    if (retBtn) {
      retBtn.textContent = `Reticle: ${this.reticleEnabled ? 'ON' : 'OFF'}`;
      retBtn.classList.toggle('teal-active', this.reticleEnabled);
    }
    const hairBtn = this.settingsBtns.get('beta_hair');
    const hairMeta = BETA_HAIR_MODE_META[st.betaHairMode] ?? BETA_HAIR_MODE_META.off;
    if (hairBtn) {
      hairBtn.textContent = st.betaHairLoading
        ? 'Hair Sim (Beta): Loading...'
        : `Hair Sim (Beta): ${hairMeta.settingsLabel}`;
      hairBtn.classList.toggle('teal-active', st.betaHairMode !== 'off');
    }
    const auraBtn = this.settingsBtns.get('aura_mode');
    if (auraBtn) {
      const auraLbl =
        st.auraMode === 'astral'
          ? 'Astral'
          : st.auraMode === 'solar'
            ? 'Solar'
            : st.auraMode === 'crimson'
              ? 'Crimson'
              : 'Off';
      auraBtn.textContent = `Aura (Y): ${auraLbl}`;
      auraBtn.classList.toggle('teal-active', st.auraMode !== 'off');
    }
    const weatherBtn = this.settingsBtns.get('weather_mode');
    if (weatherBtn) {
      weatherBtn.textContent =
        st.weatherMode === 'auto'
          ? `Weather: Auto (${st.weatherIcon} ${st.weatherLabel})`
          : `Weather: ${st.weatherIcon} ${st.weatherLabel}`;
      weatherBtn.classList.toggle('teal-active', st.weatherLabel !== 'Clear' || st.weatherMode !== 'auto');
    }
    if (this.btnBetaHairQuick) {
      this.btnBetaHairQuick.textContent = st.betaHairLoading ? 'Hair β…' : hairMeta.quickLabel;
      this.btnBetaHairQuick.title = `StrandFluid 3D (Beta): ${hairMeta.toastLabel} — Click to cycle`;
      this.btnBetaHairQuick.classList.toggle('teal-active', st.betaHairMode !== 'off');
    }
    const rebindBtn = this.settingsBtns.get('slash_rebind');
    if (rebindBtn) {
      rebindBtn.textContent = st.awaitingSlashRebind
        ? 'Press any key...'
        : `Slash Key: ${st.slashKeyLabel} (Rebind)`;
      rebindBtn.classList.toggle('active', st.awaitingSlashRebind);
    }
    if (this.touchSpiderBtn) {
      this.touchSpiderBtn.classList.toggle('active', st.spiderMode);
    }
    if (this.touchBoardBtn) {
      this.touchBoardBtn.classList.toggle('teal-active', st.hoverboardActive);
    }
    if (this.touchSwordBtn) {
      this.touchSwordBtn.textContent = st.story.level < 2 ? 'Remote' : 'Blade';
      this.touchSwordBtn.classList.toggle('teal-active', st.swordEquipped);
    }
    if (this.touchHairBtn) {
      this.touchHairBtn.textContent = st.betaHairLoading ? 'Hair…' : hairMeta.touchLabel;
      this.touchHairBtn.classList.toggle('teal-active', st.betaHairMode !== 'off');
    }
    if (this.touchAuraBtn) {
      this.touchAuraBtn.textContent =
        st.auraMode === 'off' ? '✦ Aura' : `✦ ${st.auraMode[0].toUpperCase()}${st.auraMode.slice(1)}`;
      this.touchAuraBtn.classList.toggle('teal-active', st.auraMode !== 'off');
    }
    const tsBtn = this.settingsBtns.get('text_scale');
    if (tsBtn) tsBtn.textContent = `Text: ${this.textScale === 'large' ? 'Large' : 'Normal'}`;
    const pmBtn = this.settingsBtns.get('prompt_mode');
    if (pmBtn) {
      const lbl = st.promptOverride === 'auto' ? 'Auto' : st.promptOverride === 'gamepad' ? 'Gamepad' : 'Keyboard';
      pmBtn.textContent = `Prompts: ${lbl}`;
    }
    const musicBtn = this.settingsBtns.get('sys_music');
    if (musicBtn) {
      if (!st.audioRunning) {
        musicBtn.textContent = 'Sound Blocked — Click';
        musicBtn.classList.remove('active');
        musicBtn.classList.add('danger-active');
      } else if (st.musicOn) {
        musicBtn.textContent = 'Music: ON';
        musicBtn.classList.add('active');
        musicBtn.classList.remove('danger-active');
      } else {
        musicBtn.textContent = 'Music: OFF';
        musicBtn.classList.remove('active', 'danger-active');
      }
    }
    this.settingsBtns.get('sys_voice')?.classList.toggle('active', st.voiceOn);
    this.settingsBtns.get('sys_duck')?.classList.toggle('active', st.voiceDuck);
    this.settingsBtns.get('sys_auto')?.classList.toggle('active', st.autoAi);

    if (this.colabInput && document.activeElement !== this.colabInput && st.colabUrl && !this.colabInput.value) {
      this.colabInput.value = st.colabUrl;
    }

    if (this.storyCodexSummary) {
      this.storyCodexSummary.textContent = `Chapter ${s.chapterNumber}/${s.totalChapters}: ${s.chapterTitle} — ${s.chapterNarrative} | Objective: ${s.objectiveText} (${s.progressText})`;
    }

    const qEl = document.getElementById('quest_summary');
    if (qEl) {
      qEl.textContent = `Waystones: ${st.waystonesDiscovered}/${st.waystonesTotal} · Astral Shards: ${st.shardsFound}/${st.shardsTotal} · Monsters Slain: ${st.slainCount} · Level ${s.level} (${s.xp}/${s.xpToNext} XP)`;
    }

    this.renderDockPills(st);

    if (st.nearbyInteractLabel && this.activeDrawer === 'none') {
      this.interactPill.style.display = 'inline-flex';
      this.interactPill.textContent = `[E / Click] ${st.nearbyInteractLabel}`;
    } else {
      this.interactPill.style.display = 'none';
    }

    if (st.replyText) {
      this.replyBubble.style.display = 'block';
      this.replyTextEl.textContent = st.replyText;
    } else {
      this.replyBubble.style.display = 'none';
    }

    this.toastCard.textContent = st.toastText;
  }
}
