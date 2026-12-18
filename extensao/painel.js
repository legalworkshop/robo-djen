// Popup do ícone (380 px): situação, consulta manual, últimas publicações e processos acompanhados.
import { agora } from './lib/util.js';
import * as armazem from './lib/armazem.js';
import * as T from './telas-util.js';

const $ = (id) => document.getElementById(id);

function msg(id, texto) {
  const e = $(id);
  if (!e) return;
  e.textContent = texto || '';
  e.hidden = !texto;
}

async function enviarAoRobo(mensagem) {
  try {
    const r = await chrome.runtime.sendMessage(mensagem);
    return r || { ok: false, erro: 'O robô não respondeu. Feche o painel e tente de novo; se repetir, reinicie o navegador.' };
  } catch (e) {
    return { ok: false, erro: 'Não consegui falar com o robô. Feche o painel e tente de novo; se repetir, reinicie o navegador.' };
  }
}

const PUBLICACOES_VISIVEIS = 3;

/**
 * Item de lista: titulo em destaque; linha2 com os dados separados por ponto médio (e o link da
 * certidão, se houver); detalhe numa terceira linha, mais discreta; acao vira botão.
 */
function itemLista({ titulo, linha2, link, detalhe, acao }) {
  const li = document.createElement('li');
  const t = document.createElement('div');
  t.className = 'titulo';
  t.textContent = titulo;
  li.appendChild(t);
  if (linha2 || link) {
    const l2 = document.createElement('div');
    l2.className = 'linha2';
    l2.textContent = linha2 || '';
    if (link) {
      if (linha2) l2.appendChild(document.createTextNode(T.SEP));
      const a = document.createElement('a');
      a.href = link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Certidão';
      l2.appendChild(a);
    }
    li.appendChild(l2);
  }
  if (detalhe) {
    const d = document.createElement('div');
    d.className = 'detalhe';
    d.textContent = detalhe;
    li.appendChild(d);
  }
  if (acao) {
    const d = document.createElement('div');
    d.className = 'acoes-item';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'secundario';
    b.textContent = acao.texto;
    b.addEventListener('click', () => acao.fazer(b));
    d.appendChild(b);
    li.appendChild(d);
  }
  return li;
}

/** Publicação do DJEN: tribunal e número em cima; data e tipo embaixo, com a certidão. */
function itemPublicacao(p) {
  return itemLista({
    titulo: [p.tribunal, p.processo].filter(Boolean).join(T.SEP),
    linha2: [T.dataBr(p.dataDisponibilizacao), p.tipo].filter(Boolean).join(T.SEP),
    link: p.linkCertidao
  });
}

function vazio(alvo, texto) {
  const li = document.createElement('li');
  li.className = 'vazio';
  li.textContent = texto;
  alvo.appendChild(li);
}

async function desenhar() {
  const config = (await armazem.ler('config')) || {};
  if (!config.configurado) {
    $('semConfig').hidden = false;
    $('comConfig').hidden = true;
    return;
  }
  $('semConfig').hidden = true;
  $('comConfig').hidden = false;

  const estado = (await armazem.ler('estado')) || {};
  const sit = T.situacaoDjen(estado, agora());
  const s = $('situacao');
  s.textContent = sit.texto;
  s.className = 'situacao ' + sit.nivel;
  $('avisoPausa').hidden = !config.pausado;
  const lacuna = T.avisoLacuna(estado);
  $('textoLacuna').textContent = lacuna;
  $('avisoLacuna').hidden = !lacuna;

  const pendentes = Array.isArray(estado.djenPendentes) ? estado.djenPendentes : [];
  const lpen = $('listaPendentes');
  lpen.textContent = '';
  $('blocoPendentes').hidden = !pendentes.length;
  for (const p of pendentes.slice(0, PUBLICACOES_VISIVEIS)) lpen.appendChild(itemPublicacao(p));
  if (pendentes.length > PUBLICACOES_VISIVEIS) {
    vazio(lpen, `E mais ${pendentes.length - PUBLICACOES_VISIVEIS}. Confira no DJEN.`);
  }

  // O popup tem 600 px de altura: três publicações à vista, as outras atrás de um botão.
  const pubs = ((await armazem.ler('publicacoes')) || []).slice(0, 10);
  const lp = $('listaPublicacoes');
  lp.textContent = '';
  if (!pubs.length) vazio(lp, 'Nenhuma publicação avisada ainda.');
  pubs.forEach((p, i) => {
    const li = itemPublicacao(p);
    if (i >= PUBLICACOES_VISIVEIS && !todasPublicacoes) li.hidden = true;
    lp.appendChild(li);
  });
  const ocultas = todasPublicacoes ? 0 : Math.max(0, pubs.length - PUBLICACOES_VISIVEIS);
  const mais = $('btnMaisPublicacoes');
  mais.hidden = !ocultas;
  mais.textContent = ocultas === 1 ? 'Mostrar mais 1 publicação' : `Mostrar mais ${ocultas} publicações`;

  // Processos: o mesmo formato das configurações (apelido em cima, número e tribunal embaixo).
  const procs = ((await armazem.ler('processos')) || []).filter((p) => p.ativo !== false);
  $('contaProcessos').textContent = `(${procs.length})`;
  const lq = $('listaProcessos');
  lq.textContent = '';
  if (!procs.length) vazio(lq, 'Nenhum processo acompanhado. Cole um número CNJ abaixo para começar.');
  for (const p of procs) {
    const d = T.descreverProcesso(p);
    lq.appendChild(itemLista({
      titulo: d.titulo,
      linha2: d.meta.join(T.SEP),
      // No popup estreito, só o DJEN (a fonte dos avisos); o DataJud fica no Histórico.
      detalhe: d.djen,
      acao: { texto: 'Parar de acompanhar', fazer: (b) => pararDeAcompanhar(p, d.nome, b) }
    }));
  }
}

