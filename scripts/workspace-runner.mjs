import { glob, lstat, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashRecords, packageEntry } from './workspaces.mjs';

const normalize = (path) => path.replaceAll('\\', '/').replace(/\/$/, '');

function resolveDirectory(entryUrl, directory) {
  if (directory) return resolve(directory);
  if (entryUrl) return resolve(fileURLToPath(entryUrl), '../..');
  throw new Error('Workspace runner requires entryUrl or directory');
}

export function isMainModule(entryUrl) {
  return Boolean(
    process.argv[1] && resolve(process.argv[1]) === fileURLToPath(entryUrl),
  );
}

async function walkScopedTree(path, prefix, ignore, inputs = false) {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT')
      return [[prefix, Buffer.from('missing-directory')]];
    throw error;
  }
  const records = await Promise.all(
    entries.map(async (entry) => {
      const name = `${prefix}/${entry.name}`;
      if (inputs && ignore.includes(entry.name)) return [];
      if (entry.isSymbolicLink())
        throw new Error(`Unknown symbolic verification input: ${name}`);
      if (entry.isDirectory())
        return walkScopedTree(join(path, entry.name), name, ignore, inputs);
      if (entry.isFile())
        return [[name, await readFile(join(path, entry.name))]];
      throw new Error(`Unsupported verification input: ${name}`);
    }),
  );
  return records.flat();
}

export function createWorkspaceInspector({
  entryUrl,
  directory,
  outputDir,
  requiredOutputs = [],
  ignore = [],
  rootInputs,
  inputDirectories,
}) {
  if (!outputDir || typeof outputDir !== 'string') {
    throw new Error('Workspace inspector requires outputDir');
  }
  const defaultDirectory =
    directory || entryUrl ? resolveDirectory(entryUrl, directory) : undefined;
  const normalizedOutput = normalize(outputDir);
  const outputPrefix = `${normalizedOutput}/`;
  const normalizedRequired = requiredOutputs.map(normalize);

  if (inputDirectories || rootInputs) {
    const globs = rootInputs ?? [];
    const directories = inputDirectories ?? [];
    return async function inspect(owner = defaultDirectory) {
      if (!owner) throw new Error('Workspace inspector requires an owner path');
      const inputs = [];
      for await (const path of glob(globs, { cwd: owner })) {
        if (!(await lstat(join(owner, path))).isFile()) {
          throw new Error(`Unknown root input: ${path}`);
        }
        inputs.push([normalize(path), await readFile(join(owner, path))]);
      }
      inputs.push(
        ...(
          await Promise.all(
            directories.map((dir) =>
              walkScopedTree(join(owner, dir), dir, ignore, true),
            ),
          )
        ).flat(),
      );
      const outputs = await walkScopedTree(
        join(owner, normalizedOutput),
        normalizedOutput,
        ignore,
        false,
      );
      const ready = (
        await Promise.all(
          normalizedRequired.map(async (path) => {
            try {
              return (await lstat(join(owner, path))).isFile();
            } catch (error) {
              if (error.code === 'ENOENT') return false;
              throw error;
            }
          }),
        )
      ).every(Boolean);
      return {
        inputs: hashRecords(inputs),
        outputs: hashRecords(outputs),
        ready,
      };
    };
  }

  return async function inspect(owner = defaultDirectory) {
    if (!owner) throw new Error('Workspace inspector requires an owner path');
    const inputs = [];
    const outputs = [];
    async function walk(dir, prefix) {
      for (const item of await readdir(dir, { withFileTypes: true })) {
        if (!prefix && ignore.includes(item.name)) continue;
        const path = prefix ? `${prefix}/${item.name}` : item.name;
        const file = join(dir, item.name);
        if (item.isDirectory()) await walk(file, path);
        else if (item.isFile()) {
          (path.startsWith(outputPrefix) ? outputs : inputs).push([
            path,
            await readFile(file),
          ]);
        } else {
          throw new Error(`Unexpected build input: ${path}`);
        }
      }
    }
    await walk(owner, '');
    const ready = normalizedRequired.every((file) =>
      outputs.some(([path]) => path === file),
    );
    return {
      inputs: hashRecords(inputs),
      outputs: hashRecords(outputs),
      ready,
    };
  };
}

export async function collectTestFiles(directory, patterns) {
  const files = [];
  for await (const file of glob(patterns, { cwd: directory })) {
    if ((await lstat(join(directory, file))).isFile()) {
      files.push(normalize(file));
    }
  }
  return files.sort();
}

export async function runWorkspaceCheck({
  entryUrl,
  directory,
  root,
  name,
  mode = process.argv[2],
  selectors = process.argv.slice(3),
  inspect,
  testFiles,
  files,
  lock,
  commands,
}) {
  const ownerDirectory = resolveDirectory(entryUrl, directory);
  const repoRoot = root ? resolve(root) : resolve(ownerDirectory, '../..');
  const packageName =
    name ??
    JSON.parse(await readFile(join(ownerDirectory, 'package.json'), 'utf8'))
      .name;
  const ownerFiles =
    files ??
    (testFiles ? await collectTestFiles(ownerDirectory, testFiles) : []);
  const ownerLock =
    lock ?? join(ownerDirectory, '.artifacts', 'workflow', 'build.lock');

  await packageEntry({
    directory: ownerDirectory,
    root: repoRoot,
    name: packageName,
    mode,
    selectors,
    state: () => inspect(ownerDirectory),
    files: ownerFiles,
    lock: ownerLock,
    commands,
  });
}
