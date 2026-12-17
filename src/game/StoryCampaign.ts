import {saveKey} from '../ui/TitleMenu.ts';
import * as THREE from 'three';
import type { MonsterArchetype, StoryHudSnapshot, StoryLoreEntry } from '../types.ts';

const SAVE_STORAGE_KEY = 'kimuki_harbor_ward_save_v1';

interface SavedStoryState {
  chapterIndex: number;
  xp: number;
  level: number;
  completed: boolean;
  killsByArch: Record<string, number>;
  discoveredWaystones: string[];
  shardsCollected: number;
}

interface ChapterDef {
  id: string;
  number: number;
  title: string;
  narrative: string;
  targetLocationId: string;
  beaconPos: [number, number, number];
  rewardXp: number;
  rewardSparks: number;
  describeObjective: (s: SavedStoryState) => { text: string; progress: string };
  isComplete: (s: SavedStoryState) => boolean;
}

const OUTER_WAYSTONES = new Set(['ws_torii', 'ws_coral', 'ws_windmill', 'ws_spire']);

export const LORE_ENTRIES: StoryLoreEntry[] = [
  {
    id: 'lore_harbor',
    title: 'Aurelia Harbor & The Six Wards',
    category: 'World',
    body: 'Once a bustling sea-cliff trading port, Aurelia Harbor is anchored by six harmonic Waystones built into its seawalls and surrounding isles. When an unnatural resonance storm fractured the Cavern Spire, tear-rifts opened across Midtown Alley and Sakura Boulevard.',
  },
  {
    id: 'lore_kimuki',
    title: 'Kimuki & The Resonance Blade',
    category: 'Hero',
    body: 'Wielding a telekinetic astral katana attuned to the Ward grid, Kimuki fights to re-sync every Waystone before the breaches consume the coast. The blade orbits freely in combat, discharging static arcs into nearby hostiles and charging Spirit Resonance with every strike.',
  },
  {
    id: 'lore_stalker',
    title: 'Midtown Breach · Shadow Stalkers',
    category: 'Bestiary',
    body: 'Agile quadrupedal rift-prowlers drawn to dense brick alleys where Ward coverage is thinnest. They lunge in packs from dark recesses behind Bean There Shelter, overwhelming defenders who stand still.',
  },
  {
    id: 'lore_wisp',
    title: 'Coastal Drain · Tempest Wisps',
    category: 'Bestiary',
    body: 'Suspended crystalline conduits that orbit fallen Ward conduits and siphon harmonic energy along the waterfront. Their airborne storm bolts can be reflected straight back with Gale Wind Walls.',
  },
  {
    id: 'lore_golem',
    title: 'Crater Vanguard · Basalt Golems',
    category: 'Bestiary',
    body: 'Volcanic monolith constructs forged deep inside the fractured sea cave. Deployed to North Park and Cavern Approach to seal off the Obsidian Cavern before the Titan finishes awakening.',
  },
  {
    id: 'lore_titan',
    title: 'Heart of the Rift · Obsidian Titan',
    category: 'Bestiary',
    body: 'A towering magma-cored colossus bound in twin counter-rotating runic rings. Until the Titan is shattered inside Obsidian Cavern, the harbor rifts continue spilling monsters into every ward.',
  },
];