let todasPublicacoes = false;

function mostrarTodasPublicacoes() {
  todasPublicacoes = true;
  for (const li of $('listaPublicacoes').children) li.hidden = false;
  $('btnMaisPublicacoes').hidden = true;
}

function alternarProcessos() {
  const b = $('btnProcessos');
  const abrir = b.getAttribute('aria-expanded') !== 'true';
  b.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  $('blocoProcessos').hidden = !abrir;
  if (abrir) $('novoProcesso').focus();
}

async function consultar() {
  const b = $('btnConsultar');
  msg('erroConsulta', ''); msg('okConsulta', '');
  b.disabled = true;
  const original = b.textContent;
  b.textContent = 'Consultando...';
  try {
    const r = await enviarAoRobo({ tipo: 'consultarAgora' });
    if (r.ok === false) msg('erroConsulta', r.erro || 'A consulta não funcionou. Tente de novo em alguns minutos.');
    else msg('okConsulta', 'Consulta feita.');
    await desenhar();
  } finally {
    b.textContent = original;
    b.disabled = false;
  }
}

async function adicionarProcesso() {
  msg('erroProcesso', ''); msg('okProcesso', '');
  const { cnj, apelido } = T.separarCnjEApelido($('novoProcesso').value);
  if (!cnj) { msg('erroProcesso', 'Não achei um número de processo. Cole o número CNJ completo, no formato 0000000-00.0000.0.00.0000.'); return; }
  if (cnj.length !== 20 || !T.cnjValido(cnj)) {
    msg('erroProcesso', 'Este número de processo não confere (o dígito verificador está errado). Copie de novo do processo e cole aqui.');
    return;
  }
  const b = $('btnAdicionar');
  b.disabled = true;
  try {
    const r = await enviarAoRobo({ tipo: 'adicionarProcesso', cnj, apelido });
    if (r.ok === false) { msg('erroProcesso', r.erro || 'Não consegui adicionar o processo. Tente de novo em alguns minutos.'); return; }
    msg('okProcesso', r.mensagem || 'Processo incluído. O robô avisa cada publicação nova dele no DJEN.');
    $('novoProcesso').value = '';
    await desenhar();
  } finally {
    b.disabled = false;
  }
}

async function pararDeAcompanhar(p, nome, botao) {
  msg('erroProcesso', ''); msg('okProcesso', '');
  // Confirmação no próprio botão (sem alert): o primeiro clique pede, o segundo confirma.
  if (botao.dataset.confirmar !== '1') {
    botao.dataset.confirmar = '1';
    botao.textContent = 'Confirmar: parar de acompanhar';
    return;
  }
  botao.disabled = true;
  const r = await enviarAoRobo({ tipo: 'removerProcesso', cnj: p.digitos });
  if (r.ok === false) {
    msg('erroProcesso', r.erro || 'Não consegui tirar o processo da lista. Tente de novo.');
    botao.disabled = false;
    return;
  }
  msg('okProcesso', `O robô parou de acompanhar ${nome}.`);
  await desenhar();
}

async function dispensarLacuna() {
  const r = await enviarAoRobo({ tipo: 'dispensarLacuna' });
  if (r.ok === false) { msg('erroConsulta', r.erro || 'Não consegui dispensar o aviso. Tente de novo.'); return; }
  await desenhar();
}

function abrirConfiguracoes(e) {
  if (e) e.preventDefault();
  if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
  window.close();
}

/** Histórico em aba nova; sem chrome.tabs (fora da extensão), fica o link com target _blank. */
function abrirHistorico(e) {
  if (!(chrome.tabs && chrome.tabs.create)) return;
  if (e) e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL('historico.html') });
  window.close();
}

$('btnConfigurar').addEventListener('click', abrirConfiguracoes);
$('linkConfig').addEventListener('click', abrirConfiguracoes);
$('linkHistorico').addEventListener('click', abrirHistorico);
$('btnConsultar').addEventListener('click', consultar);
$('btnAdicionar').addEventListener('click', adicionarProcesso);
$('btnDispensarLacuna').addEventListener('click', dispensarLacuna);
$('btnMaisPublicacoes').addEventListener('click', mostrarTodasPublicacoes);
$('btnProcessos').addEventListener('click', alternarProcessos);
$('novoProcesso').addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionarProcesso(); });

desenhar().catch(() => {
  $('semConfig').hidden = false;
  $('comConfig').hidden = true;
});
