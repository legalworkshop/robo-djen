// Página de histórico: publicações do DJEN, 10 por página, da mais recente para a mais antiga (até
// 2020), com filtro de origem (minha OAB, processos acompanhados), e a aba Processos: por processo
// acompanhado, as publicações do DJEN pelo número e a linha do tempo do DataJud. Contratos:
// desenho/contrato-historico.md, seção 2, e desenho/contrato-processo-djen.md, seção 2.
//
// A página chama os motores (lib/historico.js e lib/processoDjen.js) direto. Só eles gravam as chaves
// historico, andamentos e processosDjen; a página só lê processos e config. Quando o CNJ troca a chave do DataJud, a nova vai
// ao service worker por mudarConfig, porque config só é gravada por ele.
// O DataJud dá andamento, nunca intimação nem prazo.
import { agora, grauTexto } from './lib/util.js';
import * as armazem from './lib/armazem.js';
import * as H from './lib/historico.js';
import * as PD from './lib/processoDjen.js';
import { DJEN_URL } from './lib/mensagens.js';
import * as T from './telas-util.js';

const $ = (id) => document.getElementById(id);
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];
const ANDAMENTOS_VISIVEIS = 20;
/** Publicações do processo à vista antes do "Mostrar mais". */
const PUBLICACOES_VISIVEIS = 5;
const PISO_BR = T.dataBr(H.PISO);

/* ---------------- utilidades de tela ---------------- */

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto !== undefined && texto !== null) e.textContent = texto;
  return e;
}

function botao(texto, classe) {
  const b = el('button', classe || '', texto);
  b.type = 'button';
  return b;
}

function msg(id, texto) {
  const e = $(id);
  if (!e) return;
  e.textContent = texto || '';
  e.hidden = !texto;
}

async function enviarAoRobo(mensagem) {
  try {
    const r = await chrome.runtime.sendMessage(mensagem);
    return r || { ok: false };
  } catch (e) {
    return { ok: false };
  }
}

function plural(n, um, varios) {
  return n === 1 ? `1 ${um}` : `${n} ${varios}`;
}

/** "2025-03-10" vira "março de 2025". */
function mesAno(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso || ''));
  return m ? `${MESES[Number(m[2]) - 1]} de ${m[1]}` : '';
}

/** Data de um instante ISO no fuso de São Paulo, em "DD/MM/AAAA". */
function diaBr(instante) {
  return instante ? T.dataBr(T.dataSp(instante)) : '';
}

/* ---------------- abas ---------------- */

let processosDesenhados = false;

function abrirAba(nome, focar) {
  const pub = nome !== 'processos';
  const a = $('abaPublicacoes');
  const b = $('abaProcessos');
  a.setAttribute('aria-selected', pub ? 'true' : 'false');
  b.setAttribute('aria-selected', pub ? 'false' : 'true');
  a.tabIndex = pub ? 0 : -1;
  b.tabIndex = pub ? -1 : 0;
  $('painelPublicacoes').hidden = !pub;
  $('painelProcessos').hidden = pub;
  if (focar) (pub ? a : b).focus();
  if (history.replaceState) history.replaceState(null, '', pub ? '#publicacoes' : '#processos');
  if (!pub && !processosDesenhados) {
    processosDesenhados = true;
    desenharProcessos().catch(() => {
      const ul = $('listaProcessos');
      ul.textContent = '';
      ul.appendChild(el('li', 'vazio', 'Não consegui ler os processos guardados. Recarregue a página.'));
    });
  }
}

function teclaNasAbas(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const naPublicacao = $('abaPublicacoes').getAttribute('aria-selected') === 'true';
  abrirAba(naPublicacao ? 'processos' : 'publicacoes', true);
}

/* ---------------- publicações ---------------- */

const pub = { pagina: 0, filtro: { oab: '', tribunal: '', tipo: '', origem: '' }, pedido: 0, carregando: false, ultima: null };

