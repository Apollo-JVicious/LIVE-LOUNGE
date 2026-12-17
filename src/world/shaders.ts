import * as THREE from 'three';

/**
 * Sky dome shader with smooth vertical gradient, horizon haze glow, and sun disc.
 */
export function createSkyDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color('#273b61') },
      uMidColor: { value: new THREE.Color('#8e6468') },
      uHorizonColor: { value: new THREE.Color('#f7bc85') },
      uSunDir: { value: new THREE.Vector3(0.55, 0.28, -0.78).normalize() },
      uSunColor: { value: new THREE.Color('#ffe0a8') },
      uStarIntensity: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uStarIntensity;
      uniform float uTime;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -0.1, 1.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uTopColor, smoothstep(0.24, 0.85, h));

        float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
        float glow = pow(sunCos, 10.0) * 0.45 + pow(sunCos, 90.0) * 0.65;
        float disc = smoothstep(0.9991, 0.9997, sunCos) * 2.2;
        col += uSunColor * (glow + disc);

        if (uStarIntensity > 0.01 && h > 0.08) {
          vec2 starUv = floor((d.xz / max(d.y + 0.35, 0.2)) * 110.0);
          float n = hash21(starUv);
          float twinkle = 0.65 + 0.35 * sin(uTime * 2.1 + n * 40.0);
          float star = step(0.9935, n) * smoothstep(0.08, 0.35, h) * uStarIntensity * twinkle;
          col += vec3(0.85, 0.92, 1.0) * star * 1.4;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * 10-train multi-directional dispersion wave coastal ocean shader (inspired by Round 20 UE5 M_World_SeaWater).
 * Includes distance anti-aliasing, Fresnel sky reflection, golden sun specular glints, shallow island turquoise & foam.
 */
export function createOceanMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(0.55, 0.28, -0.78).normalize() },
      uSunColor: { value: new THREE.Color('#ffd99e') },
      uSkyTop: { value: new THREE.Color('#273b61') },
      uSkyHorizon: { value: new THREE.Color('#f7bc85') },
      uDeepColor: { value: new THREE.Color('#09273b') },
      uShallowColor: { value: new THREE.Color('#136875') },
      uFogColor: { value: new THREE.Color('#c79678') },
      uFogDensity: { value: 0.0028 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWaveCrest;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        // Subtle physical vertex swell so horizon & boats react visually
        float swell = sin(wp.x * 0.14 + wp.z * 0.09 + uTime * 1.15) * 0.055
                    + cos(wp.x * 0.07 - wp.z * 0.13 + uTime * 0.85) * 0.045;
        wp.y += swell;
        vWorldPos = wp.xyz;
        vWaveCrest = swell;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying float vWaveCrest;

      // Signed distance to nearest landmass/island shoreline in meters
      float coastDistance(vec2 p) {
        // Harbor district + Sakura Boulevard bounding box
        vec2 mainCenter = vec2(22.0, 6.0);
        vec2 mainHalf = vec2(48.0, 26.0);
        vec2 dMain = abs(p - mainCenter) - mainHalf;
        float distMain = length(max(dMain, 0.0)) + min(max(dMain.x, dMain.y), 0.0);

        float distTorii = length(p - vec2(58.0, -40.0)) - 13.5;
        float distCoral = length(p - vec2(-38.0, -46.0)) - 14.5;
        float distWind = length(p - vec2(-60.0, 12.0)) - 15.0;
        float distSpire = length(p - vec2(18.0, -74.0)) - 12.5;
        float distDung = length(p - vec2(-32.0, 52.0)) - 18.0;

        float d = min(distMain, distTorii);
        d = min(d, distCoral);
        d = min(d, distWind);
        d = min(d, distSpire);
        d = min(d, distDung);
        return d;
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float camDist = length(cameraPosition - vWorldPos);

        // 10 directional wave trains with golden-angle spread & deep-water gravity dispersion
        vec2 grad = vec2(0.0);
        float angle = 0.38;
        float k = 0.24;
        float amp = 0.145;

        for (int i = 0; i < 10; i++) {
          vec2 dir = vec2(cos(angle), sin(angle));
          float omega = sqrt(9.81 * k);
          float phase = dot(dir, xz) * k - uTime * omega * 0.72 + float(i) * 1.37;
          // Anti-alias high frequencies gently at distance to prevent horizon shimmer
          float distFade = 1.0 - smoothstep(45.0, 240.0, camDist * (0.25 + float(i) * 0.09));
          float dWave = cos(phase) * k * amp * distFade;
          grad += dir * dWave;
          angle += 2.39996;
          k *= 1.34;
          amp *= 0.73;
        }

        vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Fresnel grazing sky reflection
        float NoV = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.03 + 0.97 * pow(1.0 - NoV, 4.4);

        vec3 R = reflect(-V, N);
        float skyT = clamp(R.y * 0.65 + 0.2, 0.0, 1.0);
        vec3 reflColor = mix(uSkyHorizon, uSkyTop, skyT);

        float cDist = coastDistance(xz);
        float shallowMask = 1.0 - smoothstep(-1.0, 14.0, cDist);
        vec3 waterBody = mix(uDeepColor, uShallowColor, shallowMask * 0.85 + clamp(vWaveCrest * 4.0, 0.0, 0.2));

        // Crisp sun sparkle specular glints
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 260.0) * 3.4;
        float specBroad = pow(max(dot(N, H), 0.0), 28.0) * 0.22;

        // Animated coastal shoreline foam band
        float foamWave = sin(cDist * 2.2 - uTime * 2.1 + sin(xz.x * 0.35 + xz.y * 0.35) * 1.4);
        float shoreLine = (1.0 - smoothstep(0.0, 2.2, abs(cDist))) * smoothstep(-0.2, 0.55, foamWave);
        float crestFoam = smoothstep(0.24, 0.45, length(grad)) * 0.16;
        float foam = clamp(shoreLine * 0.72 + crestFoam, 0.0, 1.0);

        vec3 col = mix(waterBody, reflColor, clamp(fresnel * 0.88, 0.0, 0.92));
        col += uSunColor * (specTight + specBroad);
        col = mix(col, vec3(0.92, 0.95, 0.97), foam);

        // Exponential distance fog blend so horizon melts naturally into sky
        float fogAmt = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        col = mix(col, uFogColor, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Rain-wet asphalt material replicating Round 20 M_KimukiRainAsphalt:
 * ~20m drainage basin envelope + domain-warped 5m puddles + mirror-calm water cores + distance moire damping.
 */
export function createRainAsphaltMaterial(
  baseTex: THREE.Texture,
  normalTex: THREE.Texture,
  roughTex: THREE.Texture,
  rainAmount = 0.44
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: baseTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: roughTex,
    roughness: 0.84,
    metalness: 0.04,
  });

  mat.userData.uRainAmount = { value: rainAmount };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRainAmount = mat.userData.uRainAmount;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vWorldPosCustom;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvWorldPosCustom = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRainAmount;
        varying vec3 vWorldPosCustom;

        float hash21Road(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 41.3);
          return fract(p.x * p.y);
        }

        float valueNoiseRoad(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21Road(i), hash21Road(i + vec2(1.0, 0.0)), u.x),
            mix(hash21Road(i + vec2(0.0, 1.0)), hash21Road(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        vec2 computeRoadWetAndPool(vec2 xz) {
          // Mega-scale drainage basin (~18-24m wavelength)
          float basin = valueNoiseRoad(xz * vec2(0.055, 0.042) + vec2(17.2, -9.4));
          // Domain-warped 5m puddle noise (breaks grid alignment completely)
          vec2 warp = vec2(
            valueNoiseRoad(xz * 0.14 + vec2(3.1, 7.7)),
            valueNoiseRoad(xz * 0.14 + vec2(-11.4, 5.2))
          ) - 0.5;
          vec2 p = xz * vec2(0.16, 0.21) + warp * 1.45;
          float n = valueNoiseRoad(p) * 0.58
                  + valueNoiseRoad(mat2(0.802, -0.597, 0.597, 0.802) * p * 2.13) * 0.29
                  + valueNoiseRoad(p * 4.2 + vec2(9.1, -3.7)) * 0.13;
          float level = basin * 0.42 + n * 0.58;
          float cov = clamp(uRainAmount, 0.0, 1.0);
          float h = level - (0.76 - 0.34 * cov);
          float wet = smoothstep(-0.09, 0.02, h) * cov;
          float pool = smoothstep(-0.01, 0.032, h) * clamp(cov * 2.0, 0.0, 1.0);
          return vec2(wet, pool);
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wpRoad = computeRoadWetAndPool(vWorldPosCustom.xz);
        // Subtle macro tarmac value drift + damp halo darkening
        float macroTone = valueNoiseRoad(vWorldPosCustom.xz * 0.09 + vec2(4.2, 8.1));
        diffuseColor.rgb *= (0.88 + 0.24 * macroTone);
        diffuseColor.rgb *= (1.0 - 0.36 * wpRoad.x - 0.24 * wpRoad.y);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec2 wpRoadR = computeRoadWetAndPool(vWorldPosCustom.xz);
        float dampRough = mix(roughnessFactor, 0.44, wpRoadR.x);
        roughnessFactor = mix(dampRough, 0.048, wpRoadR.y);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec2 wpRoadN = computeRoadWetAndPool(vWorldPosCustom.xz);
        float distCam = length(cameraPosition - vWorldPosCustom);
        float moireFade = mix(1.0, 0.22, smoothstep(14.0, 48.0, distCam));
        normal = normalize(mix(nonPerturbedNormal, normal, moireFade * (1.0 - 0.96 * wpRoadN.y)));
        `
      );
  };

  mat.customProgramCacheKey = () => 'kimuki_rain_asphalt_v1';
  return mat;
}
