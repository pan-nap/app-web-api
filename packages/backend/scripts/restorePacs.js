import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(backendRoot, '..');
const MANIFEST_NAME = 'manifest.json';
const BACKUP_FORMAT = 'pacs-backup';
const CONFIRMATION = 'RESTORE';

const DATA_SPECS = [
  {
    key: 'uploads-pacs',
    backupRelative: 'files/uploads/pacs',
    targetRelative: path.join('packages', 'backend', 'uploads', 'pacs'),
    environment: 'PACS_STORAGE_DIR',
    defaultDirectory: () => path.join(backendRoot, 'uploads', 'pacs'),
  },
  {
    key: 'orthanc-storage',
    backupRelative: 'files/orthanc/storage',
    targetRelative: path.join('packages', 'backend', 'orthanc', 'storage'),
    environment: 'ORTHANC_STORAGE_DIR',
    defaultDirectory: () => path.join(backendRoot, 'orthanc', 'storage'),
  },
  {
    key: 'orthanc-db',
    backupRelative: 'files/orthanc/db',
    targetRelative: path.join('packages', 'backend', 'orthanc', 'db'),
    environment: 'ORTHANC_INDEX_DIR',
    defaultDirectory: () => path.join(backendRoot, 'orthanc', 'db'),
  },
];

function usage() {
  console.log(`Usage: node scripts/restorePacs.js --from <backup-directory> --confirm RESTORE [--target <repository-root>]

This is destructive. Stop backend and Orthanc before restoring.
Restore is refused unless the exact confirmation token RESTORE is supplied.
The backup manifest, checksums, database name and target repository are validated
before any database or filesystem change. Required environment: DB_HOST, DB_USER,
DB_PASSWORD, DB_NAME. Optional: MYSQL_PATH, PACS_STORAGE_DIR, ORTHANC_STORAGE_DIR,
ORTHANC_INDEX_DIR.`);
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
      continue;
    }
    const names = ['--from', '--target', '--confirm'];
    const matched = names.find((name) => argument === name || argument.startsWith(`${name}=`));
    if (!matched) throw new Error(`Unknown argument: ${argument}`);
    const key = matched.slice(2);
    if (options[key] !== undefined) throw new Error(`${matched} may only be specified once`);
    if (argument === matched) {
      options[key] = argv[++index];
      if (!options[key] || options[key].startsWith('--')) {
        throw new Error(`${matched} requires a value`);
      }
    } else {
      options[key] = argument.slice(matched.length + 1);
      if (!options[key]) throw new Error(`${matched} requires a value`);
    }
  }
  return options;
}

function requireConfirmation(confirmation) {
  if (confirmation !== CONFIRMATION) {
    throw new Error('Restore refused: supply exactly --confirm RESTORE');
  }
}

function requiredEnvironment(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function databaseConfig(expectedName) {
  const name = requiredEnvironment('DB_NAME');
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error('DB_NAME must contain only letters, numbers and underscores');
  }
  if (name !== expectedName) {
    throw new Error(`DB_NAME (${name}) does not match backup database (${expectedName})`);
  }
  return {
    host: requiredEnvironment('DB_HOST'),
    user: requiredEnvironment('DB_USER'),
    password: requiredEnvironment('DB_PASSWORD'),
    name,
  };
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function realDirectory(directory, label) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a real directory: ${directory}`);
  }
  return fs.realpath(directory);
}

async function collectTree(root, relativeDirectory = '', ignoreRootManifest = false) {
  const directories = [];
  const files = [];
  const current = path.join(root, relativeDirectory);
  const entries = await fs.readdir(current, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of entries) {
    if (ignoreRootManifest && relativeDirectory === '' && entry.name === MANIFEST_NAME) continue;
    const relative = path.posix.join(relativeDirectory.split(path.sep).join('/'), entry.name);
    const absolute = path.join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${absolute}`);
    if (entry.isDirectory()) {
      directories.push(relative);
      const nested = await collectTree(root, relative);
      directories.push(...nested.directories);
      files.push(...nested.files);
    } else if (entry.isFile()) {
      files.push(relative);
    } else {
      throw new Error(`Unsupported filesystem entry: ${absolute}`);
    }
  }
  return { directories, files };
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function safeRelativePath(value, label) {
  if (
    typeof value !== 'string' ||
    value === '' ||
    value.includes('\\') ||
    value.includes('\0') ||
    path.posix.isAbsolute(value) ||
    value !== path.posix.normalize(value) ||
    value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`${label} contains an unsafe path`);
  }
  return value;
}

