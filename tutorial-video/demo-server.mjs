import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEMO_DATA_DIR = path.join(__dirname, '_demo-data');
const DEMO_SEED = path.join(__dirname, 'demo-seed.json');
const PORT = '3044';

// Limpa banco temporário antes de cada gravação para garantir 100% de previsibilidade e dados fictícios seguros
fs.rmSync(DEMO_DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(DEMO_DATA_DIR, { recursive: true });

const child = spawn(process.execPath, [path.join(ROOT, 'server', 'simulador.js')], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT,
    DATA_DIR: DEMO_DATA_DIR,
    SEED_PATH: DEMO_SEED
  }
});

process.on('SIGINT', () => { try { child.kill(); } catch {} process.exit(0); });
process.on('SIGTERM', () => { try { child.kill(); } catch {} process.exit(0); });
child.on('exit', code => process.exit(code || 0));
