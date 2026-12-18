import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { updateFailure, updateTransport } from './update-network.js';
import { pipeline } from 'node:stream/promises';
import {
  ACTIVE_RELEASE, CHANNEL_FILE, DESKTOP_RELEASES, FEED_FILE, PREVIOUS_RELEASE, VERSION_FILE,
  blobName, desktopInventory, githubReleaseUrls, hashFile, httpsUrl, isNewer, parseVersion, publicUpdateKey, signedManifest,
} from './update-format.js';

const RELEASE_ID = /^[a-f0-9]{32}$/;
const MAX_FEED_SIZE = 2_000_000;
const PUBLIC_REPOSITORY = 'GADCA/PaperThink';
const SEEN_NOTICE = 'last-seen-desktop-update.txt';

async function loadJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function request(fetcher, url, timeout) {
  const signal = AbortSignal.timeout(timeout);
  let target = httpsUrl(url);
  for (let i = 0; i < 6; i += 1) {
    const response = await fetcher(target, { redirect: 'manual', signal });
    if (response.ok && response.body) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400 || !location) {
      throw Object.assign(new Error('HTTP ' + response.status), { statusCode: response.status });
    }
    target = httpsUrl(new URL(location, target));
  }
  throw new Error('Too many redirects on update server');
}

