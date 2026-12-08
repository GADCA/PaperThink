import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const VERSION_FILE = 'desktop-version.json';
export const CHANNEL_FILE = 'update-channel.json';
export const ACTIVE_RELEASE = 'current-desktop-release.txt';
export const PREVIOUS_RELEASE = 'previous-desktop-release.txt';
export const DESKTOP_RELEASES = 'desktop-releases';
export const FEED_FILE = 'update-win-x64.json';
const REQUIRED = ['PaperThink.exe', 'runtime/node.exe', 'runtime/WebView2Loader.dll', 'app/desktop/backend.mjs', 'app/client.js'];
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const SHA256 = /^[a-f0-9]{64}$/;

export function parseVersion(value) {
  if (typeof value !== 'string' || !VERSION.test(value)) throw new Error('Invalid release version');
  return value.split('.').map(Number);
}

export function isNewer(candidate, installed) {
  const left = parseVersion(candidate);
  const right = parseVersion(installed);
  const first = left.findIndex((value, i) => value !== right[i]);
  return first >= 0 && left[first] > right[first];
}

export function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Update URL must use HTTPS');
  return url;
}

export function githubReleaseUrls(repository, version) {
  if (typeof repository !== 'string' || !/^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/i.test(repository) ||
      repository.endsWith('/.') || repository.endsWith('/..')) {
    throw new Error('GitHub release repository must be in owner/repo format');
  }
  const base = 'https://github.com/' + repository + '/releases/';
  return {
    feed: new URL('latest/download/' + FEED_FILE, base),
    files: version === undefined ? undefined : new URL('download/v' + parseVersion(version).join('.') + '/', base),
  };
}

export function publicUpdateKey(pem) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 update key is required');
  return key;
}

export function blobName(hash) {
  return 'file-' + hash;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Only program files can appear in a release. Forbid ambiguous Windows paths. */
export function releasePath(file) {
  if (typeof file !== 'string' || file.length > 220 ||
      !(file === 'PaperThink.exe' || /^(app|runtime)\//.test(file))) {
    throw new Error('Invalid path in desktop release');
  }
  if (file.split('/').some((part) => !/^[a-z\d_][a-z\d_. -]*$/i.test(part) || /[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:[. ]|$)/i.test(part))) {
    throw new Error('Ambiguous Windows path in desktop release');
  }
  return file;
}

export function validateManifest(manifest) {
  if (manifest?.schema !== 1 || manifest.product !== 'PaperThink' || manifest.platform !== 'win-x64' ||
      !Array.isArray(manifest.files) || manifest.files.length === 0 || manifest.files.length > 5000) {
    throw new Error('Invalid desktop update manifest');
  }
  parseVersion(manifest.version);
  const paths = new Set();
  const sizes = new Map();
  let total = 0;
  for (const entry of manifest.files) {
    const file = releasePath(entry?.path).toLowerCase();
    if (paths.has(file) || typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > 250_000_000 ||
        (sizes.has(entry.sha256) && sizes.get(entry.sha256) !== entry.size)) {
      throw new Error('Invalid file entry in desktop update manifest');
    }
    total += entry.size;
    paths.add(file);
    sizes.set(entry.sha256, entry.size);
  }
  if (total > 500_000_000 || REQUIRED.some((file) => !paths.has(file.toLowerCase()))) {
    throw new Error('Incomplete desktop update manifest');
  }
  for (const file of paths) {
    const parts = file.split('/');
    while (parts.length > 1) {
      parts.pop();
      if (paths.has(parts.join('/'))) throw new Error('Conflicting paths in desktop update manifest');
    }
  }
  return manifest;
}

export function signedManifest(envelope, key) {
  if (typeof envelope?.payload !== 'string' || typeof envelope.signature !== 'string') {
    throw new Error('Signed update manifest is missing');
  }
  const bytes = Buffer.from(envelope.payload, 'base64');
  const signature = Buffer.from(envelope.signature, 'base64');
  if (signature.length !== 64 || !verify(null, bytes, key, signature)) {
    throw new Error('Update manifest signature does not match the publisher key');
  }
  return { ...validateManifest(JSON.parse(bytes.toString('utf8'))), id: sha256(bytes).slice(0, 32) };
}

export async function desktopInventory(root) {
  const files = [];
  async function visit(relative) {
    const target = path.join(root, relative);
    const stat = await fs.lstat(target);
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(target)).sort()) await visit(relative + '/' + name);
    } else if (stat.isFile()) {
      files.push({ path: releasePath(relative), size: stat.size, sha256: await hashFile(target) });
    } else {
      throw new Error('Links or special files are not supported in desktop releases');
    }
  }
  for (const name of ['PaperThink.exe', 'app', 'runtime']) await visit(name);
  return files;
}
