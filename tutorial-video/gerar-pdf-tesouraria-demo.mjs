import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].find(p => fs.existsSync(p));

const htmlPath = path.join(__dirname, '_relatorio_demo.html');
const pdfOut = path.join(__dirname, 'Relatorio_Tesouraria_Exemplo.pdf');

const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: Arial, sans-serif; color: #111; font-size: 11pt; }
  .head { background: #111; color: #fff; text-align: center; padding: 10px; font-weight: 700; font-size: 13pt; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; }
  th, td { border: 1px solid #333; padding: 6px 10px; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .tot { background: #111; color: #fff; font-weight: 700; }
</style></head><body>
  <div class="head">Movimentação Financeira – Novembro/26<br>Igreja Batista no Jardim Paulista (Dados Fictícios de Demonstração)</div>
  <table>
    <tr><td>Dízimos de membros (exemplo)</td><td class="r">R$ 10.500,00</td></tr>
    <tr><td>Ofertas avulsas e missões (exemplo)</td><td class="r">R$ 2.000,00</td></tr>
    <tr class="tot"><td>Total de Entradas</td><td class="r">R$ 12.500,00</td></tr>
  </table>
  <table>
    <tr><td>Saídas – Igreja Batista no Jardim Paulista (exemplo)</td><td class="r">R$ 10.200,00</td></tr>
    <tr class="tot"><td>Total de Saídas</td><td class="r">R$ 10.200,00</td></tr>
  </table>
  <div class="head">Movimentação Financeira – Novembro/26</div>
  <table>
    <tr><td>Total de Entradas</td><td class="r">R$ 12.500,00</td></tr>
    <tr><td>Total de Saídas</td><td class="r">R$ 10.200,00</td></tr>
    <tr><td>Saldo do Mês</td><td class="r">R$ 2.300,00</td></tr>
    <tr><td>Saldo Anterior</td><td class="r">R$ 40.000,00</td></tr>
    <tr class="tot"><td>Saldo para o próximo mês (Dezembro/26)</td><td class="r">R$ 42.300,00</td></tr>
  </table>
</body></html>`;

fs.writeFileSync(htmlPath, html, 'utf8');
execFileSync(CHROME, ['--headless=new', '--disable-gpu', `--print-to-pdf=${pdfOut}`, `file:///${htmlPath.replace(/\\/g, '/')}`], { stdio: 'pipe' });
try { fs.unlinkSync(htmlPath); } catch {}
console.log('PDF_DEMO_OK:', pdfOut, fs.statSync(pdfOut).size, 'bytes');
