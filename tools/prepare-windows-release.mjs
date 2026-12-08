import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CHANNEL_FILE, FEED_FILE, VERSION_FILE, blobName, desktopInventory, githubReleaseUrls, httpsUrl,
  publicUpdateKey, sha256, validateManifest,
} from '../lib/host/update-format.js';

const [snapshot, output, version, channelFile, privateKeyFile] = process.argv.slice(2);
if (!snapshot || !output || !version) throw new Error('Usage: prepare-windows-release <snapshot> <output> <version> [channel.json signing-key.pem]');
if (Boolean(channelFile) !== Boolean(privateKeyFile)) throw new Error('Supply the HTTPS channel and publisher signing key together');

const channel = {};
let privateKey;
if (channelFile) {
  const config = JSON.parse((await fs.readFile(channelFile, 'utf8')).replace(/^\uFEFF/, ''));
  const publicKey = publicUpdateKey(config.publicKey);
  privateKey = createPrivateKey(await fs.readFile(privateKeyFile));
  if (!publicKey.equals(createPublicKey(privateKey))) throw new Error('Signing key differs from the configured publisher key');
  channel.publicKey = publicKey.export({ format: 'pem', type: 'spki' });
  if (config.githubRepository !== undefined) {
    if (config.feedUrl || config.fileBaseUrl) throw new Error('Choose GitHub Releases or a custom HTTPS update feed');
    githubReleaseUrls(config.githubRepository, version);
    channel.githubRepository = config.githubRepository;
  } else {
    channel.feedUrl = httpsUrl(config.feedUrl).href;
    if (config.fileBaseUrl) {
      const files = httpsUrl(config.fileBaseUrl);
      if (!files.pathname.endsWith('/') || files.search) throw new Error('The update files directory must end with a slash');
      channel.fileBaseUrl = files.href;
    }
  }
}

const manifest = validateManifest({
  schema: 1, product: 'PaperThink', platform: 'win-x64', version,
  files: await desktopInventory(snapshot),
});
const artifacts = new Map(manifest.files.map((entry) => [entry.sha256, entry]));
if (channel.githubRepository && artifacts.size + 5 > 1000) throw new Error('The release would exceed GitHub’s 1000 asset limit');
const payload = Buffer.from(JSON.stringify(manifest));
const id = sha256(payload).slice(0, 32);
await fs.writeFile(path.join(snapshot, VERSION_FILE), JSON.stringify({ version, id }), { flag: 'wx' });
await fs.writeFile(path.join(snapshot, CHANNEL_FILE), JSON.stringify(channel), { flag: 'wx' });
await fs.writeFile(path.join(output, 'release-index.json'), JSON.stringify({ id, ...manifest }, null, 2) + '\n', { flag: 'wx' });
if (privateKey) {
  const feed = path.join(output, 'updates');
  await fs.mkdir(feed);
  for (const entry of artifacts.values()) {
    await fs.copyFile(path.join(snapshot, entry.path), path.join(feed, blobName(entry.sha256)));
  }
  const signature = sign(null, payload, privateKey).toString('base64');
  await fs.writeFile(path.join(feed, FEED_FILE), JSON.stringify({ payload: payload.toString('base64'), signature }));
}
console.log('Prepared ' + manifest.files.length + ' Windows release files for ' + version + ' (' + id + ')');
