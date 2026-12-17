import * as THREE from 'three';

export const RENDER_SEGMENTS = 24;

const VERTEX_SHADER = /* glsl */ `
attribute float aStrandIdx;
attribute vec3 aGuideIdx;
attribute vec4 aGuideWeights;

uniform sampler2D uGuideSimMap;
uniform sampler2D uGuideRestMap;
uniform sampler2D uStrandDeltaMap;
uniform vec2 uGuideTexSize;
uniform vec2 uStrandTexSize;
uniform float uSegments;
uniform float uWidthScale;
uniform float uClumping;
uniform float uFrizz;
uniform float uStaticSpread;
uniform float uTime;
uniform vec2 uResolution;
uniform vec3 uWindVec;
uniform float uBodyMale;
uniform float uSlimBody;
uniform float uAnimeCel;
uniform float uWetness;

varying float vT;
varying float vSide;
varying float vSeed;
varying float vSpeed;
varying float vDepthAO;
varying vec3 vWorldPos;
varying vec3 vWorldTangent;
varying vec3 vWorldSide;

vec4 sampleGuide(sampler2D tex, float guideId, float seg) {
  float s = clamp(seg, 0.0, uSegments - 1.0);
  vec2 uv = (vec2(guideId, s) + 0.5) / uGuideTexSize;
  return texture2D(tex, uv);
}

vec4 sampleGuidePhantom(sampler2D tex, float guideId, float idx) {
  float maxS = uSegments - 1.0;
  vec4 res;
  if (idx < 0.0) {
    res = 2.0 * sampleGuide(tex, guideId, 0.0) - sampleGuide(tex, guideId, 1.0);
  } else if (idx > maxS) {
    res = 2.0 * sampleGuide(tex, guideId, maxS) - sampleGuide(tex, guideId, maxS - 1.0);
  } else {
    res = sampleGuide(tex, guideId, idx);
  }
  return res;
}

// Evaluates C1-continuous uniform quadratic B-spline position & tangent from K control points
void evalGuideSpline(sampler2D tex, float guideId, float t, out vec4 outPosSpeed, out vec3 outTan) {
  float maxS = uSegments - 1.0;
  float f = clamp(t, 0.0, 1.0) * maxS;
  float i = floor(f + 0.5);
  i = clamp(i, 0.0, maxS);
  float u = clamp(f - i, -0.5, 0.5);

  vec4 pPrev = sampleGuidePhantom(tex, guideId, i - 1.0);
  vec4 pCurr = sampleGuide(tex, guideId, i);
  vec4 pNext = sampleGuidePhantom(tex, guideId, i + 1.0);

  float wA = 0.5 * (0.5 - u) * (0.5 - u);
  float wB = 0.75 - u * u;
  float wC = 0.5 * (0.5 + u) * (0.5 + u);
  outPosSpeed = pPrev * wA + pCurr * wB + pNext * wC;

  float dA = -(0.5 - u);
  float dB = -2.0 * u;
  float dC = (0.5 + u);
  vec3 rawTan = pPrev.xyz * dA + pCurr.xyz * dB + pNext.xyz * dC;
  outTan = length(rawTan) > 1e-5 ? normalize(rawTan) : vec3(0.0, -1.0, 0.0);
}

vec4 sampleDeltaRaw(float strandId, float seg) {
  float s = clamp(seg, 0.0, uSegments - 1.0);
  float linearIdx = strandId * uSegments + s;
  float col = mod(linearIdx, uStrandTexSize.x);
  float row = floor(linearIdx / uStrandTexSize.x);
  vec2 uv = (vec2(col, row) + 0.5) / uStrandTexSize;
  return texture2D(uStrandDeltaMap, uv);
}

vec4 sampleDeltaSmooth(float strandId, float t) {
  float maxS = uSegments - 1.0;
  float f = clamp(t, 0.0, 1.0) * maxS;
  float s0 = floor(f);
  float s1 = min(maxS, s0 + 1.0);
  return mix(sampleDeltaRaw(strandId, s0), sampleDeltaRaw(strandId, s1), f - s0);
}

// Rotates vector v along shortest arc from unit direction a to unit direction b
vec3 rotateShortestArc(vec3 v, vec3 a, vec3 b) {
  float d = dot(a, b);
  vec3 res;
  if (d > 0.9995) {
    res = v;
  } else if (d < -0.9995) {
    vec3 ortho = abs(a.x) < 0.8 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 axis = normalize(cross(a, ortho));
    res = -v + 2.0 * dot(v, axis) * axis;
  } else {
    vec3 c = cross(a, b);
    float k = 1.0 / (1.0 + d);
    res = v * d + cross(c, v) + c * (dot(c, v) * k);
  }
  return res;
}

vec3 pushEllipsoid(vec3 p, vec3 c, vec3 r) {
  vec3 q = (p - c) / r;
  float d2 = dot(q, q);
  if (d2 < 1.0) {
    p = c + (q * inversesqrt(max(d2, 1e-6))) * r;
  }
  return p;
}

vec3 pushCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 ab = b - a;
  float tCap = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  vec3 closest = a + tCap * ab;
  vec3 diff = p - closest;
  float d2 = dot(diff, diff);
  if (d2 < r * r && d2 > 1e-10) {
    p = closest + diff * (r * inversesqrt(d2));
  }
  return p;
}

// Fast local-space SDF pushout across all 7 head/neck/shoulder/torso colliders (Female / Male / Anime Slim)
vec3 clampLocalColliders(vec3 p) {
  p = pushEllipsoid(
    p,
    vec3(0.0, 0.126, -0.014),
    mix(vec3(0.082, 0.105, 0.099), vec3(0.083, 0.105, 0.100), uBodyMale)
  );
  p = pushEllipsoid(
    p,
    vec3(0.0, 0.080, mix(0.022, 0.024, uBodyMale)),
    mix(vec3(0.071, 0.073, 0.072), vec3(0.075, 0.075, 0.074), uBodyMale)
  );
  p = pushEllipsoid(
    p,
    vec3(0.0, mix(0.028, 0.026, uBodyMale), 0.042),
    mix(vec3(0.052, 0.047, 0.055), vec3(0.061, 0.049, 0.061), uBodyMale)
  );
  p = pushEllipsoid(
    p,
    mix(vec3(0.0, -0.195, mix(-0.014, -0.016, uBodyMale)), vec3(0.0, -0.175, -0.008), uSlimBody),
    mix(mix(vec3(0.163, 0.118, 0.097), vec3(0.201, 0.123, 0.109), uBodyMale), vec3(0.093, 0.107, 0.059), uSlimBody)
  );

  p = pushCapsule(
    p,
    mix(vec3(0.0, -0.095, -0.016), vec3(0.0, -0.065, -0.016), uSlimBody),
    vec3(0.0, 0.040, -0.010),
    mix(mix(0.052, 0.061, uBodyMale), 0.038, uSlimBody)
  );
  float shAX = mix(0.015, 0.012, uSlimBody);
  float shAY = mix(-0.120, -0.070, uSlimBody);
  float shZ = mix(mix(-0.014, -0.016, uBodyMale), -0.012, uSlimBody);
  float shX = mix(mix(0.168, 0.205, uBodyMale), 0.082, uSlimBody);
  float shY = mix(mix(-0.155, -0.152, uBodyMale), -0.098, uSlimBody);
  float shR = mix(mix(0.063, 0.073, uBodyMale), 0.037, uSlimBody);
  p = pushCapsule(p, vec3(-shAX, shAY, shZ), vec3(-shX, shY, shZ), shR);
  p = pushCapsule(p, vec3(shAX, shAY, shZ), vec3(shX, shY, shZ), shR);
  return p;
}

void main() {
  float t = clamp(position.x, 0.0, 1.0);
  float side = position.y;

  float g0 = aGuideIdx.x;
  float g1 = aGuideIdx.y;
  float g2 = aGuideIdx.z;
  float w0 = aGuideWeights.x;
  float w1 = aGuideWeights.y;
  float w2 = aGuideWeights.z;
  float seed = aGuideWeights.w;

  vec4 s0, s1, s2;
  vec3 st0, st1, st2;
  evalGuideSpline(uGuideSimMap, g0, t, s0, st0);
  evalGuideSpline(uGuideSimMap, g1, t, s1, st1);
  evalGuideSpline(uGuideSimMap, g2, t, s2, st2);

  vec4 r0, r1, r2;
  vec3 rt0, rt1, rt2;
  evalGuideSpline(uGuideRestMap, g0, t, r0, rt0);
  evalGuideSpline(uGuideRestMap, g1, t, r1, rt1);
  evalGuideSpline(uGuideRestMap, g2, t, r2, rt2);

  vec3 simCenter = s0.xyz * w0 + s1.xyz * w1 + s2.xyz * w2;
  vec3 simTan = normalize(st0 * w0 + st1 * w1 + st2 * w2 + vec3(0.0, -1e-4, 0.0));
  vec3 restTan = normalize(rt0 * w0 + rt1 * w1 + rt2 * w2 + vec3(0.0, -1e-4, 0.0));

  vec4 deltaRad = sampleDeltaSmooth(aStrandIdx, t);
  vec3 rotDelta = rotateShortestArc(deltaRad.xyz, restTan, simTan);

  // Tip clumping restricted toward lower shaft so crown roots stay crisp and un-clumped
  float clumpAmount = uClumping * pow(t, 1.85);
  vec3 clumpedCenter = mix(simCenter, s0.xyz, clumpAmount);
  vec3 localPos = clumpedCenter + rotDelta * (1.0 - clumpAmount * 0.72);

  // Subtle crown-to-mid individual thread micro-separation + steady coherent wave dispersion
  float angle = seed * 43.9822 + t * 5.2;
  vec3 orthoA = normalize(cross(simTan, abs(simTan.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 orthoB = cross(simTan, orthoA);
  float threadAngle = seed * 73.1337 + t * 2.4;
  float crownSep = (0.0014 * (1.0 - 0.35 * t)) * smoothstep(0.0, 0.07, t) * (1.0 - 0.55 * uWetness) * (1.0 - 0.50 * uSlimBody);
  localPos += (orthoA * cos(threadAngle) + orthoB * sin(threadAngle)) * crownSep;
  float dispAmp = (uFrizz * 0.0040 + min(max(uStaticSpread, 0.0), 1.8) * 0.0038) * pow(t, 0.95);
  localPos += (orthoA * cos(angle) + orthoB * sin(angle)) * dispAmp;

  // Fine outer flyaway micro-strands (narrowed on slim anime characters & Cel mode for crisp silhouettes)
  float isFlyaway = step(mix(mix(0.92, 0.968, uSlimBody), 0.992, uAnimeCel), seed);
  if (isFlyaway > 0.5) {
    float dryMask = 1.0 - 0.72 * uWetness;
    float windSpeed = length(uWindVec);
    float gustActive = smoothstep(0.75, 2.4, windSpeed) * dryMask;
    vec3 localWind = uWindVec * mat3(modelMatrix);
    vec3 flyDrift = localWind * (0.0045 * pow(t, 1.15) * dryMask);
    float flyPhase = seed * 91.7 + uTime * 1.05 + t * 3.2;
    localPos += (orthoA * cos(flyPhase) + orthoB * sin(flyPhase)) * (0.0028 * pow(t, 0.95) * gustActive) + flyDrift;
  }

  localPos = clampLocalColliders(localPos);

  vec4 worldCenter = modelMatrix * vec4(localPos, 1.0);
  vec3 worldTan = normalize((modelMatrix * vec4(simTan, 0.0)).xyz);
  vec3 viewDir = normalize(cameraPosition - worldCenter.xyz);
  vec3 rawSide = cross(worldTan, viewDir);
  float sideLen = length(rawSide);
  vec3 sideDir = sideLen > 1e-4
    ? rawSide / sideLen
    : normalize(cross(worldTan, abs(worldTan.x) < 0.8 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));

  // Crisp fine-thread width + subtle per-fiber diameter variance (no root fattening)
  vec4 clipCenter = projectionMatrix * viewMatrix * worldCenter;
  float pixelWorld = (2.0 * abs(clipCenter.w)) / max(uResolution.y * projectionMatrix[1][1], 1.0);
  float threadVar = mix(0.76, 1.18, fract(seed * 17.31));
  float physicalRadius = deltaRad.w * uWidthScale * threadVar * mix(1.0, 0.58, isFlyaway);
  float ribbonHalfWidth = max(physicalRadius, pixelWorld * 0.42);

  vec3 finalWorld = worldCenter.xyz + sideDir * (side * ribbonHalfWidth);

  vT = t;
  vSide = side;
  vSeed = seed;
  vSpeed = s0.w * w0 + s1.w * w1 + s2.w * w2;
  // Deeper inner roots receive natural self-occlusion without crushing crown roots to pitch black
  float radialDist = length(localPos - vec3(0.0, 0.11, -0.01));
  vDepthAO = clamp(0.60 + 0.40 * smoothstep(0.085, 0.185, radialDist) + 0.18 * t, 0.56, 1.0);
  vWorldPos = finalWorld;
  vWorldTangent = worldTan;
  vWorldSide = sideDir;

  gl_Position = projectionMatrix * viewMatrix * vec4(finalWorld, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uRootColor;
uniform vec3 uBaseColor;
uniform vec3 uTipColor;
uniform float uRoughness;
uniform float uSpecStrength;
uniform float uWetness;
uniform float uShiftR;
uniform float uShiftTRT;
uniform float uAnimeCel;
uniform float uSlimBody;
uniform int uViewMode;

uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform vec3 uRimDir;
uniform vec3 uRimColor;
uniform vec3 uAmbientColor;
uniform float uAmbientStrength;

varying float vT;
varying float vSide;
varying float vSeed;
varying float vSpeed;
varying float vDepthAO;
varying vec3 vWorldPos;
varying vec3 vWorldTangent;
varying vec3 vWorldSide;

vec3 shiftTangent(vec3 T, vec3 N, float shift) {
  return normalize(T + N * shift);
}

float kajiyaSpec(vec3 T, vec3 H, float power) {
  float dotTH = dot(T, H);
  float sinTH = sqrt(max(0.0, 1.0 - dotTH * dotTH));
  float dirAtten = smoothstep(-1.0, 0.0, dotTH);
  return dirAtten * pow(sinTH, power);
}

vec3 evalHairLight(vec3 L, vec3 lightCol, vec3 V, vec3 T, vec3 N, vec3 albedo, float roughness, float seed) {
  vec3 H = normalize(L + V);
  float cosNL = dot(N, L);

  // Calibrated diffuse + forward backlit transmission (Marschner TT approximation)
  float wrapDiff = clamp((cosNL + 0.35) / 1.35, 0.0, 1.0);
  float scatter = pow(clamp(dot(-L, V), 0.0, 1.0), 3.0) * 0.20;
  vec3 diffuse = albedo * (wrapDiff * 0.50 + scatter);

  // Stronger per-fiber cuticle tilt & specular glint variance (smoothed in Anime Cel mode to prevent outline stipple)
  float celSmooth = mix(1.0, 0.14, uAnimeCel);
  float shiftJitter = (seed - 0.5) * 0.30 * celSmooth;
  float fiberGlint = mix(1.0, mix(0.68, 1.38, fract(seed * 37.719)), celSmooth);
  vec3 T1 = shiftTangent(T, N, uShiftR + shiftJitter);
  vec3 T2 = shiftTangent(T, N, uShiftTRT + shiftJitter * 0.85);
  float p1 = mix(185.0, 52.0, roughness);
  float p2 = mix(84.0, 26.0, roughness);

  float specR = kajiyaSpec(T1, H, p1) * uSpecStrength * 0.28 * fiberGlint;
  float specTRT = kajiyaSpec(T2, H, p2) * uSpecStrength * 0.19 * fiberGlint;

  vec3 specular = vec3(1.0, 0.97, 0.93) * specR + (albedo * 1.15 + vec3(0.025)) * specTRT;
  return lightCol * (diffuse + specular);
}

// Smooth perceptual rainbow palette for Fiber ID proof mode
vec3 fiberPalette(float x) {
  return 0.52 + 0.45 * cos(6.28318 * (x + vec3(0.0, 0.33, 0.67)));
}

void main() {
  // Smooth feathered hair tip taper
  float taperStart = mix(0.88, 0.78, uSlimBody);
  if (vT > taperStart) {
    float taper = 1.0 - (vT - taperStart) / max(1.0 - taperStart, 0.02);
    if (abs(vSide) > max(taper, 0.05)) discard;
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 T = normalize(vWorldTangent);
  // Cylindrical surface normal curved smoothly across ribbon width vSide in [-1, 1]
  vec3 rawFlat = cross(vWorldSide, T);
  vec3 flatNormal = length(rawFlat) > 1e-4 ? normalize(rawFlat) : V;
  if (dot(flatNormal, V) < 0.0) flatNormal = -flatNormal;
  vec3 N = normalize(flatNormal * sqrt(max(0.02, 1.0 - vSide * vSide * 0.65)) + vWorldSide * vSide * 0.8);

  if (uViewMode == 1) {
    // Individual Strand ID Proof: every single fiber gets its own distinct color (zero hair cards)
    vec3 idCol = fiberPalette(vSeed);
    float edgeShade = 0.76 + 0.24 * (1.0 - vSide * vSide);
    float lambert = 0.58 + 0.42 * max(0.0, dot(N, uKeyDir));
    gl_FragColor = vec4(idCol * edgeShade * lambert * (0.75 + 0.25 * vT), 1.0);
  } else if (uViewMode == 2) {
    // Live Fluid Velocity Heatmap
    float sp = clamp(vSpeed / 1.4, 0.0, 1.0);
    vec3 slowCol = vec3(0.08, 0.20, 0.46);
    vec3 midCol = vec3(0.06, 0.78, 0.82);
    vec3 fastCol = vec3(1.00, 0.62, 0.14);
    vec3 hotCol = vec3(1.00, 0.96, 0.85);
    vec3 heat = sp < 0.45
      ? mix(slowCol, midCol, sp / 0.45)
      : (sp < 0.82 ? mix(midCol, fastCol, (sp - 0.45) / 0.37) : mix(fastCol, hotCol, (sp - 0.82) / 0.18));
    float lambert = 0.65 + 0.35 * max(0.0, dot(N, uKeyDir));
    gl_FragColor = vec4(heat * lambert, 1.0);
  } else {
    // Root-to-tip melanin transition + silky cohesive anime tonal separation
    vec3 baseGrad = vT < 0.28
      ? mix(uRootColor, uBaseColor, vT / 0.28)
      : mix(uBaseColor, uTipColor, (vT - 0.28) / 0.72);
    float toneSpread = mix(mix(0.56, 0.18, uSlimBody * 0.85), 0.06, uAnimeCel);
    float strandTone = (1.0 - toneSpread * 0.5) + toneSpread * vSeed;
    vec3 albedo = baseGrad * strandTone * mix(1.0, 0.86, uWetness);
    float effRough = uRoughness * mix(1.0, 0.76, uWetness);
    float wetBoost = mix(1.0, 1.16, uWetness);

    float isFlyaway = step(mix(mix(0.92, 0.968, uSlimBody), 0.992, uAnimeCel), vSeed);
    vec3 color = albedo * uAmbientColor * uAmbientStrength * vDepthAO;
    color += evalHairLight(uKeyDir, uKeyColor, V, T, N, albedo, effRough, vSeed) * vDepthAO * wetBoost;
    color += evalHairLight(uFillDir, uFillColor, V, T, N, albedo, effRough, vSeed) * vDepthAO;
    color += evalHairLight(uRimDir, uRimColor, V, T, N, albedo, effRough * 0.9, vSeed) * (0.65 + 0.35 * vDepthAO) * (1.0 + 0.50 * isFlyaway);

    if (uAnimeCel > 0.01) {
      float celN = clamp(dot(N, uKeyDir) * 0.5 + 0.5, 0.0, 1.0);
      float celBand = 0.48 + 0.30 * smoothstep(0.32, 0.42, celN) + 0.22 * smoothstep(0.68, 0.78, celN);
      float ringPrimary = pow(clamp(1.0 - abs(vT - 0.28) * 4.4, 0.0, 1.0), 2.0) * smoothstep(0.36, 0.84, celN);
      float ringSecondary = pow(clamp(1.0 - abs(vT - 0.56) * 5.2, 0.0, 1.0), 2.2) * smoothstep(0.42, 0.88, celN) * 0.55;
      vec3 celHair = albedo * (celBand * 0.92 + 0.14 * uKeyColor) + uKeyColor * ((ringPrimary + ringSecondary) * 0.28);
      color = mix(color, celHair, uAnimeCel * 0.82);
    }

    // Physical cylindrical fiber edge contrast (softened cleanly in Cel Look to avoid Sobel outline stipple)
    float cylEdge = sqrt(max(0.06, 1.0 - vSide * vSide * 0.90));
    float edgeFloor = mix(mix(0.54, 0.82, uSlimBody * 0.78), 0.96, uAnimeCel);
    color *= mix(edgeFloor, 1.04, cylEdge);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}
`;

