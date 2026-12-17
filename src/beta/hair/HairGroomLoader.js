import * as THREE from 'three';

const MAGIC_HAIR = 0x52494148; // 'HAIR'
const VERSION_V1 = 1;

/**
 * Loads a compiled `.hairbin` + `groom.manifest.json` groom asset and prepares
 * WebGL2 float DataTextures for the GPU instanced strand renderer.
 */
export async function loadHairGroom(baseUrl, assetFetcher = null) {
  const cleanBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  let manifest;
  let buffer;
  if (assetFetcher && typeof assetFetcher.fetchJson === 'function' && typeof assetFetcher.fetchBuffer === 'function') {
    [manifest, buffer] = await Promise.all([
      assetFetcher.fetchJson(`${cleanBase}/groom.manifest.json`),
      assetFetcher.fetchBuffer(`${cleanBase}/groom.hairbin`)
    ]);
  } else {
    const bust = Date.now();
    const [manifestRes, binRes] = await Promise.all([
      fetch(`${cleanBase}/groom.manifest.json?v=${bust}`, { cache: 'no-store' }),
      fetch(`${cleanBase}/groom.hairbin?v=${bust}`, { cache: 'no-store' })
    ]);

    if (!manifestRes.ok) {
      throw new Error(`Failed to fetch groom manifest: ${manifestRes.status} (${cleanBase})`);
    }
    if (!binRes.ok) {
      throw new Error(`Failed to fetch groom binary: ${binRes.status} (${cleanBase})`);
    }

    manifest = await manifestRes.json();
    buffer = await binRes.arrayBuffer();
  }
  const header = new Uint32Array(buffer, 0, 8);

  if (header[0] !== MAGIC_HAIR || header[1] !== VERSION_V1) {
    throw new Error(`Invalid .hairbin header (magic=0x${header[0].toString(16)}, version=${header[1]})`);
  }

  const numGuides = header[2];
  const numStrands = header[3];
  const segmentsPerStrand = header[4];

  let offset = 32;

  const guideRestCount = numGuides * segmentsPerStrand * 4;
  const guideRestRaw = new Float32Array(buffer, offset, guideRestCount);
  offset += guideRestCount * 4;

  const guideNeighborsCount = numGuides * 4;
  const guideNeighbors = new Uint16Array(buffer, offset, guideNeighborsCount);
  offset += guideNeighborsCount * 2;

  const strandBindingsCount = numStrands * 4;
  const strandBindings = new Uint16Array(buffer, offset, strandBindingsCount);
  offset += strandBindingsCount * 2;

  const strandWeightsCount = numStrands * 4;
  const strandWeights = new Float32Array(buffer, offset, strandWeightsCount);
  offset += strandWeightsCount * 4;

  const strandDeltasCount = numStrands * segmentsPerStrand * 4;
  const strandDeltas = new Float32Array(buffer, offset, strandDeltasCount);

  // Transpose guideRest from [g * K + k] to [k * numGuides + g] so (col=g, row=k) maps 1:1 in GLSL
  const guideRestTexData = new Float32Array(numGuides * segmentsPerStrand * 4);
  for (let g = 0; g < numGuides; g++) {
    for (let k = 0; k < segmentsPerStrand; k++) {
      const src = (g * segmentsPerStrand + k) * 4;
      const dst = (k * numGuides + g) * 4;
      guideRestTexData[dst] = guideRestRaw[src];
      guideRestTexData[dst + 1] = guideRestRaw[src + 1];
      guideRestTexData[dst + 2] = guideRestRaw[src + 2];
      guideRestTexData[dst + 3] = guideRestRaw[src + 3];
    }
  }

  const guideRestTexture = new THREE.DataTexture(
    guideRestTexData,
    numGuides,
    segmentsPerStrand,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  guideRestTexture.minFilter = THREE.NearestFilter;
  guideRestTexture.magFilter = THREE.NearestFilter;
  guideRestTexture.wrapS = THREE.ClampToEdgeWrapping;
  guideRestTexture.wrapT = THREE.ClampToEdgeWrapping;
  guideRestTexture.generateMipmaps = false;
  guideRestTexture.flipY = false;
  guideRestTexture.needsUpdate = true;

  // Pack strand deltas into a 1024-wide float RGBA texture
  const strandTexWidth = 1024;
  const strandTexHeight = Math.ceil((numStrands * segmentsPerStrand) / strandTexWidth);
  const strandTexData = new Float32Array(strandTexWidth * strandTexHeight * 4);
  strandTexData.set(strandDeltas);

  const strandDeltaTexture = new THREE.DataTexture(
    strandTexData,
    strandTexWidth,
    strandTexHeight,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  strandDeltaTexture.minFilter = THREE.NearestFilter;
  strandDeltaTexture.magFilter = THREE.NearestFilter;
  strandDeltaTexture.wrapS = THREE.ClampToEdgeWrapping;
  strandDeltaTexture.wrapT = THREE.ClampToEdgeWrapping;
  strandDeltaTexture.generateMipmaps = false;
  strandDeltaTexture.flipY = false;
  strandDeltaTexture.needsUpdate = true;

  return {
    manifest,
    numGuides,
    numStrands,
    segmentsPerStrand,
    guideRestRaw,
    guideNeighbors,
    strandBindings,
    strandWeights,
    guideRestTexture,
    strandDeltaTexture,
    strandTexWidth,
    strandTexHeight
  };
}
