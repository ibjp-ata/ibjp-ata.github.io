import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOTOR = path.join(__dirname, 'motor-ata.mjs');
const target = process.argv[2] || 'desktop';
const roteiro = target === 'mobile'
  ? path.join(__dirname, 'roteiro-mobile-9x16.json')
  : target === 'secretaria'
    ? path.join(__dirname, 'roteiro-treinamento-secretaria-16x9.json')
    : target === 'assinatura'
      ? path.join(__dirname, 'roteiro-assinatura-govbr-16x9.json')
      : target === 'assinatura-mobile'
        ? path.join(__dirname, 'roteiro-assinatura-govbr-mobile-9x16.json')
        : target === 'dinamica'
          ? path.join(__dirname, 'roteiro-dinamica-ao-vivo-16x9.json')
          : path.join(__dirname, 'roteiro-desktop-16x9.json');

const srv = spawn(process.execPath, [path.join(__dirname, 'demo-server.mjs')], {
  stdio: 'inherit'
});

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:3044/api?action=public_state');
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error('Servidor demo local (porta 3044) não iniciou a tempo.');
}

async function main() {
  try {
    await waitReady();
    console.log(`\n🚀 Iniciando gravação ${target.toUpperCase()} (${path.basename(roteiro)}) com voz clonada atempo=1.05...\n`);
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['--use-system-ca', MOTOR, roteiro], { stdio: 'inherit' });
      p.on('close', code => code === 0 ? resolve() : reject(new Error(`Motor saiu com código ${code}`)));
      p.on('error', reject);
    });
  } finally {
    try { srv.kill(); } catch {}
  }
}

main().catch(err => {
  console.error('❌ Erro:', err.message || err);
  process.exit(1);
});