function textoBusca(b) {
  if (b.sentido === 'recentes') return `Buscando no DJEN as publicações novas desde ${T.dataBr(b.ini)}...`;
  const de = mesAno(b.ini);
  const ate = mesAno(b.fim);
  return de && de !== ate
    ? `Buscando no DJEN publicações de ${de} a ${ate}...`
    : `Buscando no DJEN publicações de ${ate}...`;
}

const FILTROS = ['filtroOrigem', 'filtroOab', 'filtroTribunal', 'filtroTipo'];

function travarNavegacao(travar, r) {
  pub.carregando = travar;
  const recentes = $('btnRecentes');
  const antigas = $('btnAntigas');
  if (travar) {
    recentes.disabled = true;
    antigas.disabled = true;
    for (const s of FILTROS) $(s).disabled = true;
    return;
  }
  recentes.disabled = !(r && r.temMaisRecentes);
  antigas.disabled = !(r && r.temMaisAntigas);
  for (const s of FILTROS) $(s).disabled = false;
}

/** Recorte em palavras, para as frases de fim e de vazio. */
function recorteEmPalavras() {
  const f = pub.filtro;
  if (f.tribunal || f.tipo) return 'com este filtro';
  if (f.origem === 'processos') return 'guardada dos processos acompanhados';
  if (f.oab) return `para a OAB ${f.oab}`;
  return opcoesOab.length > 1 ? 'para as suas OABs' : 'para esta OAB';
}

function itemPublicacao(it) {
  const li = el('li', 'pub');
  const det = el('details');
  const sum = el('summary');
  const numero = [it.tribunal, it.processoFormatado].filter(Boolean).join(T.SEP);
  // Mesmo formato dos processos: com apelido, ele é o título e o número desce para a linha de baixo.
  const titulo = it.apelido || numero || 'Publicação sem número de processo';
  const meta = [it.apelido ? numero : '', it.tipo, it.orgao].filter(Boolean).join(T.SEP);
  sum.appendChild(el('span', 'pub-data', T.dataBr(it.data)));
  const corpo = el('span', 'pub-corpo');
  corpo.appendChild(el('span', 'pub-titulo', titulo));
  if (meta) corpo.appendChild(el('span', 'pub-meta', meta));
  if (it.trecho) corpo.appendChild(el('span', 'pub-trecho', it.trecho));
  sum.appendChild(corpo);
  sum.appendChild(el('span', 'pub-seta'));
  det.appendChild(sum);

  const aberto = el('div', 'pub-aberto');
  if (it.classe) aberto.appendChild(el('p', 'pub-classe', it.classe));
  if (it.texto) {
    aberto.appendChild(el('div', 'pub-texto', it.texto));
    if (it.textoCortado) aberto.appendChild(el('p', 'suave', 'Este é o começo do texto. A íntegra está na certidão e no DJEN.'));
  } else {
    if (it.trecho) aberto.appendChild(el('div', 'pub-texto', it.trecho));
    aberto.appendChild(el('p', 'suave', 'O texto inteiro desta publicação não ficou guardado neste computador. Leia na certidão ou no DJEN.'));
  }
  if (it.acompanhado && it.daMinhaOab === false) {
    aberto.appendChild(el('p', 'suave', 'A sua OAB não está entre os destinatários; o robô achou esta publicação pelo número do processo acompanhado.'));
  }
  if (it.avisadoEm) aberto.appendChild(el('p', 'suave', `O robô avisou esta publicação em ${diaBr(it.avisadoEm)}.`));
  const acoes = el('div', 'acoes');
  if (it.linkCertidao) {
    const a = el('a', 'botao', 'Certidão (PDF)');
    a.href = it.linkCertidao;
    a.target = '_blank';
    a.rel = 'noopener';
    acoes.appendChild(a);
  }
  const dj = el('a', 'botao secundario', 'Consultar no DJEN');
  dj.href = DJEN_URL;
  dj.target = '_blank';
  dj.rel = 'noopener';
  acoes.appendChild(dj);
  aberto.appendChild(acoes);
  det.appendChild(aberto);
  li.appendChild(det);
  return li;
}

