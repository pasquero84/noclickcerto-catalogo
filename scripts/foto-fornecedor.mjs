#!/usr/bin/env bun
// ============================================================
// FOTO DO FORNECEDOR -> foto do produto no catálogo, SEM a logomarca dele
//
// Stefano, 07/12/2026: "as imagens que a gente está recebendo no WhatsApp,
// você pode colocar no catálogo, mas sem a logomarca do fornecedor"; se o
// produto já tiver foto, a nova sobrescreve.
//
// Regras:
//  - Só entra foto de UM produto: a legenda tem de virar exatamente 1 produto
//    no parser (ex.: "lacrado cpo / 15 promax branco 256GB 5300"). Arte com
//    lista de preços, flyer e foto sem legenda ficam de fora.
//  - Logomarca: OCR do macOS (scripts/bin/ocr-texto) procura easy/trend/store/
//    shop/ana vitória/@. Na faixa de cima ou de baixo (18% da altura) → corta
//    a faixa. No meio da foto → a foto NÃO entra. Muito texto (arte) → não entra.
//  - Vale para todos os produtos do catálogo com a mesma chave (chaveProduto).
//
// uso: bun scripts/foto-fornecedor.mjs <imagem> <legenda.txt> <FOR001> [--aplicar] [--publicar]
// Sai 0 com uma linha "✓ ..." quando aplicou; 0 com "— ..." quando pulou.
// ============================================================

import { parseTabelaFornecedor } from './parse-fornecedor.mjs';
import { chaveProduto } from './consolidar.mjs';
import { mkdirSync } from 'fs';

const args = process.argv.slice(2);
const [imagem, legendaArq, codigoFor] = args.filter((a) => !a.startsWith('--'));
const APLICAR = args.includes('--aplicar') || args.includes('--publicar');
const PUBLICAR = args.includes('--publicar');
if (!imagem || !legendaArq) {
  console.error('uso: bun scripts/foto-fornecedor.mjs <imagem> <legenda.txt> <FOR001> [--aplicar] [--publicar]');
  process.exit(1);
}
const sai = (msg) => { console.log(`— ${msg}`); process.exit(0); };
const run = (cmd) => Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' });
const git = (...a) => run(['git', ...a]);
const saidaGit = (r) => (r.stdout.toString() + r.stderr.toString()).trim();

// 1. legenda -> exatamente 1 produto
const legenda = await Bun.file(legendaArq).text();
const itens = parseTabelaFornecedor(legenda, { fornecedor: codigoFor });
if (itens.length !== 1) sai(`legenda virou ${itens.length} produto(s) — só foto de 1 produto entra`);
const chave = chaveProduto(itens[0]);

if (PUBLICAR) {
  const ff0 = git('fetch', '--quiet', 'origin', 'main');
  const ff = ff0.exitCode === 0 ? git('merge', '--ff-only', '--quiet', 'origin/main') : ff0;
  if (ff.exitCode !== 0) { console.error(`!! não alinhei com origin/main: ${saidaGit(ff)}`); process.exit(1); }
}
const catalogo = JSON.parse(await Bun.file('catalogo.json').text());
const alvos = catalogo.produtos.filter(
  (p) => !p.duplicado_de && chaveProduto({ nomeOriginal: p.nome, categoria: p.categoria, condicao: p.condicao }) === chave
);
if (!alvos.length) sai(`nenhum produto do catálogo com a chave ${chave}`);

// 2. logomarca
const ocr = JSON.parse(run([`${import.meta.dir}/bin/ocr-texto`, imagem]).stdout.toString() || '[]');
const LOGO = /easy|trend|store|shop|ana\s*vit|@/i;
if (ocr.length > 6) sai(`foto com muito texto (${ocr.length} trechos) — parece arte do fornecedor`);
let cortaTopo = 0, cortaBase = 1;
for (const t of ocr.filter((t) => LOGO.test(t.texto))) {
  const fim = t.y + t.h;
  if (fim <= 0.18) cortaTopo = Math.max(cortaTopo, Math.min(fim + 0.02, 0.2));
  else if (t.y >= 0.82) cortaBase = Math.min(cortaBase, Math.max(t.y - 0.02, 0.8));
  else sai(`logomarca "${t.texto}" no meio da foto — não dá pra cortar sem estragar`);
}

// 3. gera o arquivo do catálogo (JPEG, até 1200px) com o corte
const dims = run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', imagem]).stdout.toString();
const W = +dims.match(/pixelWidth: (\d+)/)?.[1], H = +dims.match(/pixelHeight: (\d+)/)?.[1];
if (!W || !H) sai('não consegui ler o tamanho da imagem');
const base = alvos[0].codigo.toLowerCase();
const hoje = new Date().toISOString().slice(0, 10).replace(/-/g, '');
mkdirSync('imagens/fornecedor', { recursive: true });
const destino = `imagens/fornecedor/${base}_${hoje}.jpg`;
const y0 = Math.round(H * cortaTopo), y1 = Math.round(H * cortaBase);
const passos = [['sips', '-s', 'format', 'jpeg', imagem, '--out', destino]];
if (y0 > 0 || y1 < H) passos.push(['sips', '-c', String(y1 - y0), String(W), '--cropOffset', String(y0), '0', destino]);
passos.push(['sips', '-Z', '1200', '-s', 'formatOptions', '82', destino]);
if (!APLICAR) {
  console.log(`(ensaio) ${alvos.map((p) => p.codigo).join(', ')} <- ${destino}  corte topo ${cortaTopo.toFixed(2)} base ${cortaBase.toFixed(2)}`);
  process.exit(0);
}
for (const c of passos) { const r = run(c); if (r.exitCode !== 0) { console.error(`!! ${c[0]}: ${r.stderr}`); process.exit(1); } }

// 4. sobrescreve a foto dos produtos
const url = `/${destino}`;
for (const p of alvos) { p.foto_url = url; p.fotos = [url]; }
await Bun.write('catalogo.json', JSON.stringify(catalogo, null, 2));
console.log(`✓ foto de ${alvos.map((p) => p.codigo).join(', ')} -> ${destino}${y0 > 0 || y1 < H ? ' (logomarca cortada)' : ''}`);

if (PUBLICAR) {
  for (const c of [['add', 'catalogo.json', destino], ['commit', '--quiet', '-m', `Foto do fornecedor: ${alvos[0].nome} (${alvos.length} produto(s))`, '--', 'catalogo.json', destino], ['push', '--quiet', 'origin', 'HEAD:main']]) {
    const r = git(...c);
    if (r.exitCode !== 0) { console.error(`!! git ${c[0]}: ${saidaGit(r)}`); process.exit(1); }
  }
  console.log('✓ publicado');
}