function sameMembers(actual, expected, label) {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  if (actualSet.size !== actual.length || expectedSet.size !== expected.length) {
    throw new Error(`${label} contains duplicate entries`);
  }
  if (actualSet.size !== expectedSet.size || [...actualSet].some((entry) => !expectedSet.has(entry))) {
    throw new Error(`${label} does not match the backup manifest`);
  }
}

export async function validateBackup(requestedSource) {
  const source = await realDirectory(path.resolve(requestedSource), 'Backup source');
  const manifestPath = path.join(source, MANIFEST_NAME);
  const manifestStat = await fs.lstat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) {
    throw new Error('Backup manifest must be a regular file');
  }
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest.format !== BACKUP_FORMAT || manifest.version !== 1) {
    throw new Error('Unsupported backup format or version');
  }
  if (manifest.database?.engine !== 'mysql' || !/^[A-Za-z0-9_]+$/.test(manifest.database?.name || '')) {
    throw new Error('Backup manifest has an invalid database descriptor');
  }
  if (!Array.isArray(manifest.directories) || !Array.isArray(manifest.files)) {
    throw new Error('Backup manifest is incomplete');
  }

  const expectedDirectories = manifest.directories.map((entry) => safeRelativePath(entry, 'Manifest directory'));
  const expectedFiles = manifest.files.map((entry) => {
    if (!entry || typeof entry !== 'object') throw new Error('Backup manifest has an invalid file entry');
    const relative = safeRelativePath(entry.path, 'Manifest file');
    if (!Number.isSafeInteger(entry.size) || entry.size < 0 || !/^[a-f0-9]{64}$/.test(entry.sha256 || '')) {
      throw new Error(`Backup manifest has invalid metadata for ${relative}`);
    }
    return { ...entry, path: relative };
  });

  const actual = await collectTree(source, '', true);
  sameMembers(actual.directories, expectedDirectories, 'Backup directories');
  sameMembers(actual.files, expectedFiles.map((entry) => entry.path), 'Backup files');
  for (const required of DATA_SPECS.map((spec) => spec.backupRelative)) {
    if (!expectedDirectories.includes(required)) throw new Error(`Backup is missing ${required}`);
  }

  for (const expected of expectedFiles) {
    const absolute = path.join(source, ...expected.path.split('/'));
    const stat = await fs.stat(absolute);
    if (!stat.isFile() || stat.size !== expected.size) {
      throw new Error(`Backup file size mismatch: ${expected.path}`);
    }
    if (await sha256(absolute) !== expected.sha256) {
      throw new Error(`Backup checksum mismatch: ${expected.path}`);
    }
  }
  const dump = expectedFiles.find((entry) => entry.path === 'database.sql');
  if (!dump || dump.size === 0) throw new Error('Backup SQL dump is missing or empty');
  return { source, manifest };
}

async function assertNoSymlinkComponents(root, destination) {
  const relative = path.relative(root, destination);
  let current = root;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error(`Target path contains a symbolic link: ${current}`);
      if (current !== destination && !stat.isDirectory()) {
        throw new Error(`Target parent is not a directory: ${current}`);
      }
      if (current === destination && !stat.isDirectory()) {
        throw new Error(`Target data path is not a directory: ${current}`);
      }
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
  }
}

async function validateTarget(requestedTarget, source) {
  const target = await realDirectory(path.resolve(requestedTarget || repositoryRoot), 'Restore target');
  const rootPackage = JSON.parse(await fs.readFile(path.join(target, 'package.json'), 'utf8'));
  const backendPackage = JSON.parse(
    await fs.readFile(path.join(target, 'packages', 'backend', 'package.json'), 'utf8')
  );
  await fs.lstat(path.join(target, 'pnpm-workspace.yaml'));
  if (rootPackage.name !== 'huasu' || backendPackage.name !== 'hs-sf-backend') {
    throw new Error('Restore target is not the expected pnpm monorepo');
  }

  const destinations = DATA_SPECS.map((spec) => {
    const configured = process.env[spec.environment];
    const destination = configured
      ? path.resolve(configured)
      : path.resolve(target, spec.targetRelative);
    if (contains(source, destination) || contains(destination, source)) {
      throw new Error(`Restore target must be separate from the backup: ${destination}`);
    }
    return { ...spec, destination };
  });
  for (const spec of destinations) await assertNoSymlinkComponents(target, spec.destination);
  return { target, destinations };
}

function redact(message, password) {
  return message.split(password).join('[REDACTED]');
}