function desenharPagina(r) {
  const lista = $('listaPublicacoes');
  lista.textContent = '';
  const itens = Array.isArray(r.itens) ? r.itens : [];
  let ano = '';
  for (const it of itens) {
    const a = String(it.data || '').slice(0, 4);
    if (a && a !== ano) {
      ano = a;
      lista.appendChild(el('li', 'ano', a));
    }
    lista.appendChild(itemPublicacao(it));
  }

  const p = r.pagina || 0;
  $('numPagina').textContent = String(p + 1).padStart(2, '0');
  const ini = p * H.TAMANHO_PAGINA + 1;
  $('faixaPagina').textContent = itens.length
    ? (itens.length === 1 ? `publicação ${ini}` : `publicações ${ini} a ${ini + itens.length - 1}`)
    : '';

  // Erro: mostra mesmo com itens (falha numa janela não descarta a página).
  const semOab = !opcoesOab.length;
  $('textoErroPub').textContent = r.erro || '';
  $('linkCfgErro').hidden = !semOab;
  $('erroPub').hidden = !r.erro;

  // Busca interrompida, teto do cache.
  let aviso = '';
  let continuar = false;
  if (r.limiteAlcancado) {
    // O teto vale por OAB (o total dividido pelas OABs ativas): na mistura, o filtro de OAB vai mais longe.
    const porOab = opcoesOab.length > 1 && !pub.filtro.oab;
    aviso = 'O histórico guardado neste computador chegou ao limite de publicações' + (porOab ? ' de uma das OABs. ' : '. ') +
      (porOab ? 'Escolha uma OAB no filtro para ver as publicações mais antigas de cada uma; ' : '') +
      (porOab ? 'as anteriores a essas, consulte direto no DJEN.' : 'As mais antigas que essas, consulte direto no DJEN.');
  } else if (r.incompleto && !r.fim) {
    aviso = 'A busca no DJEN parou antes de completar esta página, para não demorar demais. Continue de onde parou.';
    continuar = true;
  }
  $('textoAvisoPub').textContent = aviso;
  $('acoesAvisoPub').hidden = !continuar;
  $('avisoPub').hidden = !aviso;

  // Fim da lista: não há mais antigas no DJEN.
  const fim = $('fimPub');
  fim.textContent = '';
  if (r.fim && !r.temMaisAntigas && !(r.erro && !itens.length)) {
    const recorte = recorteEmPalavras();
    if (r.porProcesso) {
      // Cache por processo: as mais recentes de cada um, sem busca para trás.
      fim.appendChild(el('strong', '', r.total === 0 ? 'Nenhuma publicação.' : 'Fim da lista.'));
      fim.appendChild(document.createTextNode(r.total === 0
        ? ' Não há publicação guardada dos processos acompanhados. A lista de cada um fica na aba Processos.'
        : ` Ficam guardadas as ${armazem.LIMITES.processosDjen.itens} mais recentes de cada processo acompanhado; as anteriores, consulte direto no DJEN.`));
    } else if (r.total === 0) {
      fim.appendChild(el('strong', '', 'Nenhuma publicação.'));
      fim.appendChild(document.createTextNode(` O DJEN não tem publicação ${recorte} desde ${PISO_BR}.`));
    } else {
      const maisAntiga = itens.length ? itens[itens.length - 1].data : '';
      fim.appendChild(el('strong', '', 'Fim do histórico.'));
      fim.appendChild(document.createTextNode(
        ` Não há publicações anteriores a ${T.dataBr(maisAntiga)} no DJEN ${recorte}. A busca vai até ${PISO_BR}.`));
    }
    fim.hidden = false;
  } else {
    fim.hidden = true;
  }
  if (!itens.length && !r.erro && !r.fim && !aviso) {
    lista.appendChild(el('li', 'vazio', 'Nenhuma publicação encontrada até agora.'));
  }
}

