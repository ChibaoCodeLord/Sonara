import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = path.join(rootDir, 'Backend');
const frontendDir = path.join(rootDir, 'Frontend', 'website');
const qbhDir = path.join(rootDir, 'qbh_ai');
const externalQbhDataDir = path.resolve(rootDir, '..', 'Sonara_Outside', 'qbh_data');
const qbhDataDir = process.env.QBH_DATA_DIR
  ? path.resolve(process.env.QBH_DATA_DIR)
  : fs.existsSync(externalQbhDataDir)
    ? externalQbhDataDir
    : qbhDir;

const args = process.argv.slice(2);
const onlyFlagIdx = args.indexOf('--only');
const onlyTarget = onlyFlagIdx >= 0 ? args[onlyFlagIdx + 1] : null;

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function resolvePythonBin() {
  const venvCandidates = [
    path.join(qbhDir, '.venv', 'Scripts', 'python.exe'),
    path.join(qbhDir, '.venv', 'bin', 'python'),
  ];
  for (const p of venvCandidates) {
    if (fs.existsSync(p)) {
      try {
        execSync(`"${p}" --version`, { stdio: 'ignore' });
        return p;
      } catch {}
    }
  }
  return isWin ? 'python' : 'python3';
}

const services = [
  {
    key: 'backend',
    label: 'BACKEND ',
    color: '\x1b[36m',
    cwd: backendDir,
    cmd: npmCmd,
    cmdArgs: ['run', 'dev'],
  },
  {
    key: 'frontend',
    label: 'FRONTEND',
    color: '\x1b[35m',
    cwd: frontendDir,
    cmd: npmCmd,
    cmdArgs: ['run', 'dev', '--', '--port', '5173'],
  },
  {
    key: 'qbh',
    label: 'QBH-AI  ',
    color: '\x1b[32m',
    cwd: qbhDir,
    cmd: resolvePythonBin(),
    cmdArgs: [
      '-u',
      'run_demo.py',
      '--no-browser',
      '--port',
      '7860',
      '--search-mode',
      'v8_sota',
      '--checkpoint',
      path.join(qbhDataDir, 'checkpoints', 'qbh_final_v8_finetune_best.pth'),
      '--corpus',
      'catalog',
    ],
    env: { QBH_DATA_DIR: qbhDataDir },
  },
];

const selected = onlyTarget
  ? services.filter(s => s.key === onlyTarget)
  : services;

if (!selected.length) {
  console.error(`Không tìm thấy dịch vụ "${onlyTarget}". Hợp lệ: backend, frontend, qbh`);
  process.exit(1);
}

const reset = '\x1b[0m';
const children = [];
let shuttingDown = false;

function pipeLines(stream, prefix, target) {
  let buf = '';
  stream.on('data', chunk => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length) target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buf.length) target.write(`${prefix} ${buf}\n`);
  });
}

function killTree(child) {
  if (!child || child.killed || !child.pid) return;
  if (isWin) {
    try {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
    } catch {
      child.kill();
    }
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[Sonara] Đang dừng tất cả tiến trình...');
  for (const child of children) killTree(child);
  setTimeout(() => process.exit(exitCode), 400);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`[Sonara] Khởi động ${selected.map(s => s.key).join(' + ')}...`);
for (const svc of selected) {
  const prefix = `${svc.color}[${svc.label}]${reset}`;
  const child = spawn(svc.cmd, svc.cmdArgs, {
    cwd: svc.cwd,
    shell: isWin && svc.cmd.endsWith('.cmd'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, QBH_DATA_DIR: qbhDataDir, ...(svc.env || {}), FORCE_COLOR: '1' },
  });
  children.push(child);
  pipeLines(child.stdout, prefix, process.stdout);
  pipeLines(child.stderr, prefix, process.stderr);
  child.on('exit', code => {
    if (!shuttingDown) {
      console.error(`${prefix} Đã thoát với mã ${code}`);
    }
  });
}
