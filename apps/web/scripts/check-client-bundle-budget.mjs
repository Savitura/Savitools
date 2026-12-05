import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const BUDGETS = {
  sharedWarning: 500 * 1024,
  sharedFailure: 1024 * 1024,
  routeWarning: 750 * 1024,
  routeFailure: 1536 * 1024,
};

const buildDirectory = path.resolve(process.argv[2] ?? 'apps/web/.next');
const staticDirectory = path.resolve(buildDirectory, 'static');

async function readManifest(name) {
  const filePath = path.join(buildDirectory, name);
  let contents;
  try {
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read Next.js manifest ${filePath}: ${error.message}`);
  }

  try {
    return JSON.parse(contents);
  } catch (error) {
    throw new Error(`Invalid JSON in Next.js manifest ${filePath}: ${error.message}`);
  }
}

function assertPages(manifest, name) {
  if (!manifest || typeof manifest.pages !== 'object' || manifest.pages === null) {
    throw new Error(`Next.js manifest ${name} does not contain a pages map`);
  }
  return manifest.pages;
}

async function getJavaScriptSize(asset) {
  if (typeof asset !== 'string' || !asset.endsWith('.js')) return null;

  const filePath = path.resolve(buildDirectory, asset);
  if (!filePath.startsWith(`${staticDirectory}${path.sep}`)) {
    throw new Error(`Unexpected client asset path in Next.js manifest: ${asset}`);
  }

  try {
    return (await stat(filePath)).size;
  } catch (error) {
    throw new Error(`Cannot stat client asset ${filePath}: ${error.message}`);
  }
}

function formatSize(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

async function main() {
  const legacyManifest = await readManifest('build-manifest.json');
  const appManifest = await readManifest('app-build-manifest.json');
  if (!Array.isArray(legacyManifest.rootMainFiles)) {
    throw new Error('Next.js build-manifest.json does not contain rootMainFiles');
  }
  const pages = assertPages(legacyManifest, 'build-manifest.json');
  const appPages = assertPages(appManifest, 'app-build-manifest.json');
  const routers = [
    {
      name: 'Pages Router',
      pages,
      rootFiles: pages['/_app'] ?? [],
    },
    {
      name: 'App Router',
      pages: appPages,
      rootFiles: legacyManifest.rootMainFiles,
    },
  ];
  const fileSizes = new Map();
  const sortedRoutes = [];
  let sharedSize = 0;

  async function sizeOf(files) {
    let size = 0;
    for (const file of files) {
      if (!fileSizes.has(file)) fileSizes.set(file, await getJavaScriptSize(file));
      size += fileSizes.get(file);
    }
    return size;
  }

  function jsFiles(files, label) {
    if (!Array.isArray(files) || files.some((file) => typeof file !== 'string')) {
      throw new Error(`Invalid asset list for ${label}`);
    }
    return files.filter((file) => file.endsWith('.js'));
  }

  for (const router of routers) {
    const rootFiles = jsFiles(router.rootFiles, `${router.name} root`);
    let commonFiles;
    for (const [route, files] of Object.entries(router.pages)) {
      if (router.name === 'Pages Router' && /^\/(?:_app|_error|_document)$/.test(route)) {
        continue;
      }
      const assets = new Set([...rootFiles, ...jsFiles(files, `${router.name} ${route}`)]);
      sortedRoutes.push({ route, size: await sizeOf(assets) });
      // "Shared" is the common initial payload, not the union of chunks reused
      // by any two pages (such as the localized and default URLs of one tool).
      commonFiles = commonFiles
        ? new Set([...commonFiles].filter((file) => assets.has(file)))
        : assets;
    }
    // A visitor loads only one router's bootstrap. Budget the larger shared
    // payload instead of combining separate entry points into one bundle.
    if (commonFiles) {
      sharedSize = Math.max(sharedSize, await sizeOf(commonFiles));
    }
  }

  if (sortedRoutes.length === 0) {
    throw new Error('No Next.js routes found in build manifests');
  }
  let failed = false;
  let warned = false;

  console.log(`Shared client JavaScript: ${formatSize(sharedSize)}`);
  if (sharedSize > BUDGETS.sharedFailure) {
    console.error(`::error::Shared client bundle exceeds ${formatSize(BUDGETS.sharedFailure)}`);
    failed = true;
  } else if (sharedSize > BUDGETS.sharedWarning) {
    console.warn(`::warning::Shared client bundle exceeds ${formatSize(BUDGETS.sharedWarning)}`);
    warned = true;
  }

  sortedRoutes.sort((left, right) => right.size - left.size);

  for (const { route, size } of sortedRoutes) {
    console.log(`${route}: ${formatSize(size)}`);
    if (size > BUDGETS.routeFailure) {
      console.error(`::error::Route ${route} exceeds ${formatSize(BUDGETS.routeFailure)}`);
      failed = true;
    } else if (size > BUDGETS.routeWarning) {
      console.warn(`::warning::Route ${route} exceeds ${formatSize(BUDGETS.routeWarning)}`);
      warned = true;
    }
  }

  if (failed) process.exitCode = 1;
  else if (!warned) console.log('All client bundle budgets are within the warning thresholds.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