async function carregarPagina(pagina, rolar) {
  const meu = ++pub.pedido;
  travarNavegacao(true);
  $('listaPublicacoes').setAttribute('aria-busy', 'true');
  let r;
  try {
    r = await H.paginaPublicacoes({ pagina, tamanho: H.TAMANHO_PAGINA, filtro: pub.filtro }, {
      aoBuscar: (b) => {
        if (meu !== pub.pedido) return;
        $('textoBuscando').textContent = textoBusca(b);
        $('buscando').hidden = false;
      }
    });
  } catch (e) {
    r = { ok: false, itens: [], pagina, erro: 'Não consegui montar o histórico. Recarregue a página e tente de novo.' };
  }
  if (meu !== pub.pedido) return;
  $('buscando').hidden = true;
  $('listaPublicacoes').removeAttribute('aria-busy');
  pub.pagina = typeof r.pagina === 'number' ? r.pagina : pagina;
  pub.ultima = r;
  desenharPagina(r);
  await atualizarFiltros();
  travarNavegacao(false, r);
  if (rolar) $('abas').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/* ---------------- filtros ---------------- */

let opcoesOab = [];

function preencher(select, valores, primeiro, atual) {
  select.textContent = '';
  const o0 = el('option', '', primeiro);
  o0.value = '';
  select.appendChild(o0);
  const lista = valores.slice();
  if (atual && !lista.includes(atual)) lista.push(atual);
  for (const v of lista) {
    const o = el('option', '', v);
    o.value = v;
    select.appendChild(o);
  }
  select.value = atual || '';
}

async function atualizarFiltros() {
  let f;
  try {
    f = await H.filtrosDisponiveis();
  } catch (e) {
    return;
  }
  opcoesOab = f.oabs || [];
  // Filtro de origem só com processo acompanhado e OAB: sem um dos dois, não há o que separar.
  $('campoOrigem').hidden = !(f.temProcessos && opcoesOab.length);
  $('filtroOrigem').value = pub.filtro.origem || '';
  preencher($('filtroOab'), opcoesOab, 'Todas as OABs', pub.filtro.oab);
  // Com a origem "processos acompanhados", o filtro de OAB não se aplica.
  $('campoOab').hidden = opcoesOab.length < 2 || pub.filtro.origem === 'processos';
  preencher($('filtroTribunal'), f.tribunais || [], 'Todos os tribunais', pub.filtro.tribunal);
  preencher($('filtroTipo'), f.tipos || [], 'Todos os tipos', pub.filtro.tipo);
}

function mudarFiltro() {
  const origem = $('filtroOrigem').value;
  // OAB e origem "processos" não combinam: a publicação achada só pelo número não tem a sua OAB.
  if (origem === 'processos') $('filtroOab').value = '';
  pub.filtro = { origem, oab: $('filtroOab').value, tribunal: $('filtroTribunal').value, tipo: $('filtroTipo').value };
  carregarPagina(0, false);
}

/* ---------------- processos: DJEN pelo número e DataJud ---------------- */

let consultandoDatajud = false;

async function opcoesDatajud() {
  const config = (await armazem.ler('config')) || {};
  return {
    atualizar: true,
    chave: config.datajudChave || undefined,
    aoAtualizarChave: (k) => enviarAoRobo({ tipo: 'mudarConfig', definir: { datajudChave: k } })
  };
}

/** Uma linha sobre o que está guardado, para a lista de processos. */
function resumoGuardado(lt) {
  if (lt && lt.semDatajud) return 'O DataJud não cobre este tribunal, então este processo fica sem linha do tempo.';
  if (!lt || !lt.guardado) return 'DataJud: nenhuma linha do tempo guardada ainda. O robô consulta uma vez por dia.';
  if (!lt.encontrado) return `DataJud consultado ${T.descreverQuando(lt.consultadoEm, agora())}: não localizou o processo.`;
  let t = `Linha do tempo do DataJud guardada ${T.descreverQuando(lt.consultadoEm, agora())}: ` +
    plural(lt.movimentos.length, 'andamento', 'andamentos');
  if (lt.ultimaCarga) t += `, dados do tribunal de ${T.dataBr(lt.ultimaCarga)}`;
  return t + '.';
}

/** "Juntada de Petição (código 85)" vira { nome, codigo }. */
function separarCodigo(descricao) {
  const m = /^(.*\S)\s*\(código ([^)]+)\)$/.exec(String(descricao || ''));
  return m ? { nome: m[1], codigo: m[2] } : { nome: String(descricao || ''), codigo: '' };
}

