import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { VibeId } from '../types.ts';
import { createSkyDomeMaterial } from './shaders.ts';

interface VibeLightingConfig {
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  sunColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  fogColor: THREE.Color;
  fogDensity: number;
  oceanDeep: THREE.Color;
  oceanShallow: THREE.Color;
  starIntensity: number;
  bloomStrength: number;
  exposure: number;
}

const CONFIGS: Record<VibeId, VibeLightingConfig> = {
  golden_lounge: {
    skyTop: new THREE.Color('#273b61'),
    skyMid: new THREE.Color('#966669'),
    skyHorizon: new THREE.Color('#f7bc85'),
    sunColor: new THREE.Color('#ffdba4'),
    sunDir: new THREE.Vector3(0.58, 0.30, -0.76).normalize(),
    sunIntensity: 2.8,
    hemiSky: new THREE.Color('#ffd3a8'),
    hemiGround: new THREE.Color('#2c2432'),
    hemiIntensity: 0.95,
    fogColor: new THREE.Color('#c89377'),
    fogDensity: 0.0024,
    oceanDeep: new THREE.Color('#09273b'),
    oceanShallow: new THREE.Color('#136a76'),
    starIntensity: 0.0,
    bloomStrength: 0.36,
    exposure: 1.05,
  },
  lofi_chill: {
    skyTop: new THREE.Color('#1a2b4c'),
    skyMid: new THREE.Color('#4a5480'),
    skyHorizon: new THREE.Color('#d28996'),
    sunColor: new THREE.Color('#ffc2d4'),
    sunDir: new THREE.Vector3(-0.45, 0.25, -0.86).normalize(),
    sunIntensity: 2.2,
    hemiSky: new THREE.Color('#b6c5ff'),
    hemiGround: new THREE.Color('#221f35'),
    hemiIntensity: 0.9,
    fogColor: new THREE.Color('#776887'),
    fogDensity: 0.0028,
    oceanDeep: new THREE.Color('#081e36'),
    oceanShallow: new THREE.Color('#145a78'),
    starIntensity: 0.35,
    bloomStrength: 0.44,
    exposure: 1.0,
  },
  midnight_vibe: {
    skyTop: new THREE.Color('#070b18'),
    skyMid: new THREE.Color('#181938'),
    skyHorizon: new THREE.Color('#3b2259'),
    sunColor: new THREE.Color('#9fb7ff'),
    sunDir: new THREE.Vector3(0.42, 0.48, -0.77).normalize(),
    sunIntensity: 1.65,
    hemiSky: new THREE.Color('#7483d4'),
    hemiGround: new THREE.Color('#151226'),
    hemiIntensity: 0.85,
    fogColor: new THREE.Color('#1b1633'),
    fogDensity: 0.0032,
    oceanDeep: new THREE.Color('#040d1f'),
    oceanShallow: new THREE.Color('#113b5c'),
    starIntensity: 1.0,
    bloomStrength: 0.44,
    exposure: 1.05,
  },
  studio_focus: {
    skyTop: new THREE.Color('#2c588e'),
    skyMid: new THREE.Color('#6b97be'),
    skyHorizon: new THREE.Color('#c8dff0'),
    sunColor: new THREE.Color('#fff5e4'),
    sunDir: new THREE.Vector3(0.45, 0.65, -0.61).normalize(),
    sunIntensity: 2.95,
    hemiSky: new THREE.Color('#d6ebff'),
    hemiGround: new THREE.Color('#383a42'),
    hemiIntensity: 1.05,
    fogColor: new THREE.Color('#9dbad2'),
    fogDensity: 0.0018,
    oceanDeep: new THREE.Color('#093657'),
    oceanShallow: new THREE.Color('#1b8696'),
    starIntensity: 0.0,
    bloomStrength: 0.28,
    exposure: 1.02,
  },
};

