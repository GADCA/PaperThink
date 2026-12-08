import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openProject } from './project.js';
import { projectDataDirectory } from './data-directory.js';

const TEMPLATE = fileURLToPath(new URL('../../examples/guided-tour/', import.meta.url));
const DEMO_PREFIX = 'PaperThink-Demo-';

export function isDemoProject(root) {
  if (!root) return false;
  const project = path.resolve(root);
  return path.relative(os.tmpdir(), path.dirname(project)) === '' &&
    [DEMO_PREFIX, 'PaperRead-Demo-'].some((prefix) => path.basename(project).startsWith(prefix));
}

export async function demoWritingReply({ writingLocale }, context) {
  const before = 'A hardware experiment would need to account for both effects.';
  const after = 'A hardware experiment should measure the effects of actuator saturation and measurement noise separately.';
  const english = writingLocale === 'en';
  const reply = english ? 'The sample edit names the two effects a hardware study should measure.' :
    '把「两种影响」写具体，说明硬件实验要分别测量执行器饱和和测量噪声的影响。';
  const reviews = context.includes(before) ? [{ id: 'demo-writing', decision: 'modified', reply,
    originalLatex: before, proposedLatex: after,
    proposedZh: '硬件实验应分别测量执行器饱和和测量噪声的影响。' }] : [];
  return { content: JSON.stringify({ response: reply, reviews }) };
}

export async function createDemoProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), DEMO_PREFIX));
  try {
    await fs.cp(path.join(TEMPLATE, 'paper'), root, { recursive: true });
    const dataDir = projectDataDirectory(root);
    await fs.mkdir(dataDir);
    await fs.copyFile(path.join(TEMPLATE, 'review.json'), path.join(dataDir, 'annotations.json'));
    const [project, translations] = await Promise.all([
      openProject({ path: root }),
      fs.readFile(path.join(TEMPLATE, 'translations.json'), 'utf8').then(JSON.parse),
    ]);
    return { ...project, demo: { translations, baseline: 'previous.tex', reviewId: 'demo-review', writingId: 'demo-writing' } };
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
