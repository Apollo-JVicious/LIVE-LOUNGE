import * as THREE from 'three';
import { assetUrl } from '../assetUrl.ts';
import { createRainAsphaltMaterial } from './shaders.ts';

export class WorldMaterials {
  private readonly loader = new THREE.TextureLoader();
  private readonly maxAniso: number;
  private readonly textures: THREE.Texture[] = [];
  private readonly materials: THREE.Material[] = [];

  public readonly asphalt: THREE.MeshStandardMaterial;
  public readonly brick: THREE.MeshStandardMaterial;
  public readonly cobblestone: THREE.MeshStandardMaterial;
  public readonly concrete: THREE.MeshStandardMaterial;
  public readonly coralSand: THREE.MeshStandardMaterial;
  public readonly islandGrass: THREE.MeshStandardMaterial;
  public readonly oakFloor: THREE.MeshStandardMaterial;
  public readonly teakDeck: THREE.MeshStandardMaterial;
  public readonly wallPlaster: THREE.MeshStandardMaterial;
  public readonly obsidianRock: THREE.MeshStandardMaterial;
  public readonly centerRug: THREE.MeshStandardMaterial;
  public readonly leafCanopy: THREE.MeshStandardMaterial;
  public readonly woodDark: THREE.MeshStandardMaterial;
  public readonly vermilion: THREE.MeshStandardMaterial;
  public readonly brass: THREE.MeshStandardMaterial;
  public readonly tealFabric: THREE.MeshStandardMaterial;
  public readonly warmTerracotta: THREE.MeshStandardMaterial;
  public readonly creamPillow: THREE.MeshStandardMaterial;
  public readonly loftGlass: THREE.MeshPhysicalMaterial;
  public readonly curbGranite: THREE.MeshStandardMaterial;
  public readonly darkMullion: THREE.MeshStandardMaterial;

  constructor(renderer: THREE.WebGLRenderer) {
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.asphalt = createRainAsphaltMaterial(
      this.tex('T_Asphalt_D.png', true, 12, 12),
      this.tex('T_Asphalt_N.png', false, 12, 12),
      this.tex('T_Asphalt_R.png', false, 12, 12),
      0.45
    );
    this.materials.push(this.asphalt);

    this.brick = this.makePbr({
      d: 'T_Brick_D.png',
      n: 'T_Brick_N.png',
      r: 'T_Brick_R.png',
      repeat: [3.2, 2.2],
      roughness: 0.92,
      normalScale: 0.62,
      tint: '#eadcd0',
      macroBreakup: true,
    });

    this.cobblestone = this.makePbr({
      d: 'T_Cobblestone_D.png',
      n: 'T_Cobblestone_N.png',
      r: 'T_Cobblestone_R.png',
      repeat: [10, 4.2],
      roughness: 0.92,
      normalScale: 0.48,
      tint: '#dbd0c3',
      macroBreakup: true,
    });

    this.concrete = this.makePbr({
      d: 'T_Concrete_D.png',
      n: 'T_Concrete_N.png',
      r: 'T_Concrete_R.png',
      repeat: [6, 6],
      roughness: 0.86,
      normalScale: 0.65,
      macroBreakup: true,
    });

    this.coralSand = this.makePbr({
      d: 'T_CoralSand_D.png',
      n: 'T_CoralSand_N.png',
      r: 'T_CoralSand_R.png',
      repeat: [5, 5],
      roughness: 0.88,
      normalScale: 0.7,
      macroBreakup: true,
    });

    this.islandGrass = this.makePbr({
      d: 'T_IslandGrass_D.png',
      n: 'T_IslandGrass_N.png',
      r: 'T_IslandGrass_R.png',
      repeat: [6, 6],
      roughness: 0.86,
      normalScale: 0.65,
      macroBreakup: true,
    });

    this.oakFloor = this.makePbr({
      d: 'T_OakFloor_D.png',
      n: 'T_OakFloor_N.png',
      r: 'T_OakFloor_R.png',
      repeat: [3.5, 3.0],
      roughness: 0.48,
      normalScale: 0.55,
      tint: '#e9cfb3',
    });

    this.teakDeck = this.makePbr({
      d: 'T_TeakDeck_D.png',
      n: 'T_TeakDeck_N.png',
      r: 'T_TeakDeck_R.png',
      repeat: [4, 2],
      roughness: 0.62,
      normalScale: 0.6,
      macroBreakup: true,
    });

    this.wallPlaster = this.makePbr({
      n: 'T_WallPlaster_N.png',
      repeat: [3, 2],
      roughness: 0.84,
      normalScale: 0.42,
      tint: '#e6dccf',
    });

    this.obsidianRock = this.makePbr({
      d: 'T_ObsidianRock_D.png',
      n: 'T_ObsidianRock_N.png',
      r: 'T_ObsidianRock_R.png',
      repeat: [6, 6],
      roughness: 0.52,
      metalness: 0.14,
      normalScale: 1.0,
      macroBreakup: true,
    });

    this.centerRug = this.makePbr({
      n: 'T_CenterRug_N.png',
      repeat: [2, 2],
      roughness: 0.92,
      normalScale: 0.5,
      tint: '#9c785c',
    });

    this.leafCanopy = this.makePbr({
      d: 'T_LeafCanopy_D.png',
      n: 'T_LeafCanopy_N.png',
      repeat: [2, 2],
      roughness: 0.72,
      normalScale: 0.55,
      tint: '#5ea155',
    });

    this.woodDark = this.std({ color: '#3b2416', roughness: 0.52, metalness: 0.05 });
    this.vermilion = this.std({ color: '#c43426', roughness: 0.46, metalness: 0.04 });
    this.brass = this.std({ color: '#c89140', roughness: 0.28, metalness: 0.85 });
    this.tealFabric = this.std({ color: '#1b474f', roughness: 0.88, metalness: 0.02 });
    this.warmTerracotta = this.std({ color: '#ad583e', roughness: 0.82, metalness: 0.02 });
    this.creamPillow = this.std({ color: '#eadcc7', roughness: 0.86, metalness: 0.02 });
    this.loftGlass = new THREE.MeshPhysicalMaterial({
      color: '#a8d0e6',
      transparent: true,
      opacity: 0.24,
      roughness: 0.08,
      metalness: 0.05,
      reflectivity: 0.85,
      depthWrite: false,
    });
    this.materials.push(this.loftGlass);

    this.curbGranite = this.makePbr({
      d: 'T_Concrete_D.png',
      n: 'T_Concrete_N.png',
      r: 'T_Concrete_R.png',
      repeat: [10, 1],
      roughness: 0.72,
      normalScale: 0.55,
      tint: '#b8bdc2',
    });
    this.darkMullion = this.std({ color: '#1f2329', roughness: 0.34, metalness: 0.78 });
  }

