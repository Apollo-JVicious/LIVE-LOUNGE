declare module '*/HairFluidSystem.js' {
  import type * as THREE from 'three';

  export type HairLodId = 'ultra' | 'high' | 'medium' | 'low';
  export type HairBodyType = 'female' | 'male' | 'anime_slim';

  export interface HairFluidParams {
    gravity: number;
    strandWeight: number;
    buoyancy: number;
    addedMass: number;
    fluidDrag: number;
    viscosity: number;
    damping: number;
    windX: number;
    windY: number;
    windZ: number;
    turbulence: number;
    vortex: number;
    stiffness: number;
    electrostatic: number;
    dielectric: number;
    capillary: number;
    clumping: number;
    frizz: number;
    widthScale: number;
  }

  export interface HairFluidMaterialConfig {
    rootColor: string;
    baseColor: string;
    tipColor: string;
    roughness: number;
    specStrength: number;
  }

  export interface HairFluidLightingConfig {
    keyDir?: THREE.Vector3;
    keyColor?: THREE.Color;
    fillDir?: THREE.Vector3;
    fillColor?: THREE.Color;
    rimDir?: THREE.Vector3;
    rimColor?: THREE.Color;
    ambientColor?: THREE.Color;
    ambientStrength?: number;
    animeCel?: number;
  }

  export interface HairFluidInteraction {
    active: boolean;
    point: THREE.Vector3;
    velocity: THREE.Vector3;
    radius: number;
  }

  export interface HairFluidVectorPoint {
    type: 'jet' | 'vortex' | 'charge';
    position: THREE.Vector3;
    direction: THREE.Vector3;
    strength: number;
    radius?: number;
  }

  export interface HairFluidStats {
    strands: number;
    totalStrands: number;
    guides: number;
    triangles: number;
    simMs: number;
  }

  export interface HairGroomData {
    manifest: Record<string, unknown>;
    numGuides: number;
    numStrands: number;
    segmentsPerStrand: number;
    guideRestRaw: Float32Array;
    guideNeighbors: Uint16Array;
    strandBindings: Uint16Array;
    strandWeights: Float32Array;
    guideRestTexture: THREE.DataTexture;
    strandDeltaTexture: THREE.DataTexture;
    strandTexWidth: number;
    strandTexHeight: number;
  }

  export class HairFluidSystem {
    root: THREE.Group;
    groom: HairGroomData | null;
    solver: unknown | null;
    strandMesh: THREE.Mesh | null;
    guideLineGeo: THREE.BufferGeometry | null;
    guideLineMesh: THREE.LineSegments | null;
    guideLineBuffer: Float32Array | null;
    colliderGroup: THREE.Group;
    lodId: HairLodId | string;
    bodyType: HairBodyType | string;
    showGuides: boolean;
    showColliders: boolean;
    lastStepMs: number;
    params: HairFluidParams;
    material: HairFluidMaterialConfig;
    lighting: HairFluidLightingConfig | null;
    vectorPoints: HairFluidVectorPoint[];

    constructor();
    addVectorPoint(vp: HairFluidVectorPoint): HairFluidVectorPoint;
    clearVectorPoints(): void;
    sampleFluidField(x: number, y: number, z: number, out: Float32Array | number[]): void;
    writeGuidePoints(outPositions: Float32Array): void;
    load(baseUrl: string, assetFetcher?: unknown): Promise<void>;
    setLighting(lighting: HairFluidLightingConfig): void;
    setBodyType(bodyType: HairBodyType | string): void;
    getGuideOverlayObject(): THREE.LineSegments | null;
    setShowGuides(visible: boolean): void;
    setShowColliders(visible: boolean): void;
    setViewMode(modeIndex: number): void;
    setLOD(lodId: HairLodId | string): void;
    applyMaterial(matConfig: Partial<HairFluidMaterialConfig>): void;
    resetSimulation(): void;
    update(
      dt: number,
      viewportWidth: number,
      viewportHeight: number,
      interaction?: HairFluidInteraction | null
    ): void;
    getStats(): HairFluidStats;
    disposeGroom(): void;
  }
}
