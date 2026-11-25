import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(scriptDir, '..');
const templatePath = path.join(backendRoot, 'orthanc', 'orthanc.production.json');
const outputPath = path.join(
  backendRoot,
  'orthanc',
  'bin',
  'Configuration',
  'orthanc-runtime.json'
);

dotenv.config({ path: path.join(backendRoot, '.env'), quiet: true });

function required(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function requiredAbsolutePath(name) {
  const value = required(name);
  if (!path.isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path`);
  }
  return value;
}

export async function renderOrthancConfig() {
  const username = required('ORTHANC_USER');
  const password = required('ORTHANC_PASSWORD');
  const certificate = requiredAbsolutePath('ORTHANC_TLS_CERT');
  const key = requiredAbsolutePath('ORTHANC_TLS_KEY');

  if (path.resolve(certificate) === path.resolve(key)) {
    throw new Error('ORTHANC_TLS_CERT and ORTHANC_TLS_KEY must be different files');
  }

  const template = JSON.parse(await fs.readFile(templatePath, 'utf8'));
  if (template.AuthenticationEnabled !== true || template.SslEnabled !== true) {
    throw new Error('Production template must enable authentication and TLS');
  }

  template.RegisteredUsers = Object.assign(Object.create(null), {
    [username]: password,
  });
  template.SslCertificateFile = certificate;
  template.SslCertificateKeyFile = key;

  const serialized = `${JSON.stringify(template, null, 2)}\n`;
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const temporaryPath = `${outputPath}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporaryPath, outputPath);
    // The Orthanc container runs as UID/GID 999 and reads this bind-mounted file.
    await fs.chmod(outputPath, 0o640);
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }

  // Never log the rendered document, environment values, or credentials.
  console.log(`Orthanc runtime configuration written to ${outputPath}`);
  return outputPath;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  renderOrthancConfig().catch((error) => {
    console.error(`Orthanc configuration rendering failed: ${error.message}`);
    process.exitCode = 1;
  });
}