const CHAPTERS: ChapterDef[] = [
  {
    id: 'ch1_alley',
    number: 1,
    title: 'Breach in Midtown Alley',
    narrative:
      'Shadow Stalkers tore through the Midtown Alley rift beside Bean There Shelter. Clear their ambush to stabilize Downtown Plaza!',
    targetLocationId: 'street',
    beaconPos: [-8.8, 0.1, 6.5],
    rewardXp: 120,
    rewardSparks: 100,
    describeObjective: (s) => {
      const n = Math.min(2, s.killsByArch.shadow_stalker ?? 0);
      return { text: 'Defeat Shadow Stalkers in Midtown Alley', progress: `${n}/2` };
    },
    isComplete: (s) => (s.killsByArch.shadow_stalker ?? 0) >= 2,
  },
  {
    id: 'ch2_sakura',
    number: 2,
    title: 'The Shattered Coastline',
    narrative:
      'Spark traced a massive Ward drain east along Sakura Coastal Boulevard. Reclaim the Sakura Waystone and drive out the Tempest Wisps!',
    targetLocationId: 'boulevard',
    beaconPos: [41.0, 0.2, 14.0],
    rewardXp: 165,
    rewardSparks: 140,
    describeObjective: (s) => {
      const ws = s.discoveredWaystones.includes('ws_sakura') ? 1 : 0;
      const wisps = Math.min(2, s.killsByArch.tempest_wisp ?? 0);
      return {
        text: 'Sync Sakura Waystone & banish Wisps',
        progress: `Ward ${ws}/1 · Wisps ${wisps}/2`,
      };
    },
    isComplete: (s) =>
      s.discoveredWaystones.includes('ws_sakura') && (s.killsByArch.tempest_wisp ?? 0) >= 2,
  },
  {
    id: 'ch3_bay',
    number: 3,
    title: 'Echoes Across the Bay',
    narrative:
      'Rocco prepped the harbor sailboat at Sakura Pier. Sail across the bay to re-sync 2 Outer Island Waystones and recover 3 Astral Shards.',
    targetLocationId: 'torii_island',
    beaconPos: [58.0, 0.5, -35.0],
    rewardXp: 215,
    rewardSparks: 200,
    describeObjective: (s) => {
      const outer = Math.min(
        2,
        s.discoveredWaystones.filter((id) => OUTER_WAYSTONES.has(id)).length
      );
      const sh = Math.min(3, s.shardsCollected);
      return {
        text: 'Sync 2 Outer Waystones & gather Shards',
        progress: `Wards ${outer}/2 · Shards ${sh}/3`,
      };
    },
    isComplete: (s) =>
      s.discoveredWaystones.filter((id) => OUTER_WAYSTONES.has(id)).length >= 2 &&
      s.shardsCollected >= 3,
  },
  {
    id: 'ch4_golems',
    number: 4,
    title: 'Crush the Vanguard',
    narrative:
      'Heavily armored Basalt Golems rose around North Park and the Cavern Approach to bar entry to the boss rift. Shatter their vanguard!',
    targetLocationId: 'street',
    beaconPos: [18.0, 0.15, -11.5],
    rewardXp: 260,
    rewardSparks: 250,
    describeObjective: (s) => {
      const n = Math.min(2, s.killsByArch.basalt_golem ?? 0);
      return { text: 'Defeat Basalt Golems guarding the coast', progress: `${n}/2` };
    },
    isComplete: (s) => (s.killsByArch.basalt_golem ?? 0) >= 2,
  },
  {
    id: 'ch5_titan',
    number: 5,
    title: 'Heart of the Rift',
    narrative:
      'All harmonic Wards are aligned. Storm Obsidian Cavern and shatter the Obsidian Titan to seal Aurelia Harbor!',
    targetLocationId: 'dungeon',
    beaconPos: [-32.0, 0.3, 52.0],
    rewardXp: 380,
    rewardSparks: 500,
    describeObjective: (s) => {
      const n = Math.min(1, s.killsByArch.boss ?? 0);
      return { text: 'Defeat the Obsidian Titan in Obsidian Cavern', progress: `${n}/1` };
    },
    isComplete: (s) => (s.killsByArch.boss ?? 0) >= 1,
  },
];

export type UnlockMilestoneId = 'katana' | 'dual_wield' | 'tri_blade';

const LEVEL_XP_CURVE = [220, 330, 450, 580, 720, 880, 1050] as const;

export function getUnlockedSwordsForLevel(level: number): number {
  if (level >= 8) return 3;
  if (level >= 5) return 2;
  return 1;
}

export function getSwordCountForLevel(level: number): number {
  return getUnlockedSwordsForLevel(level);
}

export function getUnlockMilestonesBetween(prevLevel: number, nextLevel: number): UnlockMilestoneId[] {
  const crossed: UnlockMilestoneId[] = [];
  if (prevLevel < 2 && nextLevel >= 2) crossed.push('katana');
  if (prevLevel < 5 && nextLevel >= 5) crossed.push('dual_wield');
  if (prevLevel < 8 && nextLevel >= 8) crossed.push('tri_blade');
  return crossed;
}

export function getGravityOrbCountForLevel(_level: number): number {
  return 0;
}

