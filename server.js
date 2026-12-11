#!/usr/bin/env node
/**
 * PaperThink standalone local web server.
 *
 * Usage:
 *   node server.js                        # listen on http://127.0.0.1:4318
 *   node server.js --open                 # listen and open default browser
 *   node server.js --port 8080            # custom port (or env PORT=8080)
 *   node server.js --project F:\path\dir  # open a paper folder immediately
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { createPaperThinkHandler } from './lib/host/rpc.js';
import { createLegalGate } from './lib/host/legal.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4318;
const MAX_PORT_TRIES = 20;

function parseArgs(argv) {
  const opts = {
    host: process.env.PAPERREAD_HOST || DEFAULT_HOST,
    port: process.env.PORT ? Number(process.env.PORT) : DEFAULT_PORT,
    explicitPort: Boolean(process.env.PORT),
    open: false,
    project: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--open' || arg === '-o') {
      opts.open = true;
    } else if (arg === '--no-open') {
      opts.open = false;
    } else if (arg === '--port' || arg === '-p') {
      opts.port = Number(argv[++i]);
      opts.explicitPort = true;
    } else if (arg.startsWith('--port=')) {
      opts.port = Number(arg.slice('--port='.length));
      opts.explicitPort = true;
    } else if (arg === '--host') {
      opts.host = String(argv[++i] || DEFAULT_HOST);
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length) || DEFAULT_HOST;
    } else if (arg === '--project') {
      opts.project = String(argv[++i] || '');
    } else if (arg.startsWith('--project=')) {
      opts.project = arg.slice('--project='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'PaperThink — 独立本地 LaTeX 论文阅读器',
          '',
          '用法:',
          '  node server.js [选项]',
          '',
          '选项:',
          `  --port, -p <port>   监听端口（默认 ${DEFAULT_PORT}，被占用时自动顺延）`,
          `  --host <host>       监听地址（默认 ${DEFAULT_HOST}）`,
          '  --open, -o          启动后自动在默认浏览器中打开页面',
          '  --no-open           仅启动服务，不自动打开浏览器',
          '  --project <dir>     启动后自动打开指定论文目录',
          '  --help, -h          显示此帮助',
        ].join('\n'),
      );
      process.exit(0);
    }
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    opts.port = DEFAULT_PORT;
  }
  return opts;
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
    } else if (process.platform === 'darwin') {
      execFile('open', [url], () => {});
    } else {
      execFile('xdg-open', [url], () => {});
    }
  } catch {
    /* best effort */
  }
}

function listenWithFallback(server, host, startPort, explicitPort) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const maxAttempts = explicitPort || startPort === 0 ? 1 : MAX_PORT_TRIES;

    function tryListen(port) {
      const onError = (error) => {
        server.removeListener('listening', onListening);
        if (error && error.code === 'EADDRINUSE' && attempt + 1 < maxAttempts) {
          attempt++;
          tryListen(startPort + attempt);
          return;
        }
        reject(error);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        const addr = server.address();
        resolve(addr && typeof addr === 'object' ? addr.port : port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    }

    tryListen(startPort);
  });
}

export async function startServer(customOpts = {}) {
  const opts = { ...parseArgs([]), ...customOpts };
  let activeOrigin = '';
  const handler = createPaperThinkHandler({
    getOrigin: () => activeOrigin,
    initialProject: opts.project || '',
    desktopSession: opts.desktopSession || '',
    updates: opts.updates,
    legal: await createLegalGate(),
  });

  const server = http.createServer((req, res) => {
    handler(req, res).catch((error) => {
      try {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        }
        if (!res.writableEnded) {
          res.end(`Internal Server Error: ${error && error.message ? error.message : error}`);
        }
      } catch {
        /* ignore */
      }
    });
  });

  const actualPort = await listenWithFallback(server, opts.host, opts.port, opts.explicitPort);
  const displayHost = opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host;
  activeOrigin = `http://${displayHost}:${actualPort}`;
  const launchUrl = opts.project
    ? `${activeOrigin}/?project=${encodeURIComponent(opts.project)}`
    : activeOrigin;

  return {
    server,
    port: actualPort,
    host: opts.host,
    origin: activeOrigin,
    url: launchUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(() => handler.close().finally(resolve));
      }),
  };
}

async function probeExisting(host, port) {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const origin = `http://${displayHost}:${port}`;
  try {
    const res = await fetch(`${origin}/paperread/assets/health`, { signal: AbortSignal.timeout(600) });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? origin : null;
  } catch {
    return null;
  }
}

// Direct CLI execution (case-insensitive path comparison on Windows so drive letter casing never mismatches)
const isMain = (() => {
  if (!process.argv[1]) return false;
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  const entryPath = path.resolve(process.argv[1]);
  return process.platform === 'win32'
    ? selfPath.toLowerCase() === entryPath.toLowerCase()
    : selfPath === entryPath;
})();
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  (async () => {
    // When launched with --open and default port, reuse an already-running instance cleanly
    if (opts.open && !opts.explicitPort && opts.port === DEFAULT_PORT) {
      const existing = await probeExisting(opts.host, opts.port);
      if (existing) {
        const launchUrl = opts.project
          ? `${existing}/?project=${encodeURIComponent(opts.project)}`
          : existing;
        console.log(`[PaperThink] 检测到本地服务已在运行，正在打开: ${launchUrl}`);
        openBrowser(launchUrl);
        return;
      }
    }
    const { url, port } = await startServer(opts);
    console.log('');
    console.log('======================================================');
    console.log('  PaperThink 独立论文阅读器已启动');
    console.log(`  网页入口: ${url}`);
    console.log(`  监听端口: ${port} (按 Ctrl+C 停止服务)`);
    console.log('======================================================');
    console.log('');
    if (opts.open) openBrowser(url);
  })().catch((error) => {
    console.error(`[PaperThink] 启动失败: ${error && error.message ? error.message : error}`);
    process.exit(1);
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      process.exit(0);
    });
  }
}
