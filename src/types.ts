import type * as THREE from 'three';
import { assetUrl } from './assetUrl.ts';

export type ZoneId = 'loft' | 'rooftop' | 'street' | 'boulevard' | 'island' | 'dungeon';
export type VibeId = 'golden_lounge' | 'lofi_chill' | 'midnight_vibe' | 'studio_focus';
export type WeatherMode = 'auto' | 'rain' | 'storm' | 'snow' | 'clear';
export type WeatherKind = 'clear' | 'rain' | 'storm' | 'snow';
export type OutfitId = 'default' | 'knit' | 'studio';
export type FramingId = 'wide' | 'full_body' | 'portrait' | 'closeup';
export type InputMode = 'keyboard' | 'gamepad';
export type InputPromptOverride = 'auto' | 'keyboard' | 'gamepad';
export type TextScaleMode = 'normal' | 'large';
export type WalkStyleId = 'relaxed' | 'strut' | 'stealth';

export type NeedKey = 'energy' | 'focus' | 'cozy' | 'social';

export interface StoryLoreEntry {
  id: string;
  title: string;
  category: 'World' | 'Hero' | 'Bestiary';
  body: string;
}

export interface StoryHudSnapshot {
  chapterNumber: number;
  totalChapters: number;
  chapterTitle: string;
  chapterNarrative: string;
  objectiveText: string;
  progressText: string;
  targetLocationId: string;
  completed: boolean;
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  maxHp: number;
  resonance: number;
  unlockedSwords?: number;
  unlockedOrbs?: number;
  activeBanner: { badge: string; title: string; body: string } | null;
}

export interface NeedsState {
  energy: number;
  focus: number;
  cozy: number;
  social: number;
}

export interface IslandMeta {
  id: string;
  name: string;
  zone: ZoneId;
  spawn: [number, number, number];
  dockPoint: [number, number, number];
  accent: string;
  description: string;
}

export interface WaystoneState {
  id: string;
  name: string;
  position: [number, number, number];
  discovered: boolean;
  mesh?: THREE.Group;
}

export interface ShardState {
  id: string;
  position: [number, number, number];
  collected: boolean;
  mesh?: THREE.Mesh;
}

export interface ClickableObject {
  kind: string;
  label: string;
  mesh: THREE.Object3D;
}

export interface WallHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  maxTopY: number;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  climbable?: boolean;
  label?: string;
}

export interface WorldCollision {
  getGroundHeight(x: number, z: number, currentY: number): number;
  isOpenWater(x: number, z: number): boolean;
  raycastWall(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): WallHit | null;
  resolveHorizontal(x: number, y: number, z: number, radius: number): [number, number];
  getDistrictName(x: number, z: number, y: number): string;
}

export type MonsterArchetype = 'shadow_stalker' | 'tempest_wisp' | 'basalt_golem';

export interface MonsterHUDTarget {
  name: string;
  district: string;
  archetype: MonsterArchetype | 'boss';
  hp: number;
  maxHp: number;
  stateLabel: string;
  playerHp: number;
  playerMaxHp: number;
  slainCount: number;
}

export interface BuildCatalogItem {
  id: string;
  label: string;
  category: 'structure' | 'prop';
  footprintRadius: number;
  allowWater: boolean;
  costSparks: number;
}

export interface PlacedBuildRecord {
  uid: string;
  itemId: string;
  x: number;
  y: number;
  z: number;
  yawDeg: number;
}

export interface NpcState {
  name: string;
  role: string;
  perk: string;
  position: [number, number, number];
  group: THREE.Group;
  homeX: number;
  homeZ: number;
  phase: number;
  evacuating?: boolean;
}

export interface KaijuHudState {
  phase: 'calm' | 'warning' | 'active' | 'cleared';
  alertIntensity: number;
  kaijuName: string;
  district: string;
  hp: number;
  maxHp: number;
  evacuatedCount: number;
  evacTotal: number;
  defenderName: string;
  nextAlertSec: number;
  defeatedCount: number;
  bannerText: string;
}

export interface VibePresetMeta {
  id: VibeId;
  label: string;
  synergyShort: string;
  synergyFull: string;
  accentHex: string;
  stemFile: string;
}