function itemMovimento(m) {
  const li = el('li');
  li.appendChild(el('span', 'mov-data', T.dataBr(m.dataHora)));
  const corpo = el('div', 'mov-corpo');
  const d = separarCodigo(m.descricao);
  corpo.appendChild(el('span', 'mov-nome', d.nome));
  if (m.complementos) corpo.appendChild(el('span', 'mov-comp', m.complementos));
  const meta = [m.grau ? grauTexto(m.grau) : '', d.codigo ? `código ${d.codigo}` : ''].filter(Boolean).join(T.SEP);
  if (meta) corpo.appendChild(el('span', 'mov-meta', meta));
  li.appendChild(corpo);
  return li;
}

/**
 * Classe e órgão do processo, que o DataJud devolve: é dado do processo, por isso vai no cabeçalho
 * dele, logo abaixo do número, no mesmo cinza; vazio enquanto não há consulta guardada.
 */
function preencherInfo(alvo, lt) {
  const info = lt ? [lt.classe, lt.orgao].filter(Boolean).join(T.SEP) : '';
  alvo.textContent = info;
  alvo.hidden = !info;
}

/**
 * Desenha a linha do tempo de um processo em alvo, com o botão de atualizar pelo DataJud.
 * op: { aoMudar(lt), avisa quem chamou quando a consulta trouxe resultado novo; erro, mensagem da
 * última tentativa; datas, mostra a data dos dados e da consulta (na lista de processos ela já
 * está na linha do processo) }.
 */
