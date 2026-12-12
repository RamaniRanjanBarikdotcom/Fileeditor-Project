import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const containers = [
  { app: 'api', workspace: '@docconv/api', directory: 'api', target: 'api-runtime' },
  { app: 'blog-studio-api', workspace: '@docconv/blog-studio-api', directory: 'api', target: 'blog-runtime' },
  { app: 'web', workspace: 'web', directory: 'web', target: 'runtime' },
  { app: 'worker', workspace: '@docconv/worker', directory: 'worker', target: 'runtime' },
];

export function containerMatrix(affected, changed) {
  const files = changed.map((file) => file.replace(/^document-platform\//, ''));
  const all = files.some((file) => ['.dockerignore', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package.json',
    'turbo.json', 'tsconfig.base.json'].includes(file));
  return containers.flatMap(({ app, workspace, directory, target }) => {
    const dockerfile = `apps/${directory}/Dockerfile`;
    const hit = all || affected.includes(workspace) || files.includes(dockerfile) ||
      directory === 'api' && affected.includes('@docconv/api') ||
      app === 'worker' && files.some((file) => file.startsWith('apps/api/prisma/'));
    return hit ? [{ app, dockerfile, target }] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dryRun, changedFiles] = process.argv.slice(2);
  const { packages } = JSON.parse(readFileSync(dryRun, 'utf8'));
  const changed = readFileSync(changedFiles, 'utf8').split('\0').filter(Boolean);
  process.stdout.write(JSON.stringify(containerMatrix(packages, changed)));
}
