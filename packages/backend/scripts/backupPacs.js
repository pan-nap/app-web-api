import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_NAME = 'manifest.json';
const BACKUP_FORMAT = 'pacs-backup';

function usage() {
  console.log(`Usage: node scripts/backupPacs.js --output <new-backup-directory>

Creates a MySQL dump and copies uploads/pacs, orthanc/storage and orthanc/db.
The destination must not exist. Stop backend and Orthanc before backing up.
Required environment: DB_HOST, DB_USER, DB_PASSWORD, DB_NAME.
Optional environment: MYSQLDUMP_PATH, PACS_STORAGE_DIR, ORTHANC_STORAGE_DIR,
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
    if (argument === '--output') {
      if (options.output !== undefined) throw new Error('--output may only be specified once');
      options.output = argv[++index];
      if (!options.output || options.output.startsWith('--')) {
        throw new Error('--output requires a directory path');
      }
      continue;
    }
    if (argument.startsWith('--output=')) {
      if (options.output !== undefined) throw new Error('--output may only be specified once');
      options.output = argument.slice('--output='.length);
      if (!options.output) throw new Error('--output requires a directory path');
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  return options;
}

function requiredEnvironment(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function databaseConfig() {
  const name = requiredEnvironment('DB_NAME');
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error('DB_NAME must contain only letters, numbers and underscores');
  }
  return {
    host: requiredEnvironment('DB_HOST'),
    user: requiredEnvironment('DB_USER'),
    password: requiredEnvironment('DB_PASSWORD'),
    name,
  };
}

function dataDirectories() {
  return [
    {
      key: 'uploads-pacs',
      source: path.resolve(process.env.PACS_STORAGE_DIR || path.join(backendRoot, 'uploads', 'pacs')),
      destination: path.join('files', 'uploads', 'pacs'),
    },
    {
      key: 'orthanc-storage',
      source: path.resolve(process.env.ORTHANC_STORAGE_DIR || path.join(backendRoot, 'orthanc', 'storage')),
      destination: path.join('files', 'orthanc', 'storage'),
    },
    {
      key: 'orthanc-db',
      source: path.resolve(process.env.ORTHANC_INDEX_DIR || path.join(backendRoot, 'orthanc', 'db')),
      destination: path.join('files', 'orthanc', 'db'),
    },
  ];
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function existingDirectory(directory, label) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a real directory: ${directory}`);
  }
  return fs.realpath(directory);
}

async function collectTree(root, relativeDirectory = '') {
  const directories = [];
  const files = [];
  const current = path.join(root, relativeDirectory);
  const entries = await fs.readdir(current, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of entries) {
    const relative = path.posix.join(relativeDirectory.split(path.sep).join('/'), entry.name);
    const absolute = path.join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in backups: ${absolute}`);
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

function redact(message, password) {
  return message.split(password).join('[REDACTED]');
}

function runMysqldump(database, dumpPath) {
  const executable = process.env.MYSQLDUMP_PATH || 'mysqldump';
  const args = [
    `--host=${database.host}`,
    `--user=${database.user}`,
    '--single-transaction',
    '--quick',
    '--routines',
    '--events',
    '--triggers',
    '--no-tablespaces',
    '--default-character-set=utf8mb4',
    `--result-file=${dumpPath}`,
    '--databases',
    database.name,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: backendRoot,
      env: { ...process.env, MYSQL_PWD: database.password },
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => reject(new Error(`Cannot start ${executable}: ${error.message}`)));
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = redact(stderr.trim(), database.password);
      reject(new Error(`mysqldump failed (${signal || `exit ${code}`})${detail ? `: ${detail}` : ''}`));
    });
  });
}

async function prepareDestination(requestedOutput, sources) {
  const output = path.resolve(requestedOutput);
  for (const source of sources) {
    if (contains(output, source) || contains(source, output)) {
      throw new Error('Backup output must be separate from every source data directory');
    }
  }

  const parent = path.dirname(output);
  await fs.mkdir(parent, { recursive: true });
  const realParent = await fs.realpath(parent);
  const finalOutput = path.join(realParent, path.basename(output));
  try {
    await fs.lstat(finalOutput);
    throw new Error(`Backup output already exists: ${finalOutput}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  for (const source of sources) {
    if (contains(finalOutput, source) || contains(source, finalOutput)) {
      throw new Error('Backup output must be separate from every source data directory');
    }
  }
  return finalOutput;
}

export async function backupPacs(requestedOutput) {
  if (!requestedOutput) throw new Error('--output is required');
  const database = databaseConfig();
  const configuredSources = dataDirectories();
  const sources = [];
  for (const source of configuredSources) {
    sources.push({ ...source, source: await existingDirectory(source.source, source.key) });
  }

  const output = await prepareDestination(requestedOutput, sources);
  const staging = path.join(
    path.dirname(output),
    `.${path.basename(output)}.tmp-${process.pid}-${Date.now()}`
  );
  await fs.mkdir(staging, { recursive: true, mode: 0o700 });

  try {
    const dumpPath = path.join(staging, 'database.sql');
    await runMysqldump(database, dumpPath);
    const dumpStat = await fs.stat(dumpPath);
    if (!dumpStat.isFile() || dumpStat.size === 0) throw new Error('mysqldump produced an empty SQL file');

    for (const source of sources) {
      const destination = path.join(staging, source.destination);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.cp(source.source, destination, {
        recursive: true,
        force: false,
        errorOnExist: true,
        preserveTimestamps: true,
      });
    }

    const tree = await collectTree(staging);
    const files = [];
    for (const relative of tree.files.sort()) {
      const absolute = path.join(staging, relative);
      const stat = await fs.stat(absolute);
      files.push({ path: relative, size: stat.size, sha256: await sha256(absolute) });
    }
    const manifest = {
      format: BACKUP_FORMAT,
      version: 1,
      createdAt: new Date().toISOString(),
      database: { engine: 'mysql', name: database.name },
      sources: sources.map(({ key, destination }) => ({ key, path: destination.split(path.sep).join('/') })),
      directories: tree.directories.sort(),
      files,
    };
    await fs.writeFile(path.join(staging, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.rename(staging, output);
    console.log(`PACS backup created at ${output}`);
    return output;
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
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
      dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });
      await backupPacs(options.output);
    }
  } catch (error) {
    console.error(`PACS backup failed: ${error.message}`);
    process.exitCode = 1;
  }
}