function desenharLinha(alvo, lt, op) {
  const { aoMudar, erro, datas } = op || {};
  alvo.textContent = '';
  if (lt.guardado && datas) {
    const partes = [];
    if (lt.ultimaCarga) partes.push(`Dados do tribunal de ${T.dataBr(lt.ultimaCarga)}.`);
    if (lt.consultadoEm) partes.push(`Consulta ao DataJud ${T.descreverQuando(lt.consultadoEm, agora())}.`);
    if (partes.length) alvo.appendChild(el('p', 'suave', partes.join(' ')));
  }

  if (!lt.guardado) {
    alvo.appendChild(el('p', 'linha-vazia', 'Ainda não há linha do tempo guardada para este processo. Atualize pelo DataJud para buscar.'));
  } else if (!lt.encontrado) {
    alvo.appendChild(el('p', 'linha-vazia', 'O DataJud não localizou este processo. Ele pode estar em segredo de justiça ou ainda não ter sido carregado pelo tribunal.'));
  } else if (!lt.movimentos.length) {
    alvo.appendChild(el('p', 'linha-vazia', 'O DataJud não tem andamento registrado para este processo.'));
  } else {
    const ol = el('ol', 'tempo');
    lt.movimentos.forEach((m, i) => {
      const li = itemMovimento(m);
      if (i >= ANDAMENTOS_VISIVEIS) li.hidden = true;
      ol.appendChild(li);
    });
    alvo.appendChild(ol);
    const ocultos = lt.movimentos.length - ANDAMENTOS_VISIVEIS;
    if (ocultos > 0) {
      const mais = botao(`Mostrar mais ${plural(ocultos, 'andamento', 'andamentos')}`, 'link');
      mais.addEventListener('click', () => {
        for (const li of ol.children) li.hidden = false;
        mais.remove();
      });
      alvo.appendChild(mais);
    }
  }

  const espera = el('div', 'msg info');
  espera.hidden = true;
  espera.appendChild(el('span', 'girando'));
  espera.appendChild(document.createTextNode('Consultando o DataJud. Leva cerca de um minuto; pode continuar usando a página.'));
  const falha = el('div', 'msg erro', erro || '');
  falha.setAttribute('role', 'alert');
  falha.hidden = !erro;

  const acoes = el('div', 'acoes');
  const b = botao('Atualizar pelo DataJud', 'secundario');
  acoes.appendChild(b);
  acoes.appendChild(el('span', 'suave', 'Leva cerca de um minuto.'));
  alvo.appendChild(acoes);
  alvo.appendChild(espera);
  alvo.appendChild(falha);

  b.addEventListener('click', async () => {
    if (consultandoDatajud) {
      falha.textContent = 'Já há uma consulta ao DataJud em andamento. Espere ela terminar.';
      falha.hidden = false;
      return;
    }
    consultandoDatajud = true;
    b.disabled = true;
    falha.hidden = true;
    espera.hidden = false;
    let novo;
    try {
      novo = await H.linhaDoTempo(lt.processo, await opcoesDatajud());
    } catch (e) {
      novo = Object.assign({}, lt, { ok: false, erro: 'A consulta ao DataJud não funcionou. Tente de novo em alguns minutos.' });
    } finally {
      consultandoDatajud = false;
    }
    const resultado = novo.ok ? novo : Object.assign({}, lt, novo.guardado ? novo : {}, { ok: false });
    desenharLinha(alvo, resultado, { aoMudar, datas, erro: novo.ok ? '' : (novo.erro || 'O DataJud não respondeu. Tente de novo em alguns minutos.') });
    if (novo.ok && typeof aoMudar === 'function') aoMudar(novo);
  });
}

/** Uma linha sobre as publicações do processo no DJEN, para a lista de processos. */
function resumoDjen(p, dados) {
  const d = T.descreverProcesso(p);
  const total = dados && dados.total !== null && dados.total !== undefined ? Number(dados.total) : NaN;
  if (Number.isFinite(total) && total > 0) {
    return `${d.djen} ${plural(total, 'publicação', 'publicações')} no DJEN pelo número.`;
  }
  return d.djen;
}

/**
 * Desenha as publicações do processo no DJEN em alvo, com o botão de atualizar pelo DJEN.
 * op: { aoMudar(dados), erro }
 */
function desenharPublicacoesProcesso(alvo, digitos, dados, op) {
  const { aoMudar, erro } = op || {};
  alvo.textContent = '';
  alvo.appendChild(el('span', 'rotulo-bloco', 'Publicações no DJEN'));
  const itens = (dados && dados.itens) || [];
  if (!itens.length) {
    alvo.appendChild(el('p', 'linha-vazia', dados && dados.guardado
      ? 'O DJEN não tem publicação deste processo. O robô avisa a primeira que sair.'
      : 'Ainda não há publicações guardadas deste processo. Atualize pelo DJEN para buscar.'));
  } else {
    const ul = el('ul', 'publicacoes');
    itens.forEach((it, i) => {
      const li = itemPublicacao(it);
      if (i >= PUBLICACOES_VISIVEIS) li.hidden = true;
      ul.appendChild(li);
    });
    alvo.appendChild(ul);
    const ocultos = itens.length - PUBLICACOES_VISIVEIS;
    if (ocultos > 0) {
      const mais = botao(`Mostrar mais ${plural(ocultos, 'publicação', 'publicações')}`, 'link');
      mais.addEventListener('click', () => {
        for (const li of ul.children) li.hidden = false;
        mais.remove();
      });
      alvo.appendChild(mais);
    }
    const total = Number(dados.total);
    if (Number.isFinite(total) && total > itens.length) {
      alvo.appendChild(el('p', 'suave', `O DJEN tem ${total} publicações deste processo; ficam guardadas as ${itens.length} mais recentes. As anteriores, consulte direto no DJEN.`));
    }
  }
  const falha = el('div', 'msg erro', erro || '');
  falha.setAttribute('role', 'alert');
  falha.hidden = !erro;
  const acoes = el('div', 'acoes');
  const b = botao('Atualizar pelo DJEN', 'secundario');
  acoes.appendChild(b);
  if (dados && dados.consultadoEm) acoes.appendChild(el('span', 'suave', `Consulta ao DJEN ${T.descreverQuando(dados.consultadoEm, agora())}.`));
  alvo.appendChild(acoes);
  alvo.appendChild(falha);
  b.addEventListener('click', async () => {
    b.disabled = true;
    let r;
    try {
      r = await PD.atualizarCache(digitos);
    } catch (e) {
      r = { ok: false, erro: 'O DJEN não respondeu. Tente de novo em alguns minutos.' };
    }
    const novo = await PD.doProcesso(digitos);
    desenharPublicacoesProcesso(alvo, digitos, novo, { aoMudar, erro: r.ok ? '' : (r.erro || 'O DJEN não respondeu. Tente de novo em alguns minutos.') });
    if (typeof aoMudar === 'function') aoMudar(novo);
  });
}