function runMysql(database, sqlPath) {
  const executable = process.env.MYSQL_PATH || 'mysql';
  const args = [
    `--host=${database.host}`,
    `--user=${database.user}`,
    `--default-character-set=utf8mb4`,
    '--binary-mode',
    database.name,
  ];
  return new Promise((resolve, reject) => {
    let settled = false;
    let stderr = '';
    const fail = (error) => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(error);
    };
    const child = spawn(executable, args, {
      cwd: backendRoot,
      env: { ...process.env, MYSQL_PWD: database.password },
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => fail(new Error(`Cannot start ${executable}: ${error.message}`)));
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve();
      } else {
        const detail = redact(stderr.trim(), database.password);
        reject(new Error(`mysql failed (${signal || `exit ${code}`})${detail ? `: ${detail}` : ''}`));
      }
    });
    pipeline(fs.createReadStream(sqlPath), child.stdin).catch(fail);
  });
}

async function stageFiles(validated, destinations, stagingRoot) {
  for (const spec of destinations) {
    const source = path.join(validated.source, ...spec.backupRelative.split('/'));
    const staged = path.join(stagingRoot, spec.key);
    await fs.cp(source, staged, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: true,
    });
  }
}

async function replaceDirectoryContents(staged, destination) {
  await fs.mkdir(destination, { recursive: true });
  const rollback = path.join(destination, `.pacs-restore-old-${process.pid}-${Date.now()}`);
  await fs.mkdir(rollback, { mode: 0o700 });
  const originalNames = (await fs.readdir(destination)).filter((name) => name !== path.basename(rollback));
  const installedNames = [];
  try {
    for (const name of originalNames) await fs.rename(path.join(destination, name), path.join(rollback, name));
    const stagedEntries = await fs.readdir(staged, { withFileTypes: true });
    for (const entry of stagedEntries) {
      await fs.cp(path.join(staged, entry.name), path.join(destination, entry.name), {
        recursive: true,
        force: false,
        errorOnExist: true,
        preserveTimestamps: true,
      });
      installedNames.push(entry.name);
    }
    return { destination, rollback, originalNames, installedNames };
  } catch (error) {
    for (const name of installedNames.reverse()) {
      await fs.rm(path.join(destination, name), { recursive: true, force: true });
    }
    for (const name of originalNames) {
      await fs.rename(path.join(rollback, name), path.join(destination, name));
    }
    await fs.rm(rollback, { recursive: true, force: true });
    throw error;
  }
}

async function rollbackReplacements(replacements) {
  for (const replacement of replacements.reverse()) {
    for (const name of replacement.installedNames) {
      await fs.rm(path.join(replacement.destination, name), { recursive: true, force: true });
    }
    for (const name of replacement.originalNames) {
      await fs.rename(path.join(replacement.rollback, name), path.join(replacement.destination, name));
    }
    await fs.rm(replacement.rollback, { recursive: true, force: true });
  }
}

export async function restorePacs({ from, target, confirm } = {}) {
  requireConfirmation(confirm);
  if (!from) throw new Error('--from is required');
  const validated = await validateBackup(from);
  const { destinations } = await validateTarget(target, validated.source);
  const database = databaseConfig(validated.manifest.database.name);
  const stagingRoot = await fs.mkdtemp(path.join(backendRoot, '.pacs-restore-'));
  const replacements = [];

  try {
    await stageFiles(validated, destinations, stagingRoot);
    console.log(`Restoring MySQL database ${database.name}`);
    await runMysql(database, path.join(validated.source, 'database.sql'));
    for (const spec of destinations) {
      replacements.push(await replaceDirectoryContents(path.join(stagingRoot, spec.key), spec.destination));
    }
    for (const replacement of replacements) {
      await fs.rm(replacement.rollback, { recursive: true, force: true });
    }
    console.log('PACS restore completed');
  } catch (error) {
    try {
      await rollbackReplacements(replacements);
    } catch (rollbackError) {
      error.message += `; filesystem rollback also failed: ${rollbackError.message}`;
    }
    if (replacements.length > 0) {
      error.message += '; the database import may already have completed, so verify database consistency';
    }
    throw error;
  } finally {
    await fs.rm(stagingRoot, { recursive: true, force: true });
  }
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    const options = parseOptions(process.argv.slice(2));
    if (options.help) {
      usage();
    } else {
      requireConfirmation(options.confirm);
      if (!options.from) throw new Error('--from is required');
      dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });
      await restorePacs(options);
    }
  } catch (error) {
    console.error(`PACS restore failed: ${error.message}`);
    process.exitCode = 1;
  }
}