  public tex(file: string, srgb: boolean, rx = 1, ry = 1): THREE.Texture {
    const t = this.loader.load(assetUrl(`assets/textures/${file}`));
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = this.maxAniso;
    this.textures.push(t);
    return t;
  }

  public makePbr(opts: {
    d?: string;
    n?: string;
    r?: string;
    repeat?: [number, number];
    roughness?: number;
    metalness?: number;
    normalScale?: number;
    tint?: string;
    macroBreakup?: boolean;
  }): THREE.MeshStandardMaterial {
    const [rx, ry] = opts.repeat ?? [1, 1];
    const mat = new THREE.MeshStandardMaterial({
      color: opts.tint ? new THREE.Color(opts.tint) : new THREE.Color('#ffffff'),
      map: opts.d ? this.tex(opts.d, true, rx, ry) : undefined,
      normalMap: opts.n ? this.tex(opts.n, false, rx, ry) : undefined,
      normalScale: new THREE.Vector2(opts.normalScale ?? 0.75, opts.normalScale ?? 0.75),
      roughnessMap: opts.r ? this.tex(opts.r, false, rx, ry) : undefined,
      roughness: opts.roughness ?? 0.8,
      metalness: opts.metalness ?? 0.03,
    });

    if (opts.macroBreakup) {
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nvarying vec3 vWorldPosMacro;`)
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>\nvWorldPosMacro = (modelMatrix * vec4(transformed, 1.0)).xyz;`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vWorldPosMacro;
            float hashMacro(vec2 p) {
              p = fract(p * vec2(269.5, 183.3));
              p += dot(p, p + 19.7);
              return fract(p.x * p.y);
            }
            float noiseMacro(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(hashMacro(i), hashMacro(i + vec2(1.0, 0.0)), u.x),
                mix(hashMacro(i + vec2(0.0, 1.0)), hashMacro(i + vec2(1.0, 1.0)), u.x),
                u.y
              );
            }`
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            vec2 mCoord = vWorldPosMacro.xz * 0.08 + vec2(vWorldPosMacro.y * 0.05);
            float mNoise = noiseMacro(mCoord) * 0.65 + noiseMacro(mCoord * 2.13 + 7.1) * 0.35;
            diffuseColor.rgb *= mix(vec3(0.84, 0.86, 0.85), vec3(1.12, 1.08, 1.03), mNoise);`
          );
      };
      mat.customProgramCacheKey = () => 'kimuki_macro_breakup_v1';
    }

    this.materials.push(mat);
    return mat;
  }

  public std(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial(params);
    this.materials.push(m);
    return m;
  }

  private applyCanopyShading(
    mat: THREE.MeshStandardMaterial,
    kind: 'sakura' | 'foliage'
  ): THREE.MeshStandardMaterial {
    const shadeDark = kind === 'sakura' ? 'vec3(0.68, 0.54, 0.66)' : 'vec3(0.62, 0.72, 0.58)';
    const shadeLight = kind === 'sakura' ? 'vec3(1.14, 1.06, 1.08)' : 'vec3(1.18, 1.16, 0.88)';
    const rimBoost = kind === 'sakura' ? '0.14' : '0.09';

    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vCanopyLocal;
          varying vec3 vCanopyWorldNorm;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vCanopyLocal = position;
          vCanopyWorldNorm = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vCanopyLocal;
          varying vec3 vCanopyWorldNorm;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float lobeGrad = smoothstep(-0.85, 0.95, vCanopyLocal.y);
          float sunFacing = clamp(vCanopyWorldNorm.y * 0.5 + 0.5, 0.0, 1.0);
          diffuseColor.rgb *= mix(${shadeDark}, ${shadeLight}, lobeGrad * 0.64 + sunFacing * 0.36);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float canopyTopRim = smoothstep(0.35, 1.0, clamp(vCanopyWorldNorm.y * 0.5 + 0.5, 0.0, 1.0));
          totalEmissiveRadiance += diffuseColor.rgb * canopyTopRim * ${rimBoost};`
        );
    };
    mat.customProgramCacheKey = () => `kimuki_${kind}_canopy_v1`;
    return mat;
  }

  public makeSakuraMaterial(hexTint: string): THREE.MeshStandardMaterial {
    return this.applyCanopyShading(
      this.std({
        color: hexTint,
        roughness: 0.72,
        metalness: 0.02,
        emissive: new THREE.Color(hexTint).multiplyScalar(0.08),
      }),
      'sakura'
    );
  }

  public makeFoliageMaterial(hexTint: string): THREE.MeshStandardMaterial {
    return this.applyCanopyShading(
      this.std({
        color: hexTint,
        map: this.tex('T_LeafCanopy_D.png', true, 2, 2),
        normalMap: this.tex('T_LeafCanopy_N.png', false, 2, 2),
        normalScale: new THREE.Vector2(0.5, 0.5),
        roughness: 0.74,
        metalness: 0.02,
      }),
      'foliage'
    );
  }

  public createSignMaterial(text: string, bgHex: string, fgHex: string, glowHex?: string): THREE.MeshStandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = glowHex ?? fgHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

    ctx.fillStyle = fgHex;
    ctx.font = 'bold 56px Outfit, Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    this.textures.push(tex);

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(glowHex ?? '#ffffff'),
      emissiveIntensity: 1.15,
      roughness: 0.35,
    });
    this.materials.push(mat);
    return mat;
  }

  /**
   * Generates crisp minimalist framed harbor/sakura canvas artwork for the Floor 5 Loft.
   */
  public createArtworkMaterial(style: 'harbor_sun' | 'sakura_torii'): THREE.MeshStandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 384;
    const ctx = canvas.getContext('2d')!;

    // Cream gallery mat border
    ctx.fillStyle = '#f3ede0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const px = 42;
    const py = 36;
    const pw = canvas.width - px * 2;
    const ph = canvas.height - py * 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();

    if (style === 'harbor_sun') {
      const sky = ctx.createLinearGradient(0, py, 0, py + ph * 0.62);
      sky.addColorStop(0, '#2a4263');
      sky.addColorStop(0.58, '#b56e65');
      sky.addColorStop(1, '#f3bf88');
      ctx.fillStyle = sky;
      ctx.fillRect(px, py, pw, ph * 0.62);

      // Minimalist setting sun
      ctx.fillStyle = '#ffe1a8';
      ctx.beginPath();
      ctx.arc(px + pw * 0.62, py + ph * 0.42, 48, 0, Math.PI * 2);
      ctx.fill();

      // Distant headland silhouette
      ctx.fillStyle = '#22364d';
      ctx.beginPath();
      ctx.moveTo(px, py + ph * 0.62);
      ctx.lineTo(px + pw * 0.32, py + ph * 0.47);
      ctx.lineTo(px + pw * 0.64, py + ph * 0.57);
      ctx.lineTo(px + pw, py + ph * 0.51);
      ctx.lineTo(px + pw, py + ph * 0.62);
      ctx.closePath();
      ctx.fill();

      // Geometric coastal water bands
      const sea = ctx.createLinearGradient(0, py + ph * 0.62, 0, py + ph);
      sea.addColorStop(0, '#146978');
      sea.addColorStop(1, '#09263a');
      ctx.fillStyle = sea;
      ctx.fillRect(px, py + ph * 0.62, pw, ph * 0.38);

      // Sun shimmer & minimalist sailboat
      ctx.fillStyle = 'rgba(255, 226, 170, 0.55)';
      for (let i = 0; i < 6; i++) {
        const w = 78 - i * 10;
        ctx.fillRect(px + pw * 0.62 - w * 0.5, py + ph * 0.65 + i * 16, w, 4);
      }
      ctx.fillStyle = '#f8f0df';
      ctx.beginPath();
      ctx.moveTo(px + pw * 0.32, py + ph * 0.68);
      ctx.lineTo(px + pw * 0.32, py + ph * 0.45);
      ctx.lineTo(px + pw * 0.41, py + ph * 0.66);
      ctx.closePath();
      ctx.fill();
    } else {
      const sky = ctx.createLinearGradient(0, py, 0, py + ph);
      sky.addColorStop(0, '#202b4b');
      sky.addColorStop(0.65, '#8a6b8e');
      sky.addColorStop(1, '#f4b8c8');
      ctx.fillStyle = sky;
      ctx.fillRect(px, py, pw, ph);

      // Soft sakura crescent moon / sun halo
      ctx.fillStyle = '#ffe9f0';
      ctx.beginPath();
      ctx.arc(px + pw * 0.36, py + ph * 0.36, 42, 0, Math.PI * 2);
      ctx.fill();

      // Harbor horizon band
      ctx.fillStyle = '#123a4f';
      ctx.fillRect(px, py + ph * 0.68, pw, ph * 0.32);

      // Minimalist vermilion Torii silhouette
      ctx.fillStyle = '#c43a2b';
      ctx.fillRect(px + pw * 0.54, py + ph * 0.44, 12, ph * 0.30);
      ctx.fillRect(px + pw * 0.72, py + ph * 0.44, 12, ph * 0.30);
      ctx.fillRect(px + pw * 0.48, py + ph * 0.42, pw * 0.34, 10);
      ctx.fillRect(px + pw * 0.51, py + ph * 0.51, pw * 0.28, 7);

      // Soft pink blossom arc
      ctx.fillStyle = 'rgba(255, 200, 222, 0.85)';
      for (const [cx, cy, r] of [
        [0.14, 0.24, 34],
        [0.24, 0.18, 28],
        [0.10, 0.36, 22],
      ]) {
        ctx.beginPath();
        ctx.arc(px + pw * cx, py + ph * cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Subtle inner mat shadow line
    ctx.strokeStyle = 'rgba(40, 32, 24, 0.22)';
    ctx.lineWidth = 3;
    ctx.strokeRect(px, py, pw, ph);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAniso;
    this.textures.push(tex);

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.62,
      metalness: 0.02,
    });
    this.materials.push(mat);
    return mat;
  }

  /**
   * Soft radial glow texture for sunlit loft dust motes.
   */
  public createSoftParticleTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 244, 210, 1.0)');
    grad.addColorStop(0.4, 'rgba(255, 226, 160, 0.65)');
    grad.addColorStop(1, 'rgba(255, 210, 120, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tex);
    return tex;
  }

  public dispose(): void {
    for (const t of this.textures) t.dispose();
    for (const m of this.materials) m.dispose();
  }
}