async function itemProcesso(p) {
  const d = T.descreverProcesso(p);
  const li = el('li');
  li.appendChild(el('div', 'proc-nome', d.titulo));
  if (d.meta.length) li.appendChild(el('div', 'proc-meta', d.meta.join(T.SEP)));
  const info = el('div', 'proc-info');
  info.hidden = true;
  li.appendChild(info);
  const linhaDjen = el('p', 'proc-djen', '');
  li.appendChild(linhaDjen);
  const detalhe = el('p', 'proc-detalhe', '');
  li.appendChild(detalhe);
  const acao = el('div', 'proc-acao');
  const bPub = botao('Ver as publicações', 'secundario');
  bPub.setAttribute('aria-expanded', 'false');
  const b = botao('Ver a linha do tempo', 'secundario');
  b.setAttribute('aria-expanded', 'false');
  acao.appendChild(bPub);
  acao.appendChild(b);
  li.appendChild(acao);
  const painelPub = el('div', 'bloco-proc');
  painelPub.hidden = true;
  li.appendChild(painelPub);
  const painel = el('div', 'linha');
  painel.hidden = true;
  li.appendChild(painel);

  let dados = await PD.doProcesso(p.digitos);
  linhaDjen.textContent = resumoDjen(p, dados);
  let lt = await H.linhaDoTempo(p.digitos);
  preencherInfo(info, lt);
  detalhe.textContent = resumoGuardado(lt);
  // Sem índice no DataJud não há linha do tempo para abrir nem atualizar.
  b.hidden = !!lt.semDatajud;

  const marcarAberto = () => li.classList.toggle('aberto', !painel.hidden || !painelPub.hidden);
  let pubDesenhado = false;
  bPub.addEventListener('click', () => {
    const abrir = bPub.getAttribute('aria-expanded') !== 'true';
    bPub.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    bPub.textContent = abrir ? 'Fechar as publicações' : 'Ver as publicações';
    painelPub.hidden = !abrir;
    marcarAberto();
    if (abrir && !pubDesenhado) {
      pubDesenhado = true;
      desenharPublicacoesProcesso(painelPub, p.digitos, dados, { aoMudar: (novo) => { dados = novo; linhaDjen.textContent = resumoDjen(p, novo); } });
    }
  });
  let desenhado = false;
  b.addEventListener('click', () => {
    const abrir = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    b.textContent = abrir ? 'Fechar a linha do tempo' : 'Ver a linha do tempo';
    painel.hidden = !abrir;
    marcarAberto();
    if (abrir && !desenhado) {
      desenhado = true;
      desenharLinha(painel, lt, { aoMudar: (novo) => { lt = novo; preencherInfo(info, novo); detalhe.textContent = resumoGuardado(novo); } });
    }
  });
  return li;
}