export const VIBE_PRESETS: Record<VibeId, VibePresetMeta> = {
  golden_lounge: {
    id: 'golden_lounge',
    label: 'Golden',
    synergyShort: 'Solar',
    synergyFull: 'Solar Flare',
    accentHex: '#f8ad3d',
    stemFile: assetUrl('assets/audio/SW_Stem_GoldenLounge.wav'),
  },
  lofi_chill: {
    id: 'lofi_chill',
    label: 'Lo-Fi',
    synergyShort: 'Low-G',
    synergyFull: 'Low-G Groove',
    accentHex: '#6bdaf5',
    stemFile: assetUrl('assets/audio/SW_Stem_LofiChill.wav'),
  },
  midnight_vibe: {
    id: 'midnight_vibe',
    label: 'Midnight',
    synergyShort: 'Overdrive',
    synergyFull: 'Cyber Overdrive',
    accentHex: '#c270ff',
    stemFile: assetUrl('assets/audio/SW_Stem_MidnightVibe.wav'),
  },
  studio_focus: {
    id: 'studio_focus',
    label: 'Focus',
    synergyShort: 'Zen',
    synergyFull: 'Precision Zen',
    accentHex: '#7aebA3',
    stemFile: assetUrl('assets/audio/SW_Stem_StudioFocus.wav'),
  },
};

export const WORLD_LOCATIONS: IslandMeta[] = [
  {
    id: 'street',
    name: 'Harbor Plaza & Midtown Breach',
    zone: 'street',
    spawn: [0, 0.05, 4.5],
    dockPoint: [21, 0, 14],
    accent: '#ffb25c',
    description: 'Frontline harbor square beside Bean There Shelter and the Midtown Stalker Rift.',
  },
  {
    id: 'loft',
    name: 'Vanguard Safehouse (Fl.5)',
    zone: 'loft',
    spawn: [0, 12.82, 1.4],
    dockPoint: [24, 0, 14],
    accent: '#f8ad3d',
    description: 'Elevated Floor 5 Vanguard hideout overlooking the harbor skyline.',
  },
  {
    id: 'rooftop',
    name: 'Watchtower Rooftop',
    zone: 'rooftop',
    spawn: [0, 17.65, -0.5],
    dockPoint: [24, 0, 14],
    accent: '#82e09b',
    description: 'High overlook deck scanning the coastline, rifts, and outer sea wards.',
  },
  {
    id: 'boulevard',
    name: 'Sakura Coastal Ward',
    zone: 'boulevard',
    spawn: [26, 0.2, 14],
    dockPoint: [68, 0, 14],
    accent: '#ffa8c9',
    description: 'Waterfront Ward promenade defended from Tempest Wisps.',
  },
  {
    id: 'torii_island',
    name: 'Torii Sanctuary Ward',
    zone: 'island',
    spawn: [58, 0.45, -36],
    dockPoint: [54, 0, -28],
    accent: '#ff6e54',
    description: 'Sacred eastern island anchoring the outer barrier Torii Ward.',
  },
  {
    id: 'coral_atoll',
    name: 'Coral Atoll Ward',
    zone: 'island',
    spawn: [-38, 0.4, -44],
    dockPoint: [-30, 0, -38],
    accent: '#4be3d6',
    description: 'Southern turquoise lagoon housing a sunken Resonance Waystone.',
  },
  {
    id: 'windmill_isle',
    name: 'Windmill Meadow Ward',
    zone: 'island',
    spawn: [-60, 0.55, 14],
    dockPoint: [-50, 0, 10],
    accent: '#a2eb75',
    description: 'Western ridge outpost guarded by roaming Basalt Golems.',
  },
  {
    id: 'solstice_spire',
    name: 'Solstice Sky-Spire',
    zone: 'island',
    spawn: [18, 0.5, -72],
    dockPoint: [16, 0, -64],
    accent: '#8cb6ff',
    description: 'Crystal conduit spire encircled by a high-speed hover Sky-Rail.',
  },
  {
    id: 'dungeon',
    name: 'Obsidian Cavern Rift',
    zone: 'dungeon',
    spawn: [-30, 0.25, 44],
    dockPoint: [-20, 0, 38],
    accent: '#f04455',
    description: 'Volcanic master-rift arena guarded by the 1000-HP Obsidian Titan.',
  },
];

export type StoryCutsceneId =
  | 'ch1_alley'
  | 'ch2_sakura'
  | 'ch3_bay'
  | 'ch4_golems'
  | 'ch5_titan'
  | 'horde_clear'
  | 'unlock_katana'
  | 'unlock_dual_wield'
  | 'kaiju_victory'
  | 'mountain_snow';

export interface CombatMasteryHudState {
  tier: number;
  label: string;
  meterPct: number;
  unlockedSwords: number;
  unlockedOrbs: number;
  slashArtName: string;
  inSafeZone: boolean;
}