export class LightingVibesController {
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMat: THREE.ShaderMaterial;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;
  public readonly composer: EffectComposer;
  public readonly bloomPass: UnrealBloomPass;
  public inCloseup = false;
  public readonly stylePass: ShaderPass;
  public animeStyle = false;
  public redAlertAmount = 0;
  private weatherRain = 0;
  private weatherSnow = 0;
  private weatherStorm = 0;
  private weatherLightning = 0;
  private impactFlash = 0;
  private readonly impactColor = new THREE.Color('#e2c8ff');
  private readonly tmpRainSky = new THREE.Color('#3a485e');
  private readonly tmpRainFog = new THREE.Color('#5a687c');
  private readonly tmpSnowFog = new THREE.Color('#bfd6ec');
  private readonly tmpSnowSky = new THREE.Color('#7fa0c4');
  private readonly tmpWhite = new THREE.Color('#eef7ff');

  public currentVibe: VibeId = 'golden_lounge';
  private targetCfg: VibeLightingConfig = CONFIGS.golden_lounge;
  private oceanUniforms: Record<string, THREE.IUniform> | null = null;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly envScene: THREE.Scene;
  private readonly envSkyMat: THREE.ShaderMaterial;
  private readonly envSkyMesh: THREE.Mesh;
  private readonly envGroundMat: THREE.MeshBasicMaterial;
  private readonly envGroundMesh: THREE.Mesh;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private envGeneratedVibe: VibeId | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera
  ) {
    this.skyMat = createSkyDomeMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileCubemapShader();
    this.envScene = new THREE.Scene();
    this.envSkyMat = createSkyDomeMaterial();
    this.envSkyMesh = new THREE.Mesh(new THREE.SphereGeometry(24, 32, 20), this.envSkyMat);
    this.envSkyMesh.frustumCulled = false;
    this.envGroundMat = new THREE.MeshBasicMaterial({ color: '#09273b' });
    this.envGroundMesh = new THREE.Mesh(new THREE.CircleGeometry(23.5, 24), this.envGroundMat);
    this.envGroundMesh.rotation.x = -Math.PI / 2;
    this.envGroundMesh.position.y = -1.6;
    this.envScene.add(this.envSkyMesh, this.envGroundMesh);

    this.hemiLight = new THREE.HemisphereLight('#ffd3a8', '#2c2432', 0.95);
    this.scene.add(this.hemiLight);

    const isMobileGpu =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));

    this.sunLight = new THREE.DirectionalLight('#ffdba4', 2.8);
    this.sunLight.castShadow = true;
    const shadowRes = isMobileGpu ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 220;
    const sc = 48;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fog = new THREE.FogExp2('#c89377', 0.0024);
    this.scene.fog = this.fog;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.36,
      0.55,
      0.92
    );
    this.composer.addPass(this.bloomPass);

    this.stylePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uAnimeMode: { value: 0.0 },
        uRedAlert: { value: 0.0 },
        uTime: { value: 0.0 },
        uImpactFlash: { value: 0.0 },
        uImpactColor: { value: new THREE.Color('#e2c8ff') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uAnimeMode;
        uniform float uRedAlert;
        uniform float uTime;
        uniform float uImpactFlash;
        uniform vec3 uImpactColor;
        varying vec2 vUv;

        float toneLuma(vec3 c) {
          float y = max(0.0, dot(c, vec3(0.2126, 0.7152, 0.0722)));
          return y / (1.0 + y);
        }

        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          vec3 col = base.rgb;

          // Showcase micro-vibrancy & subtle edge vignette in Cinematic mode
          float lumaHdr = max(0.0, dot(col, vec3(0.2126, 0.7152, 0.0722)));
          vec3 sat = mix(vec3(lumaHdr), col, 1.07 + 0.14 * uAnimeMode);
          vec2 vigUv = vUv * (1.0 - vUv.yx);
          float vig = pow(clamp(vigUv.x * vigUv.y * 16.0, 0.0, 1.0), 0.12);
          vec3 cinematicCol = sat * mix(0.92, 1.0, vig);

          if (uAnimeMode > 0.005) {
            vec2 px = 1.0 / max(uResolution, vec2(1.0));
            vec3 cN  = texture2D(tDiffuse, vUv + vec2(0.0,  px.y)).rgb;
            vec3 cS  = texture2D(tDiffuse, vUv + vec2(0.0, -px.y)).rgb;
            vec3 cE  = texture2D(tDiffuse, vUv + vec2( px.x, 0.0)).rgb;
            vec3 cW  = texture2D(tDiffuse, vUv + vec2(-px.x, 0.0)).rgb;
            vec3 cNE = texture2D(tDiffuse, vUv + vec2( px.x,  px.y)).rgb;
            vec3 cNW = texture2D(tDiffuse, vUv + vec2(-px.x,  px.y)).rgb;
            vec3 cSE = texture2D(tDiffuse, vUv + vec2( px.x, -px.y)).rgb;
            vec3 cSW = texture2D(tDiffuse, vUv + vec2(-px.x, -px.y)).rgb;

            float lN = toneLuma(cN);
            float lS = toneLuma(cS);
            float lE = toneLuma(cE);
            float lW = toneLuma(cW);
            float lNE = toneLuma(cNE);
            float lNW = toneLuma(cNW);
            float lSE = toneLuma(cSE);
            float lSW = toneLuma(cSW);

            float gx = (lNE + 2.0 * lE + lSE) - (lNW + 2.0 * lW + lSW);
            float gy = (lNW + 2.0 * lN + lNE) - (lSW + 2.0 * lS + lSE);
            float edge = sqrt(gx * gx + gy * gy);

            float chromDiff = length(cN - cS) / (1.0 + lN + lS) + length(cE - cW) / (1.0 + lE + lW);
            float inkMask = smoothstep(0.21, 0.40, edge * 1.02 + chromDiff * 0.24);
            // Keep bright sky gradient & water sheen crisp without noisy outline chatter
            float lumaCenter = toneLuma(col);
            inkMask *= (1.0 - smoothstep(0.68, 0.88, lumaCenter));

            // Stylized 4-tier anime cel shading + cool indigo shadow bounce & clean skin highlights
            float celBand =
              0.16 * smoothstep(0.055, 0.095, lumaCenter) +
              0.22 * smoothstep(0.22, 0.28, lumaCenter) +
              0.27 * smoothstep(0.45, 0.52, lumaCenter) +
              0.31 * smoothstep(0.70, 0.78, lumaCenter);
            float celRatio = mix(1.0, (celBand + 0.05) / max(0.05, lumaCenter), 0.72);
            vec3 celSat = mix(vec3(lumaCenter), cinematicCol, 1.24);
            vec3 animeCol = celSat * clamp(celRatio, 0.72, 1.22);
            float shadowWeight = 1.0 - smoothstep(0.06, 0.34, lumaCenter);
            animeCol = mix(animeCol, animeCol * vec3(0.82, 0.86, 1.22) + vec3(0.02, 0.022, 0.055), shadowWeight * 0.54);
            float hiRim = smoothstep(0.30, 0.58, edge) * smoothstep(0.32, 0.70, lumaCenter);
            animeCol += vec3(0.16, 0.20, 0.26) * hiRim * 0.45;
            animeCol = mix(animeCol, vec3(0.035, 0.03, 0.075), inkMask * 0.86);
            col = mix(cinematicCol, animeCol, uAnimeMode);
          } else {
            col = cinematicCol;
          }

          if (uRedAlert > 0.005) {
            float pulse = 0.68 + 0.32 * sin(uTime * 5.2);
            float edge = smoothstep(0.15, 0.96, length(vUv - 0.5) * 1.48);
            vec3 alertGrade = col * vec3(1.24, 0.70, 0.68) + vec3(0.28, 0.015, 0.03) * edge * pulse;
            col = mix(col, alertGrade, uRedAlert * 0.76);
          }

          if (uImpactFlash > 0.005) {
            vec2 centered = vUv - 0.5;
            float edgeDist = clamp(length(centered) * 1.65, 0.0, 1.0);
            float rimFlash = smoothstep(0.28, 0.96, edgeDist);
            float ang = atan(centered.y, centered.x);
            float rays = pow(0.5 + 0.5 * sin(ang * 44.0 + uTime * 24.0), 4.0) * smoothstep(0.35, 0.95, edgeDist);
            vec3 popCol = (col - 0.42) * (1.0 + uImpactFlash * 0.35) + 0.42;
            col = mix(col, max(popCol, vec3(0.0)), uImpactFlash * 0.68)
              + uImpactColor * ((rimFlash + rays * 0.85 * uAnimeMode) * uImpactFlash * 0.42);
          }

          gl_FragColor = vec4(max(col, vec3(0.0)), base.a);
        }
      `,
    });
    this.composer.addPass(this.stylePass);
    this.composer.addPass(new OutputPass());

    this.applyImmediate('golden_lounge');
  }

  public bindOceanMaterial(oceanMat: THREE.ShaderMaterial): void {
    this.oceanUniforms = oceanMat.uniforms;
    this.applyImmediate(this.currentVibe);
  }

  public toggleAnimeStyle(force?: boolean): boolean {
    this.animeStyle = force ?? !this.animeStyle;
    return this.animeStyle;
  }

  public triggerImpactFlash(strength = 0.75, hex = '#e2c8ff'): void {
    this.impactFlash = Math.min(1.0, Math.max(this.impactFlash, strength));
    this.impactColor.set(hex);
    this.stylePass.uniforms.uImpactColor.value.copy(this.impactColor);
    this.stylePass.uniforms.uImpactFlash.value = this.impactFlash;
  }

  public setWeatherTint(rain: number, snow: number, storm: number, lightning: number): void {
    this.weatherRain = Math.max(0, Math.min(1, rain));
    this.weatherSnow = Math.max(0, Math.min(1, snow));
    this.weatherStorm = Math.max(0, Math.min(1, storm));
    this.weatherLightning = Math.max(0, Math.min(1, lightning));
  }

  public setVibe(vibe: VibeId): void {
    this.currentVibe = vibe;
    this.targetCfg = CONFIGS[vibe] ?? CONFIGS.golden_lounge;
    if (this.envGeneratedVibe !== vibe || !this.envRenderTarget) {
      this.refreshEnvironmentMap(this.targetCfg, vibe);
    }
  }

  private refreshEnvironmentMap(cfg: VibeLightingConfig, vibe: VibeId): void {
    this.envSkyMat.uniforms.uTopColor.value.copy(cfg.skyTop);
    this.envSkyMat.uniforms.uMidColor.value.copy(cfg.skyMid);
    this.envSkyMat.uniforms.uHorizonColor.value.copy(cfg.skyHorizon);
    this.envSkyMat.uniforms.uSunDir.value.copy(cfg.sunDir);
    this.envSkyMat.uniforms.uSunColor.value.copy(cfg.sunColor);
    this.envSkyMat.uniforms.uStarIntensity.value = cfg.starIntensity;
    this.envGroundMat.color.copy(cfg.oceanDeep).lerp(cfg.hemiGround, 0.45);

    const nextTarget = this.pmremGenerator.fromScene(this.envScene, 0.015);
    const prevTarget = this.envRenderTarget;
    this.envRenderTarget = nextTarget;
    this.scene.environment = nextTarget.texture;
    this.scene.environmentIntensity = 0.85;
    this.envGeneratedVibe = vibe;
    prevTarget?.dispose();
  }

  public applyImmediate(vibe: VibeId): void {
    this.setVibe(vibe);
    const c = this.targetCfg;
    this.skyMat.uniforms.uTopColor.value.copy(c.skyTop);
    this.skyMat.uniforms.uMidColor.value.copy(c.skyMid);
    this.skyMat.uniforms.uHorizonColor.value.copy(c.skyHorizon);
    this.skyMat.uniforms.uSunDir.value.copy(c.sunDir);
    this.skyMat.uniforms.uSunColor.value.copy(c.sunColor);
    this.skyMat.uniforms.uStarIntensity.value = c.starIntensity;

    this.sunLight.color.copy(c.sunColor);
    this.sunLight.intensity = c.sunIntensity;
    this.hemiLight.color.copy(c.hemiSky);
    this.hemiLight.groundColor.copy(c.hemiGround);
    this.hemiLight.intensity = c.hemiIntensity;
    this.fog.color.copy(c.fogColor);
    this.fog.density = c.fogDensity;
    this.bloomPass.strength = c.bloomStrength;
    this.renderer.toneMappingExposure = c.exposure;

    if (this.oceanUniforms) {
      this.oceanUniforms.uSunDir.value.copy(c.sunDir);
      this.oceanUniforms.uSunColor.value.copy(c.sunColor);
      this.oceanUniforms.uSkyTop.value.copy(c.skyTop);
      this.oceanUniforms.uSkyHorizon.value.copy(c.skyHorizon);
      this.oceanUniforms.uDeepColor.value.copy(c.oceanDeep);
      this.oceanUniforms.uShallowColor.value.copy(c.oceanShallow);
      this.oceanUniforms.uFogColor.value.copy(c.fogColor);
      this.oceanUniforms.uFogDensity.value = c.fogDensity;
    }
  }

  public update(dt: number, elapsed: number, focusX: number, focusY: number, focusZ: number): void {
    const k = Math.min(1, dt * 3.5);
    const c = this.targetCfg;

    this.skyMat.uniforms.uTime.value = elapsed;
    this.skyMat.uniforms.uTopColor.value.lerp(c.skyTop, k);
    this.skyMat.uniforms.uMidColor.value.lerp(c.skyMid, k);
    this.skyMat.uniforms.uHorizonColor.value.lerp(c.skyHorizon, k);
    this.skyMat.uniforms.uSunDir.value.lerp(c.sunDir, k).normalize();
    this.skyMat.uniforms.uSunColor.value.lerp(c.sunColor, k);
    this.skyMat.uniforms.uStarIntensity.value += (c.starIntensity - this.skyMat.uniforms.uStarIntensity.value) * k;

    this.sunLight.color.lerp(c.sunColor, k);
    this.sunLight.intensity += (c.sunIntensity - this.sunLight.intensity) * k;
    this.hemiLight.color.lerp(c.hemiSky, k);
    this.hemiLight.groundColor.lerp(c.hemiGround, k);
    this.hemiLight.intensity += (c.hemiIntensity - this.hemiLight.intensity) * k;
    this.fog.color.lerp(c.fogColor, k);
    const weatherFogBoost = this.weatherRain * 0.0014 + this.weatherStorm * 0.0011 + this.weatherSnow * 0.0016;
    this.fog.density += (c.fogDensity + weatherFogBoost - this.fog.density) * k;

    if (this.weatherRain > 0.02 || this.weatherStorm > 0.02) {
      const rw = Math.min(0.62, this.weatherRain * 0.34 + this.weatherStorm * 0.28);
      this.skyMat.uniforms.uMidColor.value.lerp(this.tmpRainSky, rw * 0.65);
      this.skyMat.uniforms.uHorizonColor.value.lerp(this.tmpRainFog, rw * 0.75);
      this.fog.color.lerp(this.tmpRainFog, rw * 0.72);
      this.sunLight.intensity *= 1 - rw * 0.42;
    }
    if (this.weatherSnow > 0.02) {
      const sw = Math.min(0.68, this.weatherSnow * 0.56);
      this.skyMat.uniforms.uHorizonColor.value.lerp(this.tmpSnowFog, sw * 0.68);
      this.skyMat.uniforms.uMidColor.value.lerp(this.tmpSnowSky, sw * 0.48);
      this.fog.color.lerp(this.tmpSnowFog, sw * 0.72);
      this.hemiLight.color.lerp(this.tmpWhite, sw * 0.45);
    }
    if (this.weatherLightning > 0.02 && this.redAlertAmount < 0.1) {
      const lf = this.weatherLightning * 0.48;
      this.skyMat.uniforms.uMidColor.value.lerp(this.tmpWhite, lf);
      this.skyMat.uniforms.uHorizonColor.value.lerp(this.tmpWhite, lf * 0.7);
      this.hemiLight.intensity += lf * 1.4;
    }
    const targetBloom = this.animeStyle ? c.bloomStrength * 0.72 : c.bloomStrength;
    this.bloomPass.strength += (targetBloom - this.bloomPass.strength) * k;
    this.renderer.toneMappingExposure += (c.exposure - this.renderer.toneMappingExposure) * k;

    const targetStyle = this.animeStyle ? (this.inCloseup ? 0.52 : 1.0) : 0.0;
    this.stylePass.uniforms.uAnimeMode.value +=
      (targetStyle - this.stylePass.uniforms.uAnimeMode.value) * Math.min(1, dt * 8.0);
    this.stylePass.uniforms.uRedAlert.value = this.redAlertAmount;
    this.stylePass.uniforms.uTime.value = elapsed;
    if (this.impactFlash > 0) {
      this.impactFlash = Math.max(0, this.impactFlash - dt * 13.5);
    }
    this.stylePass.uniforms.uImpactFlash.value = this.impactFlash;

    if (this.redAlertAmount > 0.01) {
      const a = Math.min(1, this.redAlertAmount * 0.68);
      this.skyMat.uniforms.uMidColor.value.lerp(new THREE.Color('#7a1322'), a);
      this.skyMat.uniforms.uHorizonColor.value.lerp(new THREE.Color('#dc3246'), a);
      this.fog.color.lerp(new THREE.Color('#6b1623'), a);
      this.sunLight.color.lerp(new THREE.Color('#ff6b78'), a * 0.8);
    }

    // Keep shadow frustum anchored smoothly around Kimuki
    this.sunLight.position.set(
      focusX + this.skyMat.uniforms.uSunDir.value.x * 75,
      focusY + this.skyMat.uniforms.uSunDir.value.y * 75,
      focusZ + this.skyMat.uniforms.uSunDir.value.z * 75
    );
    this.sunLight.target.position.set(focusX, focusY, focusZ);
    this.sunLight.target.updateMatrixWorld();

    this.skyMesh.position.set(focusX, 0, focusZ);

    if (this.oceanUniforms) {
      this.oceanUniforms.uTime.value = elapsed;
      this.oceanUniforms.uSunDir.value.copy(this.skyMat.uniforms.uSunDir.value);
      this.oceanUniforms.uSunColor.value.copy(this.sunLight.color);
      this.oceanUniforms.uSkyTop.value.copy(this.skyMat.uniforms.uTopColor.value);
      this.oceanUniforms.uSkyHorizon.value.copy(this.skyMat.uniforms.uHorizonColor.value);
      this.oceanUniforms.uDeepColor.value.lerp(c.oceanDeep, k);
      this.oceanUniforms.uShallowColor.value.lerp(c.oceanShallow, k);
      this.oceanUniforms.uFogColor.value.copy(this.fog.color);
      this.oceanUniforms.uFogDensity.value = this.fog.density;
    }
  }

  public resize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.stylePass.uniforms.uResolution.value.set(w, h);
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    if (this.scene.environment === this.envRenderTarget?.texture) {
      this.scene.environment = null;
    }
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.pmremGenerator.dispose();
    this.envSkyMesh.geometry.dispose();
    this.envSkyMat.dispose();
    this.envGroundMesh.geometry.dispose();
    this.envGroundMat.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.stylePass.material.dispose();
    this.composer.dispose();
  }
}
