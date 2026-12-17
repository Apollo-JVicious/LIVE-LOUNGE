import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function parseSourceRoot(argv) {
  const idx = argv.indexOf('--src');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  return path.resolve(projectRoot, '..', 'hair-fluid-engine');
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function fileInfo(filePath) {
  const st = statSync(filePath);
  return {
    bytes: st.size,
    mtimeIso: st.mtime.toISOString(),
    sha256: sha256File(filePath),
  };
}

const GROOM_IDS = ['short_flow', 'bob_cut', 'wavy_flow', 'long_silk'];
const GROOM_FILES = ['groom.manifest.json', 'groom.hairbin'];
const ENGINE_FILES = [
  'HairGroomLoader.js',
  'HairFluidSystem.js',
  'HairFluidSolver.js',
  'HairStrandRenderer.js',
];

const sourceRoot = parseSourceRoot(process.argv.slice(2));
if (!existsSync(sourceRoot)) {
  console.error(`[sync:hair] Upstream StrandFluid 3D directory not found: ${sourceRoot}`);
  process.exit(1);
}

const syncManifestPath = path.join(projectRoot, 'src', 'beta', 'hair', 'strandfluid-sync.json');
let previousSync = null;
if (existsSync(syncManifestPath)) {
  try {
    previousSync = JSON.parse(readFileSync(syncManifestPath, 'utf8'));
  } catch {
    previousSync = null;
  }
}

// 1. Copy compiled groom binaries & manifests for all 4 grooms
const groomsSummary = {};
for (const groomId of GROOM_IDS) {
  const srcDir = path.join(sourceRoot, 'public', 'assets', 'grooms', groomId);
  const dstDir = path.join(projectRoot, 'public', 'assets', 'grooms', groomId);
  mkdirSync(dstDir, { recursive: true });
  groomsSummary[groomId] = {};

  for (const fname of GROOM_FILES) {
    const srcFile = path.join(srcDir, fname);
    const dstFile = path.join(dstDir, fname);
    if (!existsSync(srcFile)) {
      console.error(`[sync:hair] Missing upstream groom file: ${srcFile}`);
      process.exit(1);
    }
    copyFileSync(srcFile, dstFile);
    groomsSummary[groomId][fname] = fileInfo(dstFile);
  }
  const manifest = JSON.parse(readFileSync(path.join(dstDir, 'groom.manifest.json'), 'utf8'));
  console.log(
    `[sync:hair] Copied groom ${groomId}: guides=${manifest.numGuides}, strands=${manifest.numStrands}, segs=${manifest.segmentsPerStrand}`
  );
}

// 2. Copy verbatim HairGroomLoader.js (assetFetcher-aware upstream loader)
const srcLoader = path.join(sourceRoot, 'src', 'engine', 'HairGroomLoader.js');
const dstLoader = path.join(projectRoot, 'src', 'beta', 'hair', 'HairGroomLoader.js');
copyFileSync(srcLoader, dstLoader);
console.log('[sync:hair] Updated src/beta/hair/HairGroomLoader.js from upstream');

// 3. Record upstream hashes + highlight adapted engine files that changed upstream
const upstreamEngine = {};
const adaptedEngine = {};
const changedUpstreamFiles = [];

for (const fname of ENGINE_FILES) {
  const srcFile = path.join(sourceRoot, 'src', 'engine', fname);
  const dstFile = path.join(projectRoot, 'src', 'beta', 'hair', fname);
  const upInfo = fileInfo(srcFile);
  upstreamEngine[fname] = upInfo;
  if (existsSync(dstFile)) {
    adaptedEngine[fname] = fileInfo(dstFile);
  }
  const prevHash = previousSync?.upstreamEngine?.[fname]?.sha256;
  if (prevHash && prevHash !== upInfo.sha256) {
    changedUpstreamFiles.push(fname);
  }
}

const syncRecord = {
  sourceRoot,
  syncedAt: new Date().toISOString(),
  grooms: groomsSummary,
  upstreamEngine,
  adaptedEngine,
};

writeFileSync(syncManifestPath, `${JSON.stringify(syncRecord, null, 2)}\n`, 'utf8');
console.log(`[sync:hair] Wrote sync manifest -> src/beta/hair/strandfluid-sync.json`);
if (changedUpstreamFiles.length > 0) {
  console.log(
    `[sync:hair] Upstream engine files changed since last sync: ${changedUpstreamFiles.join(', ')}`
  );
} else if (previousSync) {
  console.log('[sync:hair] Upstream engine files unchanged since last sync.');
}
