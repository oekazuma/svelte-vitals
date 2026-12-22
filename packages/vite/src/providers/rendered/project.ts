import { access, readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { type Detection } from '@svelte-vitals/core';
import {
  ROBOTS_SOURCE_PATHS,
  SITEMAP_SOURCE_PATHS,
  SVELTE_CONFIG_FILES,
  VITE_CONFIG_FILES,
  resolveKitAliases,
  withPackageImports,
  withWorkspacePackages,
  resolveKitPathsBase,
  resolveKitCsrfDisabled,
  resolveKitHashRouter,
  servesRootFile,
  type Project
} from '@svelte-vitals/core/internal';
import { createNodeRuntime, findWorkspacePackages } from 'svelte-vitals';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function existsAny(cwd: string, paths: readonly string[]): Promise<boolean> {
  const found = await Promise.all(paths.map((p) => exists(join(cwd, p))));
  return found.some(Boolean);
}

async function robotsRefsSitemap(cwd: string): Promise<boolean | undefined> {
  try {
    return /^\s*sitemap:/im.test(await readFile(join(cwd, 'static/robots.txt'), 'utf8'));
  } catch {
    return undefined; // endpoint / absent / unreadable — don't guess
  }
}

async function routeEndpoints(cwd: string): Promise<string[]> {
  try {
    const entries = await readdir(join(cwd, 'src/routes'), { recursive: true });
    return entries.map((e) => `src/routes/${e.split(sep).join('/')}`);
  } catch {
    return [];
  }
}

/** First existing config candidate with its source — same "only the first is loaded" rule as the CLI provider. */
async function readFirstConfig(
  cwd: string,
  files: readonly string[]
): Promise<{ file: string; source: string } | undefined> {
  for (const file of files) {
    const path = join(cwd, file);
    if (!(await exists(path))) continue;
    try {
      return { file, source: await readFile(path, 'utf8') };
    } catch {
      return undefined; // unreadable config — don't guess
    }
  }
  return undefined;
}

/** The Vite config file Vite loaded, as a path relative to `cwd`. */
async function readViteConfig(cwd: string, file: string): Promise<{ file: string; source: string } | undefined> {
  try {
    return { file: relative(cwd, file).split(sep).join('/'), source: await readFile(file, 'utf8') };
  } catch {
    return undefined;
  }
}

/**
 * Project facts for plugin mode: robots/sitemap from source, htmlLang from rendered HTML. `viteConfigFile` is the
 * config Vite loaded, which `--config` can make another than the first conventional one, or `null` when it loaded none.
 */
export async function collectRenderedProject(
  cwd: string,
  htmlLang: Detection,
  viteConfigFile?: string | null
): Promise<Project> {
  const [hasRobotsFile, hasSitemapFile, endpoints, viteConfig, svelteConfig, packageJson] = await Promise.all([
    existsAny(cwd, ROBOTS_SOURCE_PATHS),
    existsAny(cwd, SITEMAP_SOURCE_PATHS),
    routeEndpoints(cwd),
    viteConfigFile === undefined
      ? readFirstConfig(cwd, VITE_CONFIG_FILES)
      : viteConfigFile === null
        ? undefined
        : readViteConfig(cwd, viteConfigFile),
    readFirstConfig(cwd, SVELTE_CONFIG_FILES),
    readFirstConfig(cwd, ['package.json'])
  ]);
  const robotsReferencesSitemap = await robotsRefsSitemap(cwd);
  // The `sveltekit()` options of a loaded config this read missed would outrank svelte.config.
  const kitConfig = viteConfigFile && !viteConfig ? undefined : svelteConfig;
  const kitPathsBase = resolveKitPathsBase(viteConfig, kitConfig);
  const csrfDisabled = resolveKitCsrfDisabled(viteConfig, kitConfig);
  const kitAliases = withPackageImports(resolveKitAliases(viteConfig, kitConfig), packageJson?.source);
  const componentAliases = withWorkspacePackages(
    kitAliases,
    await findWorkspacePackages(createNodeRuntime(), cwd, packageJson?.source)
  );
  return {
    hasRobotsTxt: hasRobotsFile || endpoints.some((p) => servesRootFile(p, 'robots.txt')),
    hasSitemap: hasSitemapFile || endpoints.some((p) => servesRootFile(p, 'sitemap.xml')),
    htmlLang,
    ...(robotsReferencesSitemap !== undefined ? { robotsReferencesSitemap } : {}),
    ...(kitPathsBase ? { kitPathsBase } : {}),
    ...(resolveKitHashRouter(viteConfig, kitConfig) ? { kitHashRouter: true as const } : {}),
    ...(csrfDisabled ? { csrfDisabled } : {}),
    ...(kitAliases ? { kitAliases } : {}),
    ...(componentAliases !== kitAliases ? { componentAliases } : {})
  };
}