export function createHairStrandMesh(groom, guideSimTexture) {
  const k = groom.segmentsPerStrand;
  const geom = new THREE.InstancedBufferGeometry();

  // Smooth spline-subdivided ribbon template: RENDER_SEGMENTS rows x 2 vertices (t in [0, 1])
  const positions = new Float32Array(RENDER_SEGMENTS * 2 * 3);
  for (let s = 0; s < RENDER_SEGMENTS; s++) {
    const t = s / (RENDER_SEGMENTS - 1);
    const base = s * 2 * 3;
    positions[base] = t;
    positions[base + 1] = -1;
    positions[base + 2] = 0;
    positions[base + 3] = t;
    positions[base + 4] = 1;
    positions[base + 5] = 0;
  }

  const indices = [];
  for (let s = 0; s < RENDER_SEGMENTS - 1; s++) {
    const a = s * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);

  const strandIdx = new Float32Array(groom.numStrands);
  const guideIdx = new Float32Array(groom.numStrands * 3);
  for (let i = 0; i < groom.numStrands; i++) {
    strandIdx[i] = i;
    guideIdx[i * 3] = groom.strandBindings[i * 4];
    guideIdx[i * 3 + 1] = groom.strandBindings[i * 4 + 1];
    guideIdx[i * 3 + 2] = groom.strandBindings[i * 4 + 2];
  }

  geom.setAttribute('aStrandIdx', new THREE.InstancedBufferAttribute(strandIdx, 1));
  geom.setAttribute('aGuideIdx', new THREE.InstancedBufferAttribute(guideIdx, 3));
  geom.setAttribute('aGuideWeights', new THREE.InstancedBufferAttribute(groom.strandWeights, 4));
  geom.instanceCount = groom.numStrands;

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    depthWrite: true,
    depthTest: true,
    transparent: false,
    toneMapped: true,
    uniforms: {
      uGuideSimMap: { value: guideSimTexture },
      uGuideRestMap: { value: groom.guideRestTexture },
      uStrandDeltaMap: { value: groom.strandDeltaTexture },
      uGuideTexSize: { value: new THREE.Vector2(groom.numGuides, k) },
      uStrandTexSize: { value: new THREE.Vector2(groom.strandTexWidth, groom.strandTexHeight) },
      uSegments: { value: k },
      uWidthScale: { value: 1.0 },
      uClumping: { value: 0.14 },
      uFrizz: { value: 0.22 },
      uStaticSpread: { value: 0.08 },
      uTime: { value: 0.0 },
      uResolution: { value: new THREE.Vector2(1280, 720) },
      uWindVec: { value: new THREE.Vector3(0.3, 0.0, 0.0) },
      uBodyMale: { value: 0.0 },
      uSlimBody: { value: 0.0 },
      uWetness: { value: 0.0 },

      uRootColor: { value: new THREE.Color('#1d100a') },
      uBaseColor: { value: new THREE.Color('#6b3b23') },
      uTipColor: { value: new THREE.Color('#9c613f') },
      uRoughness: { value: 0.34 },
      uSpecStrength: { value: 1.0 },
      uShiftR: { value: -0.06 },
      uShiftTRT: { value: 0.08 },
      uAnimeCel: { value: 0.0 },
      uViewMode: { value: 0 },

      uKeyDir: { value: new THREE.Vector3(-0.6, 0.7, 0.65).normalize() },
      uKeyColor: { value: new THREE.Color(0xfff4e8).multiplyScalar(0.95) },
      uFillDir: { value: new THREE.Vector3(0.75, 0.25, 0.45).normalize() },
      uFillColor: { value: new THREE.Color(0xb8d4ff).multiplyScalar(0.42) },
      uRimDir: { value: new THREE.Vector3(0.15, 0.55, -0.82).normalize() },
      uRimColor: { value: new THREE.Color(0xfff0dd).multiplyScalar(0.82) },
      uAmbientColor: { value: new THREE.Color(0x8899bb) },
      uAmbientStrength: { value: 0.24 },
    },
  });

  const mesh = new THREE.Mesh(geom, material);
  mesh.name = 'FluidHairStrands';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return mesh;
}