export function getWeaponArtForLevel(level: number): { tier: 1 | 2 | 3; label: string; unlockSummary: string } {
  if (level >= 8) {
    return { tier: 3, label: 'Tri-Blade Sovereign', unlockSummary: '3⚔ MAX · Tri-Echo Crescents & Sovereign Surge' };
  }
  if (level >= 5) {
    return { tier: 3, label: 'Dual-Wield Earned', unlockSummary: '2⚔ Twin Astral Katanas Unlocked!' };
  }
  if (level >= 4) {
    return { tier: 2, label: 'Resonance Overdrive', unlockSummary: '+20% Crit & Finisher Power Unlocked!' };
  }
  if (level >= 3) {
    return { tier: 2, label: 'Astral Wave Mastery', unlockSummary: '+15% Slash Reach & Faster Spirit Gain!' };
  }
  if (level >= 2) {
    return { tier: 2, label: 'Astral Katana', unlockSummary: '1⚔ Astral Katana + Double Slash Unlocked!' };
  }
  return { tier: 1, label: 'Psychic Remote', unlockSummary: '1📱 Starter Remote + Static Auto-Defense' };
}

export interface StoryCallbacks {
  onReward: (sparks: number, msg: string) => void;
  onChapterCleared?: (chapterNumber: number, chapterId: string) => void;
  onUnlockMilestone?: (milestone: UnlockMilestoneId, level: number) => void;
  onLevelUp: (
    level: number,
    maxHp: number,
    damageMultiplier: number,
    unlockedSwords: number,
    unlockedOrbs: number
  ) => void;
}

interface RiftPortalVisual {
  group: THREE.Group;
  ringOuter: THREE.Mesh;
  ringInner: THREE.Mesh;
  coreDisc: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  phase: number;
}

export class StoryCampaign {
  public resonance = 40;
  public readonly maxResonance = 100;
  public onUnlockMilestone?: (milestone: UnlockMilestoneId, level: number) => void;
  public lastUnlockedMilestone: UnlockMilestoneId | null = null;

  private state: SavedStoryState;
  private activeBanner: { badge: string; title: string; body: string } | null = null;
  private bannerTtl = 0;