async function readFeed(fetcher, url) {
  const response = await request(fetcher, url, 30_000);
  const chunks = [];
  let size = 0;
  for await (const block of response.body) {
    size += block.length;
    if (size > MAX_FEED_SIZE) throw new Error('Update manifest is too large');
    chunks.push(block);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function latestGitHubRelease(fetcher, repository) {
  const url = `https://api.github.com/repos/${repository}/releases/latest`;
  let release;
  try {
    release = await readFeed(fetcher, url);
  } catch (error) {
    if (error.statusCode === 404) return null;
    throw error;
  }
  if (release.draft || release.prerelease) return null;
  const tag = String(release.tag_name);
  return { tag, version: parseVersion(tag.replace(/^v/, '')).join('.') };
}

/** Source builds check release metadata but cannot install a signed snapshot. */
export function createPublicReleaseChecker(version, { fetcher: customFetch } = {}) {
  let state = { phase: 'idle', version, canInstall: false };
  let checking;
  function set(phase, details = {}) {
    state = { phase, version, canInstall: false, ...details };
    return { ...state };
  }
  async function checkLatest(route) {
    set('checking');
    try {
      const fetcher = customFetch || await updateTransport(route);
      const release = await latestGitHubRelease(fetcher, PUBLIC_REPOSITORY);
      if (!release) return set('unpublished');
      const { tag, version: availableVersion } = release;
      if (!isNewer(availableVersion, version)) return set('current');
      return set('available', {
        availableVersion,
        releaseUrl: `https://github.com/${PUBLIC_REPOSITORY}/releases/tag/${tag}`,
      });
    } catch (error) {
      return set('error', { failure: 'check', reason: updateFailure(error) });
    }
  }
  return {
    status: () => ({ ...state }),
    check(route) {
      if (!checking) checking = checkLatest(route).finally(() => { checking = null; });
      return checking;
    },
  };
}

async function downloadFile(fetcher, url, file, entry, onBytes) {
  const response = await request(fetcher, url, 240_000);
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(Readable.from(response.body), new Transform({
    transform(block, _encoding, done) {
      size += block.length;
      if (size > entry.size) return done(new Error('Unexpected update file size'));
      hash.update(block);
      onBytes(block.length);
      done(null, block);
    },
  }), createWriteStream(file, { flags: 'wx' }));
  if (size !== entry.size || hash.digest('hex') !== entry.sha256) {
    throw new Error('Update file checksum mismatch: ' + entry.path);
  }
}

async function writePointer(dir, name, value) {
  const temporary = path.join(dir, '.' + name + '-' + randomUUID());
  try {
    await fs.writeFile(temporary, value + '\n', { flag: 'wx' });
    await fs.rename(temporary, path.join(dir, name));
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function checkSnapshot(destination, manifest) {
  const entries = new Map((await desktopInventory(destination)).map((entry) => [entry.path, entry]));
  if (entries.size !== manifest.files.length || manifest.files.some((file) => entries.get(file.path)?.sha256 !== file.sha256)) {
    throw new Error('Staged desktop update does not match its manifest');
  }
}

// The first-launch notice and the settings page read the same bundled notes.
export async function readVersionNotes(appDir, version) {
  parseVersion(version);
  const notes = await fs.readFile(path.join(appDir, 'docs', 'RELEASE_NOTES_' + version + '.md'), 'utf8').catch(() => '');
  const changes = [];
  let section = '';
  for (const line of notes.split(/\r?\n/)) {
    if (/^##\s/.test(line)) section = line.slice(2).trim();
    const match = /^-\s+\*\*([^*]+)\*\*[。．.]?\s*(.+)$/.exec(line);
    if (!match || !['本版亮点','本版改动','新增功能','问题修复','体验优化'].includes(section)) continue;
    const change = { title: match[1].trim().slice(0,60), detail: match[2].replace(/`([^`]*)`/g,'$1').trim().slice(0,220) };
    if (section === '新增功能') change.group = 'features';
    if (section === '问题修复') change.group = 'fixes';
    if (section === '体验优化') change.group = 'improvements';
    changes.push(change);
    if (changes.length === 24) break;
  }
  return { version, changes };
}

async function readUpgradeNotice(root, snapshot, releases, current) {
  try {
    const readPointer = async (name) => (await fs.readFile(path.join(root, name), 'utf8')).trim();
    if (await readPointer(ACTIVE_RELEASE) !== current.id) return null;
    if (await readPointer(SEEN_NOTICE).catch(() => '') === current.id) return null;
    const id = await readPointer(PREVIOUS_RELEASE);
    if (!RELEASE_ID.test(id) || id === current.id) return null;
    const old = await loadJson(path.join(releases, id, VERSION_FILE));
    if (old.id !== id || !isNewer(current.version, old.version)) return null;
    return { id: current.id, ...await readVersionNotes(path.join(snapshot, 'app'), current.version) };
  } catch {
    return null;
  }
}

/** The process is rooted in a versioned Windows installation, never a paper project. */
export async function createDesktopUpdater(snapshot, { fetcher: customFetch, now = () => performance.now() } = {}) {
  snapshot = path.resolve(snapshot);
  const releases = path.dirname(snapshot);
  const root = path.dirname(releases);
  const running = path.basename(snapshot);
  if (path.basename(releases) !== DESKTOP_RELEASES || !RELEASE_ID.test(running)) return null;
  const current = await loadJson(path.join(snapshot, VERSION_FILE));
  parseVersion(current.version);
  if (current.id !== running) throw new Error('Invalid desktop installation metadata');
  let notice = await readUpgradeNotice(root, snapshot, releases, current);
  const channel = await loadJson(path.join(root, CHANNEL_FILE));
  const githubRepository = channel.githubRepository;
  let feedUrl, fileBaseUrl, key;
  if (githubRepository) {
    feedUrl = githubReleaseUrls(githubRepository).feed;
    key = publicUpdateKey(channel.publicKey);
  } else if (channel.feedUrl || channel.publicKey) {
    feedUrl = httpsUrl(channel.feedUrl);
    fileBaseUrl = httpsUrl(channel.fileBaseUrl || new URL('.', feedUrl));
    if (!fileBaseUrl.pathname.endsWith('/') || fileBaseUrl.search) throw new Error('Invalid update files directory');
    key = publicUpdateKey(channel.publicKey);
  }
  let target;
  let checkWork, installWork;
  let state = { phase: feedUrl ? 'idle' : 'unconfigured', version: current.version, canInstall: Boolean(feedUrl) };
  // Keep a short, bounded history of network bytes. Polling also ages out idle transfers.
  const samples = [];
  let startedAt;
  function status() {
    if (state.phase !== 'downloading') return { ...state };
    const time = now();
    while (samples.length && samples[0].time <= time - 2000) samples.shift();
    const elapsed = Math.min(2000, Math.max(250, time - startedAt));
    const recent = samples.reduce((sum, sample) => sum + sample.bytes, 0);
    return { ...state, bytesPerSecond: Math.round(recent * 1000 / elapsed) };
  }
  function set(phase, extra = {}) {
    state = { version: current.version, phase, canInstall: true, ...extra };
    return status();
  }
  const activeId = async () => (await fs.readFile(path.join(root, ACTIVE_RELEASE), 'utf8')).trim();
  function description(plan) {
    return { availableVersion: plan.manifest.version, bytes: plan.bytes, downloadFiles: plan.downloadFiles, reusedFiles: plan.reusedFiles };
  }

  async function collectUpdate(route) {
    target = null;
    set('checking');
    try {
      const selected = await activeId();
      if (selected !== running) {
        if (!RELEASE_ID.test(selected)) throw new Error('Invalid active desktop release');
        const next = await loadJson(path.join(releases, selected, VERSION_FILE));
        return set('ready', { availableVersion: next.version });
      }
      const fetcher = customFetch || await updateTransport(route);
      const release = githubRepository ? await latestGitHubRelease(fetcher, githubRepository) : null;
      if (githubRepository && !release) return set('unpublished');
      if (release && !isNewer(release.version, current.version)) return set('current');
      if (release && release.tag !== `v${release.version}`) throw new Error('Unexpected desktop release tag');
      const filesUrl = release ? githubReleaseUrls(githubRepository, release.version).files : fileBaseUrl;
      const envelope = await readFeed(fetcher, release ? new URL(FEED_FILE, filesUrl) : feedUrl);
      const manifest = signedManifest(envelope, key);
      if (release && manifest.version !== release.version) throw new Error('Update manifest does not match its GitHub release');
      if (!isNewer(manifest.version, current.version)) return set('current');
      const local = new Map((await desktopInventory(snapshot)).map((entry) => [entry.sha256, entry.path]));
      const missing = new Map(manifest.files.filter((entry) => !local.has(entry.sha256)).map((entry) => [entry.sha256, entry.size]));
      target = {
        manifest, local, bytes: Array.from(missing.values()).reduce((sum, size) => sum + size, 0),
        filesUrl, fetcher,
        downloadFiles: missing.size, reusedFiles: manifest.files.filter((entry) => local.has(entry.sha256)).length,
      };
      return set('available', description(target));
    } catch (error) {
      return set('error', { failure: 'check', reason: updateFailure(error) });
    }
  }

  async function stageUpdate(plan) {
    const destination = path.join(releases, plan.manifest.id);
    const stage = await fs.mkdtemp(path.join(releases, '.update-'));
    const local = new Map(Array.from(plan.local, ([hash, file]) => [hash, path.join(snapshot, file)]));
    let received = 0;
    function progress(bytes) {
      const time = now();
      const last = samples.at(-1);
      if (last && time - last.time < 100) last.bytes += bytes;
      else samples.push({ time, bytes });
      received += bytes;
      set('downloading', { ...description(plan), received });
    }
    try {
      for (const entry of plan.manifest.files) {
        const file = path.join(stage, entry.path);
        await fs.mkdir(path.dirname(file), { recursive: true });
        const cached = local.get(entry.sha256);
        if (cached) {
          await fs.copyFile(cached, file);
          if (await hashFile(file) !== entry.sha256) throw new Error('Installed file changed during update');
        } else {
          const before = received;
          for (let attempt = 0; ; attempt++) {
            try {
              await downloadFile(plan.fetcher, new URL(blobName(entry.sha256), plan.filesUrl), file, entry, progress);
              break;
            } catch (error) {
              const transient = ['connection','timeout'].includes(updateFailure(error)) ||
                [408, 502, 503, 504].includes(error.statusCode);
              if (!transient || attempt >= 2) throw error;
              // Only discard the incomplete blob inside this unique staging directory.
              await fs.rm(file, { force:true });
              received = before;
              set('downloading', { ...description(plan), received });
              await delay(500 * (attempt + 1));
            }
          }
          local.set(entry.sha256, file);
        }
      }
      await fs.writeFile(path.join(stage, VERSION_FILE), JSON.stringify({ version: plan.manifest.version, id: plan.manifest.id }));
      // A crash between creating the snapshot and changing the pointer leaves a
      // complete, reusable version. The running version's files are immutable.
      try {
        await fs.rename(stage, destination);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
        await checkSnapshot(destination, plan.manifest);
        const metadata = await loadJson(path.join(destination, VERSION_FILE));
        if (metadata.id !== plan.manifest.id || metadata.version !== plan.manifest.version) throw error;
      }
      if (await activeId() !== running) throw new Error('Active desktop release changed during update');
      await writePointer(root, PREVIOUS_RELEASE, running);
      await writePointer(root, ACTIVE_RELEASE, plan.manifest.id);
      target = null;
      set('ready', description(plan));
    } finally {
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    status,
    notice: () => notice,
    async acknowledgeNotice(id) {
      if (!notice || id !== notice.id) return { acknowledged: false };
      await writePointer(root, SEEN_NOTICE, id);
      notice = null;
      return { acknowledged: true };
    },
    check(route) {
      if (!feedUrl || installWork || state.phase === 'ready') return Promise.resolve(status());
      if (!checkWork) checkWork = collectUpdate(route).finally(() => { checkWork = null; });
      return checkWork;
    },
    download() {
      if (!target || checkWork || installWork) return status();
      const plan = target;
      samples.length = 0;
      startedAt = now();
      set('downloading', { ...description(plan), received: 0 });
      installWork = stageUpdate(plan)
        .catch(error => set('error', { ...description(plan), failure: 'download', reason:updateFailure(error) }))
        .finally(() => { installWork = null; });
      return status();
    },
  };
}