async function desenharProcessos() {
  const procs = ((await armazem.ler('processos')) || []).filter((p) => p && p.digitos && p.ativo !== false);
  const ul = $('listaProcessos');
  ul.textContent = '';
  if (!procs.length) {
    const li = el('li', 'vazio', 'Nenhum processo acompanhado. Para acompanhar um, use as configurações ou mande o número ao seu bot no Telegram. Abaixo, dá para consultar a linha do tempo de um número sem acompanhar.');
    ul.appendChild(li);
    return;
  }
  for (const p of procs) ul.appendChild(await itemProcesso(p));
}

async function consultarAvulso() {
  msg('erroAvulso', '');
  const digitos = T.cnjDigitos($('cnjAvulso').value);
  if (digitos.length !== 20) {
    msg('erroAvulso', 'Cole o número CNJ completo, com 20 dígitos (formato 0000000-00.0000.0.00.0000).');
    return;
  }
  if (!T.cnjValido(digitos)) {
    msg('erroAvulso', 'Este número de processo não confere (o dígito verificador está errado). Copie de novo do processo e cole aqui.');
    return;
  }
  const alvo = $('resultadoAvulso');
  alvo.textContent = '';
  alvo.hidden = false;
  let lt = await H.linhaDoTempo(digitos);
  if (!lt.ok && lt.erro) { msg('erroAvulso', lt.erro); alvo.hidden = true; return; }

  const cabeca = el('div', 'avulso-cabeca');
  cabeca.appendChild(el('div', 'proc-nome', lt.apelido || lt.processoFormatado));
  cabeca.appendChild(el('div', 'proc-meta', [lt.apelido ? lt.processoFormatado : '', lt.tribunal].filter(Boolean).join(T.SEP)));
  const info = el('div', 'proc-info');
  preencherInfo(info, lt);
  cabeca.appendChild(info);
  cabeca.appendChild(el('p', 'proc-detalhe', lt.acompanhado
    ? 'Este processo já está entre os acompanhados.'
    : 'Consulta avulsa: o processo não passa a ser acompanhado.'));
  alvo.appendChild(cabeca);
  const linha = el('div', 'linha');
  alvo.appendChild(linha);
  desenharLinha(linha, lt, { datas: true, aoMudar: (novo) => preencherInfo(info, novo) });
  // Sem nada guardado, a consulta ao DataJud começa sozinha.
  if (!lt.guardado) {
    const b = linha.querySelector('.acoes button');
    if (b) b.click();
  }
}

/* ---------------- início ---------------- */

$('abaPublicacoes').addEventListener('click', () => abrirAba('publicacoes'));
$('abaProcessos').addEventListener('click', () => abrirAba('processos'));
$('abaPublicacoes').addEventListener('keydown', teclaNasAbas);
$('abaProcessos').addEventListener('keydown', teclaNasAbas);
$('btnRecentes').addEventListener('click', () => { if (!pub.carregando && pub.pagina > 0) carregarPagina(pub.pagina - 1, true); });
$('btnAntigas').addEventListener('click', () => { if (!pub.carregando) carregarPagina(pub.pagina + 1, true); });
$('btnContinuar').addEventListener('click', () => { if (!pub.carregando) carregarPagina(pub.pagina, false); });
for (const s of FILTROS) $(s).addEventListener('change', mudarFiltro);
$('btnAvulso').addEventListener('click', () => consultarAvulso().catch(() => msg('erroAvulso', 'A consulta não funcionou. Tente de novo em alguns minutos.')));
$('cnjAvulso').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnAvulso').click(); });

// '#andamentos' é o endereço da aba até a 1.0.0 (botões do Telegram e atalhos antigos).
abrirAba(location.hash === '#processos' || location.hash === '#andamentos' ? 'processos' : 'publicacoes');
atualizarFiltros().finally(() => carregarPagina(0, false));