  private readonly portals: RiftPortalVisual[] = [];
  private readonly beaconGroup = new THREE.Group();
  private readonly beaconBeam: THREE.Mesh;
  private readonly beaconDiamond: THREE.Mesh;
  private readonly beaconRing: THREE.Mesh;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly cb: StoryCallbacks
  ) {
    this.state = this.loadState();

    // 1. Build 3 Swirling Rift Breach Portals across Aurelia Harbor
    for (const [idx, [px, py, pz, scale]] of (
      [
        [-9.6, 1.85, 11.2, 1.05], // Midtown Alley Breach
        [54.0, 2.0, 14.0, 1.15], // Sakura Pier Breach
        [-32.0, 3.8, 57.5, 1.9], // Obsidian Cavern Master Rift
      ] as Array<[number, number, number, number]>
    ).entries()) {
      const portal = this.createRiftPortal(px, py, pz, scale, idx * 1.3);
      this.scene.add(portal.group);
      this.portals.push(portal);
    }

    // 2. Build 3D Objective Guidance Beacon (pillar + diamond chevron)
    this.beaconBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.42, 22, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: '#5cf2e2',
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.beaconBeam.position.y = 11.0;

    this.beaconDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.44, 0),
      new THREE.MeshBasicMaterial({
        color: '#ffd978',
        transparent: true,
        opacity: 0.92,
      })
    );
    this.beaconDiamond.position.y = 2.6;

    this.beaconRing = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.86, 24),
      new THREE.MeshBasicMaterial({
        color: '#6df5ff',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.beaconRing.rotation.x = -Math.PI / 2;
    this.beaconRing.position.y = 0.08;

    this.beaconGroup.add(this.beaconBeam, this.beaconDiamond, this.beaconRing);
    this.scene.add(this.beaconGroup);
    this.syncBeaconTarget();

    // Opening chapter briefing banner
    const ch = this.getCurrentChapter();
    if (this.state.completed) {
      this.showBanner(
        'AURELIA HARBOR · DEFENDED',
        'Harbor Ward Legend',
        'All Rift Breaches sealed! Sail the outer islands, hunt stray monsters, or rematch the Obsidian Titan anytime.'
      );
    } else {
      this.showBanner(`CHAPTER ${ch.number} / ${CHAPTERS.length}`, ch.title, ch.narrative);
    }
  }

  private createRiftPortal(x: number, y: number, z: number, scale: number, phase: number): RiftPortalVisual {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.scale.setScalar(scale);

    const coreMat = new THREE.MeshBasicMaterial({
      color: '#a82bff',
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreDisc = new THREE.Mesh(new THREE.CircleGeometry(1.15, 24), coreMat);

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ff4976',
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(1.26, 0.06, 8, 28), ringMat);
    const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.045, 8, 24), ringMat);
    ringInner.rotation.y = Math.PI / 4;

    group.add(coreDisc, ringOuter, ringInner);
    return { group, ringOuter, ringInner, coreDisc, coreMat, ringMat, phase };
  }

  private defaultState(): SavedStoryState {
    return {
      chapterIndex: 0,
      xp: 0,
      level: 1,
      completed: false,
      killsByArch: {},
      discoveredWaystones: ['ws_harbor'],
      shardsCollected: 0,
    };
  }

  private loadState(): SavedStoryState {
    try {
      const raw = localStorage.getItem(saveKey(SAVE_STORAGE_KEY));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedStoryState>;
        if (typeof parsed.chapterIndex === 'number' && typeof parsed.level === 'number') {
          return {
            chapterIndex: Math.max(0, Math.min(CHAPTERS.length - 1, parsed.chapterIndex)),
            xp: Math.max(0, parsed.xp ?? 0),
            level: Math.max(1, parsed.level ?? 1),
            completed: Boolean(parsed.completed),
            killsByArch: { ...(parsed.killsByArch ?? {}) },
            discoveredWaystones: Array.isArray(parsed.discoveredWaystones)
              ? parsed.discoveredWaystones
              : ['ws_harbor'],
            shardsCollected: Math.max(0, parsed.shardsCollected ?? 0),
          };
        }
      }
    } catch {
      // ignore invalid saved state
    }
    return this.defaultState();
  }

  private saveState(): void {
    try {
      localStorage.setItem(saveKey(SAVE_STORAGE_KEY), JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
  }

  public get level(): number {
    return this.state.level;
  }

  public get xp(): number {
    return this.state.xp;
  }

  public get xpToNext(): number {
    const idx = Math.max(0, this.state.level - 1);
    if (idx < LEVEL_XP_CURVE.length) return LEVEL_XP_CURVE[idx];
    return 1050 + (idx - (LEVEL_XP_CURVE.length - 1)) * 220;
  }

  public get maxHp(): number {
    return 100 + (this.state.level - 1) * 15;
  }

  public get damageMultiplier(): number {
    return 1 + Math.min(this.state.level - 1, 15) * 0.14;
  }

  public get unlockedSwords(): number {
    return getSwordCountForLevel(this.state.level);
  }

  public get unlockedOrbs(): number {
    return getGravityOrbCountForLevel(this.state.level);
  }

  public get completed(): boolean {
    return this.state.completed;
  }

  public getCurrentChapter(): ChapterDef {
    return CHAPTERS[Math.max(0, Math.min(CHAPTERS.length - 1, this.state.chapterIndex))];
  }

  public getActiveTargetLocationId(): string {
    return this.state.completed ? 'dungeon' : this.getCurrentChapter().targetLocationId;
  }

  public getActiveBeaconPosition(): THREE.Vector3 {
    const ch = this.getCurrentChapter();
    return new THREE.Vector3(...ch.beaconPos);
  }

  public dismissBanner(): void {
    this.activeBanner = null;
    this.bannerTtl = 0;
  }

  private showBanner(badge: string, title: string, body: string, duration = 9.0): void {
    this.activeBanner = { badge, title, body };
    this.bannerTtl = duration;
  }

  public resetProgress(): void {
    this.state = this.defaultState();
    this.resonance = 40;
    this.lastUnlockedMilestone = null;
    this.saveState();
    this.syncBeaconTarget();
    this.cb.onLevelUp(
      this.state.level,
      this.maxHp,
      this.damageMultiplier,
      this.unlockedSwords,
      this.unlockedOrbs
    );
    const ch = this.getCurrentChapter();
    this.showBanner(`CHAPTER ${ch.number} / ${CHAPTERS.length}`, ch.title, ch.narrative);
  }

  public addResonance(amount: number): void {
    this.resonance = Math.max(0, Math.min(this.maxResonance, this.resonance + amount));
  }

  public consumeResonance(cost: number): boolean {
    if (this.resonance < cost) return false;
    this.resonance -= cost;
    return true;
  }

  public addXp(amount: number): number {
    const prevLevel = this.state.level;
    let gainedLevels = 0;
    this.state.xp += amount;
    while (this.state.xp >= this.xpToNext) {
      this.state.xp -= this.xpToNext;
      this.state.level += 1;
      gainedLevels += 1;
    }
    if (gainedLevels > 0) {
      this.cb.onLevelUp(
        this.state.level,
        this.maxHp,
        this.damageMultiplier,
        this.unlockedSwords,
        this.unlockedOrbs
      );
      const milestones = getUnlockMilestonesBetween(prevLevel, this.state.level);
      for (const milestone of milestones) {
        this.lastUnlockedMilestone = milestone;
        this.cb.onUnlockMilestone?.(milestone, this.state.level);
        if (this.onUnlockMilestone && this.onUnlockMilestone !== this.cb.onUnlockMilestone) {
          this.onUnlockMilestone(milestone, this.state.level);
        }
      }
    }
    this.saveState();
    return gainedLevels;
  }

  public recordKill(arch: MonsterArchetype | 'boss', _name: string): number {
    this.state.killsByArch[arch] = (this.state.killsByArch[arch] ?? 0) + 1;
    const xpGain =
      arch === 'boss' ? 260 : arch === 'basalt_golem' ? 90 : arch === 'tempest_wisp' ? 55 : 50;
    this.addXp(xpGain);
    this.checkChapterAdvance();
    return xpGain;
  }

  public recordWaystone(wsId: string, _name: string): void {
    if (!this.state.discoveredWaystones.includes(wsId)) {
      this.state.discoveredWaystones.push(wsId);
      this.addXp(55);
    }
    this.checkChapterAdvance();
  }

  public recordShard(totalCollected: number): void {
    if (totalCollected > this.state.shardsCollected) {
      this.state.shardsCollected = totalCollected;
      this.addXp(35);
    }
    this.checkChapterAdvance();
  }

  public checkChapterAdvance(): void {
    if (this.state.completed) {
      this.saveState();
      return;
    }
    let ch = this.getCurrentChapter();
    let lastCleared: ChapterDef | null = null;
    while (!this.state.completed && ch.isComplete(this.state)) {
      lastCleared = ch;
      this.cb.onReward(
        ch.rewardSparks,
        `Chapter ${ch.number} Clear: ${ch.title}! +${ch.rewardXp} XP · +${ch.rewardSparks}✦`
      );
      this.addXp(ch.rewardXp);
      if (this.state.chapterIndex + 1 < CHAPTERS.length) {
        this.state.chapterIndex += 1;
        ch = this.getCurrentChapter();
        this.showBanner(`CHAPTER ${ch.number} / ${CHAPTERS.length}`, ch.title, ch.narrative, 10.0);
      } else {
        this.state.completed = true;
        this.showBanner(
          'AURELIA HARBOR · SAVED',
          'The Rift Sealed!',
          'You shattered the Obsidian Titan and restored the Six Wards! Explore freely or rematch the Titan anytime.',
          11.0
        );
      }
      this.syncBeaconTarget();
    }
    if (lastCleared) {
      this.cb.onChapterCleared?.(lastCleared.number, lastCleared.id);
    }
    this.saveState();
  }

  private syncBeaconTarget(): void {
    if (this.state.completed) {
      this.beaconGroup.visible = false;
      return;
    }
    const ch = this.getCurrentChapter();
    this.beaconGroup.position.set(ch.beaconPos[0], ch.beaconPos[1], ch.beaconPos[2]);
    this.beaconGroup.visible = true;
  }

  public getHudSnapshot(hp: number): StoryHudSnapshot {
    const ch = this.getCurrentChapter();
    const obj = this.state.completed
      ? {
          text: 'All Wards Restored · Free-Roam & Titan Rematch',
          progress: 'COMPLETE',
        }
      : ch.describeObjective(this.state);

    return {
      chapterNumber: ch.number,
      totalChapters: CHAPTERS.length,
      chapterTitle: this.state.completed ? 'Aurelia Harbor Defended' : ch.title,
      chapterNarrative: this.state.completed
        ? 'The Six Wards shine across Aurelia Bay. Keep honing your Resonance combos, building coastal defenses, or rematch the Obsidian Titan.'
        : ch.narrative,
      objectiveText: obj.text,
      progressText: obj.progress,
      targetLocationId: this.getActiveTargetLocationId(),
      completed: this.state.completed,
      level: this.state.level,
      xp: this.state.xp,
      xpToNext: this.xpToNext,
      hp: Math.round(hp),
      maxHp: this.maxHp,
      resonance: Math.round(this.resonance),
      unlockedSwords: this.unlockedSwords,
      unlockedOrbs: this.unlockedOrbs,
      activeBanner: this.activeBanner,
    };
  }

  public getNpcDialogue(npcName: string): { line: string; healAmount: number } {
    const chNum = this.state.completed ? 6 : this.getCurrentChapter().number;
    switch (npcName) {
      case 'Mira':
        return {
          line:
            chNum <= 1
              ? 'Mira: Stalkers poured out behind Bean There Shelter! Take this Vanguard Tonic — clear 2 Stalkers in Midtown Alley!'
              : chNum >= 6
                ? 'Mira: Hot espresso and clear skies! The shelter is safe thanks to your blade, Kimuki.'
                : 'Mira: Rest a second between skirmishes — here is a fresh Ward Tonic to patch you up!',
          healAmount: 25,
        };
      case 'Spark':
        return {
          line:
            chNum <= 2
              ? 'Spark: My Ward relay reads a massive drain east on Sakura Boulevard! Tempest Wisps are tapping the Sakura Waystone.'
              : 'Spark: Your Resonance Blade is throwing real ground arcs now — hit foes up close for passive lightning ticks!',
          healAmount: 0,
        };
      case 'Rocco':
        return {
          line:
            chNum === 3
              ? 'Rocco: Hull is patched and ready at Sakura Pier (press M)! Sync two Outer Island Waystones across the bay!'
              : 'Rocco: Watch the swell out past Torii Sanctuary — you can Wind-Dash straight onto the dock anytime.',
          healAmount: 0,
        };
      case 'Ivy':
        return {
          line:
            chNum === 4
              ? 'Ivy: Earth tremors cracked North Park! Basalt Golems are blocking every path toward the volcanic cavern.'
              : 'Ivy: Since the storm hit, even the sakura groves echo whenever a Ward stone turns back online.',
          healAmount: 0,
        };
      case 'Theo':
        return {
          line:
            'Theo: Six ancient Waystones shield Aurelia Harbor. Keep clearing breaches and check the Story Codex whenever you want the full chronicle!',
          healAmount: 0,
        };
      case 'June':
      default:
        return {
          line:
            chNum >= 5
              ? 'June: All outer Wards are humming! Head southwest into Obsidian Cavern and shatter the Obsidian Titan!'
              : 'June: Scouts spotted crimson rifts cracking open near the alleys. Keep dodging and chain 3-hit Gale combos!',
          healAmount: 0,
        };
    }
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3): void {
    // Passive Spirit Resonance regen when outdoors (boosted at Lv.3 Astral Wave Mastery)
    if (playerPos.y < 10.0 && this.resonance < this.maxResonance) {
      const passiveRate = this.state.level >= 3 ? 2.9 : 2.2;
      this.resonance = Math.min(this.maxResonance, this.resonance + passiveRate * dt);
    }

    if (this.bannerTtl > 0) {
      this.bannerTtl -= dt;
      if (this.bannerTtl <= 0) {
        this.activeBanner = null;
      }
    }

    // Animate swirling Rift Portals (seal into pale cyan wards once campaign completes)
    for (const p of this.portals) {
      p.ringOuter.rotation.z = elapsed * 1.45 + p.phase;
      p.ringOuter.rotation.x = Math.sin(elapsed * 0.8 + p.phase) * 0.28;
      p.ringInner.rotation.z = -elapsed * 2.1 - p.phase;
      p.ringInner.rotation.y = Math.cos(elapsed * 0.9 + p.phase) * 0.45;
      const pulse = 1 + Math.sin(elapsed * 3.2 + p.phase) * 0.08;
      p.coreDisc.scale.setScalar(pulse);
      if (this.state.completed) {
        p.coreMat.color.set('#3ce8ff');
        p.coreMat.opacity = 0.14;
        p.ringMat.color.set('#6df7eb');
        p.ringMat.opacity = 0.25;
      } else {
        p.coreMat.color.set('#a82bff');
        p.coreMat.opacity = 0.46;
        p.ringMat.color.set('#ff4976');
        p.ringMat.opacity = 0.85;
      }
    }

    // Objective Beacon pulse & auto-hide when standing right on top of objective
    if (!this.state.completed) {
      const dist = Math.hypot(
        playerPos.x - this.beaconGroup.position.x,
        playerPos.z - this.beaconGroup.position.z
      );
      this.beaconGroup.visible = dist > 3.5;
      this.beaconDiamond.rotation.y = elapsed * 2.1;
      this.beaconDiamond.position.y = 2.6 + Math.sin(elapsed * 2.8) * 0.24;
      const s = 1 + Math.sin(elapsed * 3.5) * 0.16;
      this.beaconRing.scale.setScalar(s);
    } else {
      this.beaconGroup.visible = false;
    }
  }
}
