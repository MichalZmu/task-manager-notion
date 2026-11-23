import { cp, mkdtemp, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { run } from './support.mjs';

export async function buildFrontend(frontend, env, signal) {
  // Build a snapshot so the same harness also works with a pinned companion revision
  // predating E2E setup. Local source and developer configuration remain untouched.
  const directory = await mkdtemp(resolve(tmpdir(), 'task-manager-e2e-'));
  try {
    for (const name of ['src', 'angular.json', 'package.json', 'tsconfig.json', 'tsconfig.app.json']) {
      await cp(resolve(frontend, name), resolve(directory, name), { recursive: true });
    }
    await symlink(resolve(frontend, 'node_modules'), resolve(directory, 'node_modules'), 'dir');
    const config = JSON.parse(await readFile(resolve(directory, 'angular.json'), 'utf8'));
    const project = config.projects['task-manager-notion-frontend'];
    const build = project.architect.build;
    build.configurations.e2e = { ...build.configurations.development,
      fileReplacements: [], sourceMap: false, outputPath: 'dist/task-manager-notion-frontend' };
    await writeFile(resolve(directory, 'angular.json'), JSON.stringify(config));
    await writeFile(resolve(directory, 'src/environments/environment.ts'),
      "export const environment = { apiUrl: '', googleClientId: '', publicDocumentsEnabled: false };\n");
    await run(process.execPath, [resolve(frontend, 'node_modules/@angular/cli/bin/ng.js'), 'build', '--configuration=e2e'],
      { cwd: directory, env: { ...env, CI: 'true' }, timeout: 180000, signal });
    return { directory: resolve(directory, 'dist/task-manager-notion-frontend/browser'), cleanup: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
