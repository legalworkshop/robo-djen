/**
 * historico.js: histórico das publicações do DJEN (paginado, da mais recente para a mais antiga,
 * até 01/01/2020) e linha do tempo de andamentos pelo DataJud.
 * Contrato: desenho/contrato-historico.md, seção 1.
 *
 * Usado pela página historico.html (contexto de página da extensão) e pelo service worker (menu
 * do Telegram). Nada aqui toca em chrome.* nem chama fetch: o armazenamento vai por armazem.js e
 * as consultas por djen.js e datajud.js. Imports estáticos (o service worker proíbe import()).
 *
 * Regras que valem para quem chama:
 * - Publicação do histórico nunca gera aviso (Telegram ou notificação) e nunca entra em
 *   idsAvisados nem em publicacoes: o motor só lê essas duas chaves.
 * - Consulta da linha do tempo não mexe em processos (ultimaVista, situacao): o aviso de andamento
 *   novo continua com a rotina do DataJud.
 * - As chaves historico e andamentos são gravadas só por este módulo. Ler direto pelo armazém é
 *   permitido, mas o formato pode mudar; prefira as funções abaixo.
 * - O DataJud dá andamento, nunca intimação nem prazo.
 *
 * ===========================================================================================
 * API EXPORTADA
 * ===========================================================================================
 *
 * paginaPublicacoes(pedido, opcoes) => Promise<PaginaHistorico>
 *   pedido: { pagina = 0, tamanho = 10, filtro = { oab: "", tribunal: "", tipo: "", origem: "" } }
 *     filtro.origem (1.1.0, contrato-processo-djen.md, seção 2): "" junta as publicações das OABs com
 *     as dos processos acompanhados (pelo número, lib/processoDjen.js) a partir da fronteira segura;
 *     "oab" só as das OABs (o comportamento da 0.3.0); "processos" só as dos processos acompanhados,
 *     do cache por processo (as mais recentes de cada um), sem consulta ao DJEN.
 *     pagina começa em 0 (a mais recente). tamanho vai de 1 a 50.
 *     filtro.oab no formato "123456/SP" (pontuação e zeros à esquerda são ignorados); vazio mistura
 *     todas as OABs ativas. filtro.tribunal ("TJSP") e filtro.tipo ("Intimação") comparam sem
 *     diferenciar maiúsculas. O filtro vale sobre o que já foi carregado, e o motor busca para
 *     trás até completar a página filtrada (ou chegar ao piso).
 *   opcoes: { prazoMs, maxConsultas = 30, aoBuscar, dormir, timeoutMs }
 *     prazoMs: instante (Date.now()) a partir do qual nenhuma consulta nova ao DJEN começa (há 30 s
 *       de margem por consulta). No service worker, use algo como Date.now() + 25000; a página
 *       pode omitir. Esgotado o prazo, a resposta sai com incompleto: true.
 *     maxConsultas: teto de janelas consultadas nesta chamada (cada janela pode paginar no DJEN, até
 *       5 páginas). Vale também um teto fixo de 18 páginas pedidas por chamada (limite de 20 do DJEN).
 *     aoBuscar({ oab, ini, fim, sentido }): chamado antes de cada janela; sentido é "antigas" ou
 *       "recentes"; ini e fim em "AAAA-MM-DD". Serve para "Buscando no DJEN publicações de
 *       <mês/ano>..." (use fim). Erro lançado aqui é ignorado.
 *     dormir, timeoutMs: repassados a djen.buscarPorOab (testes).
 *   Chamadas no mesmo contexto entram em fila (uma por vez).
 *
 * PaginaHistorico: {
 *   ok: boolean,            false quando alguma consulta ao DJEN falhou nesta chamada, ou não há
 *                           OAB ativa; itens ainda traz o que deu para montar
 *   itens: ItemPagina[],    no máximo tamanho, da mais recente para a mais antiga
 *   pagina: number,
 *   temMaisAntigas: boolean, vale pedir pagina + 1
 *   temMaisRecentes: boolean, pagina > 0
 *   total: number,          publicações conhecidas até agora no recorte (cresce conforme o motor
 *                           busca para trás; não é o total do DJEN)
 *   cobertoAte: string,     "AAAA-MM-DD": a lista está completa desta data até hoje; com fim,
 *                           é o piso "2020-01-01"; vazio se nada foi buscado ainda
 *   fim: boolean,           todas as OABs do recorte chegaram ao piso: não há mais antigas
 *   incompleto: boolean,    parou por prazoMs, maxConsultas ou o teto de pedidos antes de completar
 *                           a página (a próxima chamada continua de onde parou)
 *   limiteAlcancado: boolean, a página pedida passa do que o cache comporta: teto geral
 *                           (LIMITES.historico.itens) ou cota da OAB da fronteira (cotaPorOab);
 *                           não há de onde continuar, e temMaisAntigas fica falso
 *   erro: string|null       mensagem para o advogado, já em português (também o aviso de dia com
 *                           publicações demais, que não deixa ok falso)
 * }
 *
 * ItemPagina = ItemHistorico + { apelido: string (do processo acompanhado, ou ""),
 *   processoFormatado: string (NNNNNNN-DD.AAAA.J.TR.OOOO, ou ""), acompanhado: boolean (o processo
 *   está entre os acompanhados), daMinhaOab: boolean (a OAB do advogado está entre as destinatárias) }
 *   Com origem "processos" a resposta traz também porProcesso: true (a lista é o cache por processo,
 *   que guarda só as mais recentes de cada um).
 *
 * ItemHistorico (como fica guardado em historico.itens): {
 *   id: string (id do DJEN), hash: string, oab: string ("123456/SP", a primeira OAB que o achou),
 *   oabs: string[] (OABs do advogado a que se destina; vazio só na avisada de antes da 0.3.0, que
 *   não guardava as OABs), data: "AAAA-MM-DD" (disponibilização), tribunal, tipo,
 *   processo: string (20 dígitos, ou ""), orgao, classe, trecho: string (até 300 caracteres),
 *   texto: string (até 8.000 caracteres; vazio quando descartado por espaço ou não guardado),
 *   textoCortado: boolean (o texto guardado não é o integral: leia na certidão ou no DJEN),
 *   linkCertidao: string, avisadoEm?: string (ISO, quando o robô já avisou esta publicação),
 *   origem?: "avisada" (veio de publicacoes e ainda não foi confirmada pelo DJEN)
 * }
 *
 * filtrosDisponiveis() => Promise<{ oabs: string[], tribunais: string[], tipos: string[] }>
 *   OABs ativas ("123456/SP") e os tribunais e tipos presentes no cache, em ordem alfabética.
 *
 * itemPorId(id) => Promise<ItemPagina|null>
 *   Procura no cache pelo id do DJEN (ou pelo hash). Para o botão "abrir" do Telegram (h:v:<id>).
 *
 * paraPublicacao(item) => Object
 *   Converte ItemHistorico no formato de publicação de djen.normalizar ({ id, hash,
 *   dataDisponibilizacao, tribunal, processo (formatado), processoDigitos, tipo, orgao, classe,
 *   texto, linkCertidao, linkTribunal: "", oabs }), para mensagens.msgPublicacao e
 *   msgPublicacaoBotoes. texto cai no trecho quando o texto guardado está vazio. Pura.
 *
 * linhaDoTempo(digitos, opcoes) => Promise<LinhaDoTempo>
 *   digitos: número CNJ (aceita pontuação). Processo acompanhado ou qualquer número CNJ válido
 *   (consulta avulsa, que não passa a acompanhar).
 *   opcoes: { atualizar = false, timeoutMs, chave, aoAtualizarChave }
 *     sem atualizar: devolve o guardado, sem consultar (guardado: false quando não há).
 *     com atualizar: consulta o DataJud (cerca de 1 minuto; até 120 s) e guarda o resultado. Só
 *     na página: no service worker a consulta não cabe.
 *     timeoutMs, chave, aoAtualizarChave: repassados a datajud.consultar.
 *
 * LinhaDoTempo: {
 *   ok: boolean, erro: string|null,
 *   processo: string (20 dígitos), processoFormatado: string, apelido: string,
 *   acompanhado: boolean, tribunal: string ("TJSP"), classe: string, orgao: string,
 *   movimentos: [{ dataHora (ISO UTC), descricao (nome e código), complementos (texto, pode ser
 *     vazio), grau ("G1", "G2"...; use util.grauTexto), orgao, codigo }], do mais recente para o
 *     mais antigo, até 300,
 *   ultimaCarga: string (ISO; última carga do tribunal no DataJud, ou ""),
 *   consultadoEm: string (ISO da consulta guardada, ou ""),
 *   guardado: boolean (há resultado guardado ou acabou de ser consultado),
 *   encontrado: boolean (o DataJud devolveu algum registro do processo)
 * }
 *   Com atualizar e falha do DataJud: ok false, erro, e os campos do guardado anterior (se houver).
 *
 * cotaPorOab(nAtivas) => number
 *   Itens que cada OAB pode ter no cache: LIMITES.historico.itens dividido pelas OABs ativas, com
 *   piso de 100. Uma OAB movimentada não empurra para fora o histórico de outra pouco movimentada.
 *
 * Constantes: PISO ("2020-01-01"), TAMANHO_PAGINA (10).
 */
import * as armazem from "./armazem.js";
import * as djen from "./djen.js";
import * as datajud from "./datajud.js";
import * as processoDjen from "./processoDjen.js";
import { agora, hoje, somarDias, dataDoInstante, dataBr, cnjSoDigitos, cnjFormatar, cnjValido, resumirTexto, descreverMovimento, textoPlano } from "./util.js";

/** Data mais antiga buscada no DJEN (medido em 17/12/2026: nada antes de 2021 para a OAB de teste). */
export const PISO = "2020-01-01";
/** Publicações por página na extensão. */
export const TAMANHO_PAGINA = 10;

const CHAVE = "historico";
const JANELA_INICIAL = 30;      // dias
const JANELA_MAXIMA = 365;      // dias
const POUCOS_ITENS = 10;        // janela com menos que isso dobra
const MUITOS_ITENS = 100;       // janela com mais que isso cai pela metade (uma página do DJEN)
const MAX_CONSULTAS = 30;
const MARGEM_MS = 30000;        // tempo de uma consulta ao DJEN: não começa outra sem essa folga
/** Páginas de 100 por janela no histórico. Acima disso a janela é grande demais e se quebra em
 *  partes menores (com o count do DJEN, a quebra custa uma consulta só). */
const PAGINAS_POR_JANELA = 5;
/** Pedidos ao DJEN (páginas) por chamada, abaixo do X-RateLimit-Limit de 20: o histórico não
 *  disputa a cota com a consulta diária, que é o serviço crítico. O que faltar vem na próxima. */
const MAX_PEDIDOS = 18;
/** Piso da cota por OAB no cache (a cota é o teto de itens dividido pelas OABs ativas). */
const COTA_MINIMA = 100;
const ERRO_SEM_OAB = "Nenhuma OAB ativa. Cadastre uma OAB nas configurações para ver o histórico.";

// ---------------------------------------------------------------------------
// Apoio puro
// ---------------------------------------------------------------------------

const codificador = new TextEncoder();

function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

/** "123456/SP" a partir do número (com ou sem pontuação, zeros à esquerda ignorados) e da UF. */
function chaveOab(oab, uf) {
  const n = String(oab === null || oab === undefined ? "" : oab).replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  const u = String(uf || "").trim().toUpperCase();
  return n && /^[A-Z]{2}$/.test(u) ? n + "/" + u : "";
}

/** "123.456/sp", "123456 SP" ou "123456-SP" viram "123456/SP"; texto sem UF vira "". */
function chaveDeRotulo(rotulo) {
  const m = String(rotulo || "").trim().match(/^([\d.\s]+)\s*[\/\s-]\s*([A-Za-z]{2})$/);
  return m ? chaveOab(m[1], m[2]) : "";
}

function chaveItem(it) {
  if (it.id) return "i:" + String(it.id);
  return it.hash ? "h:" + String(it.hash) : "";
}

/** Compara ids numéricos guardados como texto (mais longo é maior). */
function compararId(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (x.length !== y.length) return x.length - y.length;
  return x < y ? -1 : (x > y ? 1 : 0);
}

/** Mais recente primeiro; no mesmo dia, id maior primeiro. Itens sem data ficam no fim. */
function ordenar(itens) {
  itens.sort((a, b) => {
    if (a.data !== b.data) return a.data < b.data ? 1 : -1;
    return compararId(b.id, a.id);
  });
  return itens;
}

function normalizarCache(h) {
  const c = (h && typeof h === "object") ? h : {};
  if (!c.porOab || typeof c.porOab !== "object" || Array.isArray(c.porOab)) c.porOab = {};
  if (!Array.isArray(c.itens)) c.itens = [];
  return c;
}

function normalizarFiltro(f) {
  const x = f || {};
  const origem = String(x.origem || "").trim().toLowerCase();
  return {
    oab: x.oab ? (chaveDeRotulo(x.oab) || String(x.oab).trim().toUpperCase()) : "",
    tribunal: String(x.tribunal || "").trim(),
    tipo: String(x.tipo || "").trim(),
    origem: origem === "oab" || origem === "processos" ? origem : ""
  };
}

/** Filtro de tribunal e de tipo sobre um item já pronto. */
function passaFiltro(it, filtro) {
  if (filtro.tribunal && !iguaisSemCaixa(it.tribunal, filtro.tribunal)) return false;
  if (filtro.tipo && !iguaisSemCaixa(it.tipo, filtro.tipo)) return false;
  return true;
}

function iguaisSemCaixa(a, b) { return String(a || "").toLowerCase() === String(b || "").toLowerCase(); }

/** Item do cache a partir da publicação normalizada do DJEN. */
function paraItem(pub, k, presentes) {
  const lim = armazem.LIMITES.historico;
  const texto = textoPlano(pub.texto || "");
  const oabs = [k];
  for (const rot of (pub.oabs || [])) {
    const c = chaveDeRotulo(rot);
    if (c && presentes.has(c) && !oabs.includes(c)) oabs.push(c);
  }
  return {
    id: String(pub.id || ""),
    hash: String(pub.hash || ""),
    oab: k,
    oabs,
    data: pub.dataDisponibilizacao || "",
    tribunal: pub.tribunal || "",
    tipo: pub.tipo || "",
    processo: pub.processoDigitos && pub.processoDigitos.length === 20 ? pub.processoDigitos : "",
    orgao: pub.orgao || "",
    classe: pub.classe || "",
    trecho: resumirTexto(texto, lim.trecho),
    texto: texto.length > lim.texto ? texto.slice(0, lim.texto) : texto,
    textoCortado: texto.length > lim.texto,
    linkCertidao: pub.linkCertidao || ""
  };
}

/** Funde o novo no velho (mesma publicação): une as OABs, fica o texto mais longo. */
function mesclarItem(velho, novo) {
  const r = Object.assign({}, velho);
  for (const campo of ["hash", "data", "tribunal", "tipo", "processo", "orgao", "classe", "trecho", "linkCertidao"]) {
    if (novo[campo]) r[campo] = novo[campo];
  }
  const oabs = (velho.oabs || []).slice();
  for (const o of (novo.oabs || [])) if (!oabs.includes(o)) oabs.push(o);
  r.oabs = oabs;
  r.oab = velho.oab || novo.oab || oabs[0] || "";
  if (String(novo.texto || "").length > String(velho.texto || "").length) {
    r.texto = novo.texto;
    r.textoCortado = !!novo.textoCortado;
  }
  if (!r.avisadoEm && novo.avisadoEm) r.avisadoEm = novo.avisadoEm;
  if (novo.origem !== "avisada") delete r.origem;
  return r;
}

function juntarItens(hist, novos) {
  const indice = new Map();
  hist.itens.forEach((it, i) => { const c = chaveItem(it); if (c) indice.set(c, i); });
  for (const n of novos) {
    const c = chaveItem(n);
    if (!c) continue;
    if (indice.has(c)) {
      const i = indice.get(c);
      hist.itens[i] = mesclarItem(hist.itens[i], n);
    } else {
      indice.set(c, hist.itens.length);
      hist.itens.push(n);
    }
  }
}

function bytesDe(valor) { return codificador.encode(JSON.stringify(valor)).length; }

/**
 * Itens que cada OAB pode ter no cache: o teto dividido pelas OABs ativas, com piso de 100. Uma
 * OAB movimentada não empurra para fora o histórico de uma OAB pouco movimentada.
 */
export function cotaPorOab(nAtivas) {
  const teto = armazem.LIMITES.historico.itens;
  return Math.max(Math.min(COTA_MINIMA, teto), Math.floor(teto / Math.max(1, Math.floor(Number(nAtivas) || 1))));
}

function temOab(it, k) { return Array.isArray(it.oabs) && it.oabs.includes(k); }

function contarDaOab(hist, k) {
  let n = 0;
  for (const it of hist.itens) if (temOab(it, k)) n++;
  return n;
}

/**
 * Cota por OAB: com mais itens que a cota, os dias mais antigos daquela OAB saem dela (o item que
 * também é de outra OAB fica, só para a outra) e cobertoAte dela vai para o dia seguinte ao
 * descartado. hist.itens já ordenado. Altera hist.
 */
function aplicarCota(hist, nAtivas) {
  const cota = cotaPorOab(nAtivas);
  for (const k of Object.keys(hist.porOab)) {
    let vistos = 0;
    let corte = null;
    for (const it of hist.itens) {
      if (!temOab(it, k)) continue;
      if (vistos === cota) { corte = it.data || ""; break; }
      vistos++;
    }
    if (corte === null) continue;
    const ficam = [];
    for (const it of hist.itens) {
      if (temOab(it, k) && (!it.data || it.data <= corte)) {
        it.oabs = it.oabs.filter((o) => o !== k);
        if (!it.oabs.length) continue;
        if (it.oab === k) it.oab = it.oabs[0];
      }
      ficam.push(it);
    }
    hist.itens = ficam;
    const e = hist.porOab[k];
    const seguinte = corte ? somarDias(corte, 1) : null;
    if (e && seguinte && (!e.cobertoAte || e.cobertoAte < seguinte)) { e.cobertoAte = seguinte; e.fim = false; }
    // Marca a cota que cortou: o corte é por dia inteiro, então a OAB pode ficar um pouco abaixo
    // da cota e, mesmo assim, nada mais antigo cabe (cotaCheia).
    if (e) e.cota = cota;
  }
}

/**
 * Aplica o teto do cache: primeiro a cota por OAB (aplicarCota); depois descarta o texto dos mais
 * antigos; por fim, dia a dia, os itens mais antigos, levando cobertoAte de cada OAB para o dia
 * seguinte ao descartado (a lista segue completa de cobertoAte em diante). nAtivas: OABs ativas,
 * para a cota. Altera hist. Pura (sem armazém).
 */
function aparar(hist, nAtivas) {
  const lim = armazem.LIMITES.historico;
  ordenar(hist.itens);
  aplicarCota(hist, nAtivas);
  const tamanhos = hist.itens.map((it) => bytesDe(it) + 1);
  let total = bytesDe(hist.porOab) + 32 + tamanhos.reduce((s, n) => s + n, 0);
  for (let i = hist.itens.length - 1; i >= 0 && total > lim.bytes; i--) {
    const it = hist.itens[i];
    if (!it.texto) continue;
    it.texto = "";
    it.textoCortado = true;
    const novo = bytesDe(it) + 1;
    total -= tamanhos[i] - novo;
    tamanhos[i] = novo;
  }
  while (hist.itens.length && (hist.itens.length > lim.itens || total > lim.bytes)) {
    const d = hist.itens[hist.itens.length - 1].data;
    while (hist.itens.length && hist.itens[hist.itens.length - 1].data === d) {
      hist.itens.pop();
      total -= tamanhos.pop();
    }
    const seguinte = d ? somarDias(d, 1) : null;
    if (!seguinte) continue;
    for (const e of Object.values(hist.porOab)) {
      if (e && e.cobertoAte && e.cobertoAte <= d) { e.cobertoAte = seguinte; e.fim = false; }
    }
  }
  return hist;
}

/**
 * Tira do cache as OABs que saíram da lista (e os itens só delas). Sem OAB nenhuma, esvazia.
 * Com alguma OAB removida, saem também os itens sem OAB (avisadas de antes da 0.3.0, sem saber de
 * que OAB eram), e semOabFora impede que voltem pela fusão com publicacoes.
 */
function sincronizar(hist, presentes) {
  const removida = Object.keys(hist.porOab).some((k) => !presentes.has(k));
  if (removida) hist.semOabFora = true;
  if (presentes.size === 0) { hist.porOab = {}; hist.itens = []; return hist; }
  for (const k of Object.keys(hist.porOab)) if (!presentes.has(k)) delete hist.porOab[k];
  const ficam = [];
  for (const it of hist.itens) {
    const antes = Array.isArray(it.oabs) ? it.oabs : [];
    if (antes.length === 0) {
      if (hist.semOabFora) continue;
      it.oabs = [];
      ficam.push(it);
      continue;
    }
    const depois = antes.filter((o) => presentes.has(o));
    if (depois.length === 0) continue;
    it.oabs = depois;
    if (!depois.includes(it.oab)) it.oab = depois[0];
    ficam.push(it);
  }
  hist.itens = ficam;
  return hist;
}

/**
 * Funde com publicacoes (as já avisadas): marca avisadoEm nos itens do cache e acrescenta as
 * avisadas a partir do dia da última busca para a frente (ate), que o cache ainda não tem. A
 * avisada leva as OABs gravadas com ela (registrarPublicacao, desde a 0.3.0) que ainda estão na
 * lista; se nenhuma estiver, fica de fora. A avisada antiga, sem OABs gravadas, entra sem OAB
 * (aparece sem filtro de OAB), salvo depois de alguma OAB removida (semOabFora).
 */
function fundirAvisadas(hist, publicacoes, ativas, presentes) {
  const indice = new Map();
  for (const it of hist.itens) { const c = chaveItem(it); if (c) indice.set(c, it); }
  let desde = "";
  for (const k of ativas.keys()) {
    const e = hist.porOab[k];
    if (e && e.ate && (!desde || e.ate < desde)) desde = e.ate;
  }
  const lim = armazem.LIMITES.historico;
  const novos = [];
  for (const p of (Array.isArray(publicacoes) ? publicacoes : [])) {
    if (!p || p.id === undefined || p.id === null || p.id === "") continue;
    const existente = indice.get("i:" + String(p.id));
    if (existente) {
      if (!existente.avisadoEm && p.avisadoEm) existente.avisadoEm = p.avisadoEm;
      continue;
    }
    const data = String(p.dataDisponibilizacao || "");
    if (!desde || !data || data < desde) continue;
    const oabs = [];
    if (Array.isArray(p.oabs)) {
      for (const rot of p.oabs) {
        const c = chaveDeRotulo(rot);
        if (c && presentes.has(c) && !oabs.includes(c)) oabs.push(c);
      }
      if (!oabs.length) continue;
    } else if (hist.semOabFora) {
      continue;
    }
    const m = String(p.linkCertidao || "").match(/\/comunicacao\/([^/]+)\/certidao/);
    const digitos = cnjSoDigitos(p.processo);
    novos.push({
      id: String(p.id), hash: m ? m[1] : "", oab: oabs[0] || "", oabs, data,
      tribunal: p.tribunal || "", tipo: p.tipo || "", processo: digitos.length === 20 ? digitos : "",
      orgao: p.orgao || "", classe: p.classe || "", trecho: resumirTexto(textoPlano(p.resumo), lim.trecho),
      texto: "", textoCortado: true, linkCertidao: p.linkCertidao || "",
      avisadoEm: p.avisadoEm || "", origem: "avisada"
    });
  }
  juntarItens(hist, novos);
  return hist;
}

/**
 * Recorte visível e completo: itens das OABs consideradas (e os sem OAB, quando não há filtro de
 * OAB) com data a partir da fronteira segura, isto é, a maior cobertoAte entre as OABs que ainda
 * não chegaram ao piso (OAB sem busca nenhuma deixa o recorte vazio).
 */
function recorte(hist, consideradas, filtro) {
  let limite = "";
  let fimTodos = true;
  let semBusca = false;
  for (const k of consideradas) {
    const e = hist.porOab[k];
    if (!e) { semBusca = true; fimTodos = false; continue; }
    if (!e.fim) {
      fimTodos = false;
      if (e.cobertoAte > limite) limite = e.cobertoAte;
    }
  }
  const conj = new Set(consideradas);
  const itens = semBusca ? [] : hist.itens.filter((it) => {
    const oabs = Array.isArray(it.oabs) ? it.oabs : [];
    if (oabs.length ? !oabs.some((o) => conj.has(o)) : !!filtro.oab) return false;
    if (filtro.tribunal && !iguaisSemCaixa(it.tribunal, filtro.tribunal)) return false;
    if (filtro.tipo && !iguaisSemCaixa(it.tipo, filtro.tipo)) return false;
    return fimTodos || (it.data && it.data >= limite);
  });
  const cobertoAte = semBusca ? "" : (fimTodos ? PISO : limite);
  return { itens, fimTodos, cobertoAte };
}

/** OAB a estender para trás: a que nunca foi buscada; senão, a de fronteira mais recente. */
function escolherOab(hist, consideradas) {
  let melhor = null;
  let melhorData = "";
  for (const k of consideradas) {
    const e = hist.porOab[k];
    if (!e) return k;
    if (e.fim) continue;
    if (melhor === null || e.cobertoAte > melhorData) { melhor = k; melhorData = e.cobertoAte; }
  }
  return melhor;
}

// ---------------------------------------------------------------------------
// Consultas ao DJEN
// ---------------------------------------------------------------------------

async function lerCache() { return normalizarCache(await armazem.ler(CHAVE)); }

/** Funde itens no cache e ajusta a entrada da OAB (ajustar recebe porOab), em fila. */
function aplicar(ctx, itens, ajustar) {
  return armazem.atualizar(CHAVE, (h) => {
    const hist = normalizarCache(h);
    juntarItens(hist, itens);
    if (typeof ajustar === "function") ajustar(hist.porOab);
    return aparar(hist, ctx.ativas.size);
  });
}

/** Janela menor para o período que passou do teto de páginas: pelo count do DJEN, ou um quarto. */
function janelaMenor(dias, total) {
  const n = Number(total);
  if (Number.isFinite(n) && n > 0) return Math.max(1, Math.min(Math.floor(dias / 2), Math.floor(dias * MUITOS_ITENS / n)));
  return Math.max(1, Math.floor(dias / 4));
}

function diasEntre(ini, fim) { return Math.round((Date.parse(fim + "T12:00:00Z") - Date.parse(ini + "T12:00:00Z")) / 86400000) + 1; }

/** Um dia só com mais publicações que o teto de páginas: guarda o que veio e segue, com aviso. */
function avisarDiaCheio(ctx, k, dia) {
  ctx.avisos.push("OAB " + k + ": o DJEN tem mais de " + (PAGINAS_POR_JANELA * 100) + " publicações em " + dataBr(dia) +
    "; o histórico guarda só parte desse dia. Confira o dia inteiro direto no DJEN.");
}

/** Uma janela no DJEN para a OAB k. null quando o orçamento da chamada acabou. */
async function consultarJanela(ctx, k, ini, fim, sentido) {
  if (ctx.consultas >= ctx.maxConsultas || ctx.pedidos >= MAX_PEDIDOS || (ctx.prazo && Date.now() + MARGEM_MS > ctx.prazo)) {
    ctx.incompleto = true;
    return null;
  }
  ctx.consultas++;
  if (typeof ctx.op.aoBuscar === "function") {
    try { await ctx.op.aoBuscar({ oab: k, ini, fim, sentido }); } catch (e) { /* só aviso de progresso */ }
  }
  const o = ctx.ativas.get(k);
  let r;
  try {
    r = await djen.buscarPorOab(o.oab, o.uf, ini, fim, {
      prazoMs: ctx.prazo || undefined, dormir: ctx.op.dormir, timeoutMs: ctx.op.timeoutMs, maxPaginas: PAGINAS_POR_JANELA
    });
  } catch (e) {
    r = { ok: false, itens: [], erro: String((e && e.message) || e), parcial: false, timeout: false, teto: false };
  }
  // Páginas pedidas nesta janela (aproximado pelos itens; o teto pelo count custa uma).
  ctx.pedidos += Math.max(1, Math.ceil(((r.itens && r.itens.length) || 0) / 100));
  if (!r.ok && r.timeout && ctx.prazo && Date.now() + MARGEM_MS > ctx.prazo) {
    // O DJEN parou a paginação por causa do prazo desta chamada: falta de tempo, não falha.
    ctx.incompleto = true;
  } else if (!r.ok && !r.teto) {
    // teto (período com publicações demais) não é falha: quem chamou quebra a janela.
    ctx.erros.push("OAB " + k + ": " + (r.erro || "consulta ao DJEN sem resposta."));
  }
  return r;
}

function itensDaResposta(ctx, r, k) {
  return (r.itens || []).map((p) => paraItem(p, k, ctx.presentes));
}

/**
 * Do dia da última busca (ate, inclusive) até hoje, em janelas de até um ano. Período com
 * publicações demais (teto de páginas) se quebra em janelas menores; cada janela concluída avança
 * ate, então a busca interrompida continua de onde parou na próxima abertura.
 */
async function estenderFrente(ctx, k) {
  const hj = hoje();
  const e0 = (await lerCache()).porOab[k];
  if (!e0) return;
  let ini = e0.ate && e0.ate <= hj ? e0.ate : (e0.cobertoAte && e0.cobertoAte <= hj ? e0.cobertoAte : hj);
  let tam = JANELA_MAXIMA;
  for (;;) {
    let fim = somarDias(ini, tam - 1);
    if (fim > hj) fim = hj;
    const r = await consultarJanela(ctx, k, ini, fim, "recentes");
    if (!r) return;
    const dias = diasEntre(ini, fim);
    if (!r.ok && r.teto && dias > 1) { tam = janelaMenor(dias, r.total); continue; }
    if (!r.ok && r.teto) avisarDiaCheio(ctx, k, ini);
    const itens = itensDaResposta(ctx, r, k);
    if (!r.ok && !r.teto) { if (itens.length) await aplicar(ctx, itens); return; }
    if (itens.length < POUCOS_ITENS) tam = Math.min(Math.max(tam, dias) * 2, JANELA_MAXIMA);
    const instante = agora().toISOString();
    const inicioJanela = ini;
    await aplicar(ctx, itens, (porOab) => {
      const e = porOab[k];
      if (!e) return;
      if (!e.ate || e.ate >= somarDias(inicioJanela, -1)) {
        if (!e.ate || fim > e.ate) e.ate = fim;
        if (fim >= hj) e.atualizadoEm = instante;
      }
    });
    if (fim >= hj) return;
    ini = somarDias(fim, 1);
  }
}

/**
 * Nada mais antigo da OAB k cabe no cache: ela tem tantos itens quanto a cota, ou a cota já cortou
 * os dias mais antigos dela e não cresceu desde então (e.cota).
 */
function cotaCheia(hist, k, nAtivas) {
  const cota = cotaPorOab(nAtivas);
  const e = hist.porOab[k];
  return contarDaOab(hist, k) >= cota || !!(e && e.cota >= cota);
}

/**
 * Uma janela para trás na OAB k. Devolve "ok" (a fronteira recuou), "fim" (chegou ao piso),
 * "parou" (orçamento), "erro", "encolheu" (o período tinha publicações demais: a janela ficou
 * menor e vale tentar de novo) ou "travado" (a cota da OAB no cache está cheia, ou o teto do
 * cache desfez o avanço: nada mais antigo cabe).
 */
async function estenderTras(ctx, k) {
  const hj = hoje();
  const h0 = await lerCache();
  const e0 = h0.porOab[k];
  if (e0 && e0.fim) return "fim";
  if (e0 && cotaCheia(h0, k, ctx.ativas.size)) return "travado";
  const janela = e0 && e0.janela > 0 ? clamp(Math.floor(e0.janela), 1, JANELA_MAXIMA) : JANELA_INICIAL;
  const fim = e0 ? somarDias(e0.cobertoAte, -1) : hj;
  if (!fim || fim < PISO) {
    await aplicar(ctx, [], (porOab) => { if (porOab[k]) { porOab[k].fim = true; porOab[k].cobertoAte = PISO; } });
    return "fim";
  }
  let ini = somarDias(fim, -(janela - 1));
  if (ini < PISO) ini = PISO;
  const r = await consultarJanela(ctx, k, ini, fim, "antigas");
  if (!r) return "parou";
  const esperado = e0 ? e0.cobertoAte : null;
  const dias = diasEntre(ini, fim);
  if (!r.ok && r.teto && dias > 1) {
    // Período com publicações demais: grava a janela menor sem mexer na fronteira. OAB sem busca
    // ainda ganha a entrada com a fronteira em amanhã (nada coberto), para guardar a janela.
    const menor = janelaMenor(dias, r.total);
    const instante = agora().toISOString();
    await aplicar(ctx, [], (porOab) => {
      const e = porOab[k];
      if (!e0) {
        if (!e) porOab[k] = { cobertoAte: somarDias(hj, 1), fim: false, ate: hj, atualizadoEm: instante, janela: menor };
        return;
      }
      if (e && e.cobertoAte === esperado) e.janela = menor;
    });
    return "encolheu";
  }
  if (!r.ok && r.teto) avisarDiaCheio(ctx, k, ini);
  const itens = itensDaResposta(ctx, r, k);
  if (!r.ok && !r.teto) { if (itens.length) await aplicar(ctx, itens); return "erro"; }

  const n = itens.length;
  const proxima = n < POUCOS_ITENS ? Math.min(janela * 2, JANELA_MAXIMA) : (n > MUITOS_ITENS ? Math.max(1, Math.floor(janela / 2)) : janela);
  const instante = agora().toISOString();
  const depois = await aplicar(ctx, itens, (porOab) => {
    const e = porOab[k];
    if (!e0) {
      if (!e) porOab[k] = { cobertoAte: ini, fim: ini <= PISO, ate: hj, atualizadoEm: instante, janela: proxima };
      return;
    }
    if (e && e.cobertoAte === esperado) {
      e.cobertoAte = ini;
      e.fim = ini <= PISO;
      e.janela = proxima;
      delete e.cota; // volta se a cota cortar de novo (aparar, logo depois)
    }
  });
  const e1 = depois.porOab[k];
  if (!e1) return "travado";
  if (e1.fim) return "fim";
  if (esperado && !(e1.cobertoAte < esperado)) return "travado";
  return "ok";
}

// ---------------------------------------------------------------------------
// API: publicações
// ---------------------------------------------------------------------------

let filaPaginas = Promise.resolve();

/** Página do histórico de publicações. Formato completo no cabeçalho do módulo. */
export function paginaPublicacoes(pedido, opcoes) {
  const passo = filaPaginas.then(() => montarPagina(pedido || {}, opcoes || {}));
  filaPaginas = passo.then(() => undefined, () => undefined);
  return passo;
}

async function oabsDoArmazem() {
  const lista = await armazem.ler("oabs");
  const presentes = new Set();
  const ativas = new Map();
  for (const o of (Array.isArray(lista) ? lista : [])) {
    const k = chaveOab(o && o.oab, o && o.uf);
    if (!k) continue;
    presentes.add(k);
    if (o.ativa !== false && !ativas.has(k)) ativas.set(k, { oab: String(o.oab), uf: String(o.uf).trim().toUpperCase() });
  }
  return { presentes, ativas };
}

async function apelidos() {
  const mapa = new Map();
  for (const p of (await armazem.ler("processos"))) {
    if (p && p.digitos && p.ativo !== false) mapa.set(String(p.digitos), String(p.apelido || ""));
  }
  return mapa;
}

function enfeitar(it, mapaApelidos) {
  const r = Object.assign({}, it);
  r.oabs = Array.isArray(it.oabs) ? it.oabs.slice() : [];
  r.apelido = (it.processo && mapaApelidos.get(it.processo)) || "";
  r.acompanhado = !!(it.processo && mapaApelidos.has(it.processo));
  // Item do cache das OABs: achado pela OAB (a avisada sem OAB gravada, de antes da 0.3.0, também).
  r.daMinhaOab = true;
  r.processoFormatado = it.processo ? cnjFormatar(it.processo) : "";
  // Item guardado por versão anterior pode ter o HTML cru do DJEN (STJ): limpa na leitura.
  if (r.texto) r.texto = textoPlano(r.texto);
  if (r.trecho) r.trecho = resumirTexto(textoPlano(r.trecho), armazem.LIMITES.historico.trecho);
  return r;
}

/**
 * Página só com as publicações dos processos acompanhados (cache por processo, sem consulta ao
 * DJEN). fim: não há mais nada guardado; porProcesso avisa que o cache guarda só as mais recentes.
 */
async function paginaDeProcessos(resposta, pagina, tamanho, filtro) {
  const todos = (await processoDjen.deTodos()).filter((it) => passaFiltro(it, filtro));
  const alvo = (pagina + 1) * tamanho;
  return Object.assign(resposta, {
    itens: todos.slice(pagina * tamanho, alvo), total: todos.length, temMaisAntigas: todos.length > alvo,
    fim: todos.length <= alvo, cobertoAte: "", porProcesso: true
  });
}

async function montarPagina(pedido, op) {
  const pagina = Math.max(0, Math.floor(Number(pedido.pagina) || 0));
  const tamanho = clamp(Math.floor(Number(pedido.tamanho) || TAMANHO_PAGINA), 1, 50);
  const filtro = normalizarFiltro(pedido.filtro);
  const alvo = (pagina + 1) * tamanho;
  const teto = armazem.LIMITES.historico.itens;
  const resposta = {
    ok: true, itens: [], pagina, temMaisAntigas: false, temMaisRecentes: pagina > 0, total: 0,
    cobertoAte: "", fim: false, incompleto: false, limiteAlcancado: false, erro: null
  };

  const { presentes, ativas } = await oabsDoArmazem();
  await armazem.atualizar(CHAVE, (h) => aparar(sincronizar(normalizarCache(h), presentes), ativas.size));
  if (filtro.origem === "processos") return paginaDeProcessos(resposta, pagina, tamanho, filtro);
  if (ativas.size === 0) {
    // Sem OAB, a mistura vira só a dos processos acompanhados (quando há).
    if (!filtro.origem && !filtro.oab && (await processoDjen.deTodos()).length) return paginaDeProcessos(resposta, pagina, tamanho, filtro);
    return Object.assign(resposta, { ok: false, erro: ERRO_SEM_OAB });
  }

  let consideradas = [...ativas.keys()];
  if (filtro.oab) {
    if (!ativas.has(filtro.oab)) {
      return Object.assign(resposta, { ok: false, erro: "A OAB " + filtro.oab + " não está entre as OABs ativas." });
    }
    consideradas = [filtro.oab];
  }

  const prazo = typeof op.prazoMs === "number" && Number.isFinite(op.prazoMs) && op.prazoMs > 0 ? op.prazoMs : 0;
  const ctx = {
    op, ativas, presentes, prazo, erros: [], avisos: [], incompleto: false, travado: false, consultas: 0, pedidos: 0,
    maxConsultas: op.maxConsultas > 0 ? Math.floor(op.maxConsultas) : MAX_CONSULTAS
  };

  // Primeira abertura do dia: busca para a frente, do último dia buscado até hoje.
  const inicio = await lerCache();
  const hj = hoje();
  for (const k of consideradas) {
    const e = inicio.porOab[k];
    if (e && dataDoInstante(e.atualizadoEm) !== hj) await estenderFrente(ctx, k);
  }

  // Para trás, OAB por OAB, até completar a página (ou o piso, o teto do cache, o orçamento).
  const meta = Math.min(alvo, teto);
  for (let volta = 0; volta < 500; volta++) {
    const hist = await lerCache();
    const v = recorte(hist, consideradas, filtro);
    if (v.itens.length >= meta || v.fimTodos) break;
    const k = escolherOab(hist, consideradas);
    if (!k) break;
    const s = await estenderTras(ctx, k);
    if (s === "parou" || s === "erro") break;
    // Cota cheia: não há de onde continuar (limiteAlcancado, não incompleto).
    if (s === "travado") { ctx.travado = true; break; }
  }

  // Fusão com as já avisadas, depois das buscas: marca avisadoEm e traz as avisadas do dia.
  const publicacoes = await armazem.ler("publicacoes");
  const hist = await armazem.atualizar(CHAVE, (h) => aparar(fundirAvisadas(normalizarCache(h), publicacoes, ativas, presentes), ativas.size));
  const v = recorte(hist, consideradas, filtro);
  if (!ctx.travado && !v.fimTodos && v.itens.length <= alvo) {
    // A página encheu antes de a busca esbarrar na cota: confere sem consultar se dá para ir além.
    const k = escolherOab(hist, consideradas);
    if (k && hist.porOab[k] && cotaCheia(hist, k, ativas.size)) ctx.travado = true;
  }
  const mapa = await apelidos();
  let lista = v.itens.map((it) => enfeitar(it, mapa));
  if (!filtro.origem && !filtro.oab) {
    // Mistura com as publicações dos processos acompanhados, só da fronteira segura para a frente:
    // a lista continua completa de cobertoAte até hoje.
    const porId = new Map(lista.map((it) => [String(it.id), it]));
    for (const it of await processoDjen.deTodos()) {
      if (!passaFiltro(it, filtro)) continue;
      if (!v.fimTodos && !(it.data && it.data >= v.cobertoAte)) continue;
      const ja = porId.get(String(it.id));
      if (ja) { ja.acompanhado = true; continue; }
      porId.set(String(it.id), it);
      lista.push(it);
    }
    lista = ordenar(lista);
  }
  resposta.itens = lista.slice(pagina * tamanho, alvo);
  resposta.total = lista.length;
  resposta.cobertoAte = v.cobertoAte;
  resposta.fim = v.fimTodos;
  resposta.limiteAlcancado = !v.fimTodos && lista.length <= alvo && (ctx.travado || alvo >= teto);
  resposta.temMaisAntigas = lista.length > alvo || (!v.fimTodos && alvo < teto && !ctx.travado);
  resposta.incompleto = ctx.incompleto && !resposta.limiteAlcancado;
  if (ctx.erros.length) { resposta.ok = false; }
  const mensagens = ctx.erros.concat(ctx.avisos);
  if (mensagens.length) resposta.erro = mensagens.join(" ");
  return resposta;
}

/**
 * OABs ativas e os tribunais e tipos presentes nos caches (OABs e processos acompanhados), para os
 * filtros da página. temProcessos: há processo acompanhado (o filtro de origem só faz sentido aí).
 */
export async function filtrosDisponiveis() {
  const { ativas } = await oabsDoArmazem();
  const hist = await lerCache();
  const tribunais = new Set();
  const tipos = new Set();
  const doProcesso = await processoDjen.deTodos();
  for (const it of hist.itens.concat(doProcesso)) {
    if (it.tribunal) tribunais.add(it.tribunal);
    if (it.tipo) tipos.add(it.tipo);
  }
  const temProcessos = ((await armazem.ler("processos")) || []).some((p) => p && p.digitos && p.ativo !== false);
  const ordem = (a, b) => a.localeCompare(b, "pt-BR");
  return { oabs: [...ativas.keys()].sort(ordem), tribunais: [...tribunais].sort(ordem), tipos: [...tipos].sort(ordem), temProcessos };
}

/** Publicação guardada pelo id do DJEN (ou pelo hash); null se não estiver no cache. */
export async function itemPorId(id) {
  const alvo = String(id === null || id === undefined ? "" : id).trim();
  if (!alvo) return null;
  const hist = await lerCache();
  const it = hist.itens.find((x) => String(x.id) === alvo) || hist.itens.find((x) => x.hash && String(x.hash) === alvo);
  if (it) return enfeitar(it, await apelidos());
  // Publicação de processo acompanhado (aba Processos, botão Publicações do Telegram).
  return processoDjen.itemPorId(alvo);
}

/** ItemHistorico no formato de publicação de djen.normalizar (para mensagens.msgPublicacao). Pura. */
export function paraPublicacao(item) {
  const it = item || {};
  const digitos = cnjSoDigitos(it.processo);
  return {
    id: String(it.id || ""),
    hash: String(it.hash || ""),
    dataDisponibilizacao: it.data || "",
    tribunal: it.tribunal || "",
    processo: digitos.length === 20 ? cnjFormatar(digitos) : "",
    processoDigitos: digitos.length === 20 ? digitos : "",
    tipo: it.tipo || "",
    orgao: it.orgao || "",
    classe: it.classe || "",
    texto: textoPlano(it.texto || it.trecho || ""),
    linkCertidao: it.linkCertidao || "",
    linkTribunal: "",
    oabs: Array.isArray(it.oabs) ? it.oabs.slice() : []
  };
}

// ---------------------------------------------------------------------------
// API: linha do tempo (DataJud)
// ---------------------------------------------------------------------------

function paraMovimento(m) {
  const comps = Array.isArray(m.complementos) ? m.complementos : [];
  return {
    dataHora: m.dataHora,
    descricao: descreverMovimento(m),
    complementos: comps.length ? resumirTexto(comps.join("; "), 300) : "",
    grau: m.grau || "",
    orgao: m.orgao || "",
    codigo: m.codigo === undefined ? null : m.codigo
  };
}

/**
 * Teto em bytes de andamentos (a cota do chrome.storage.local é de 10 MB para tudo, e gravação que
 * passa dela falha, inclusive a de idsAvisados). Na ordem de descarte (chaves, sem o processo que
 * acabou de ser consultado): primeiro os complementos, depois os processos inteiros e, por último,
 * os movimentos mais antigos do próprio processo. Altera mapa.
 */
function apararAndamentos(mapa, chaves, atual) {
  const limite = armazem.LIMITES.andamentos.bytes;
  const tamanho = new Map();
  let total = 2;
  for (const k of Object.keys(mapa)) { const n = bytesDe(k) + bytesDe(mapa[k]) + 2; tamanho.set(k, n); total += n; }
  const remedir = (k) => { const n = bytesDe(k) + bytesDe(mapa[k]) + 2; total += n - tamanho.get(k); tamanho.set(k, n); };
  for (const k of chaves) {
    if (total <= limite) return mapa;
    const movs = (mapa[k] && Array.isArray(mapa[k].movimentos)) ? mapa[k].movimentos : [];
    if (!movs.some((m) => m && m.complementos)) continue;
    for (const m of movs) if (m && m.complementos) m.complementos = "";
    remedir(k);
  }
  for (const k of chaves) {
    if (total <= limite) return mapa;
    total -= tamanho.get(k);
    tamanho.delete(k);
    delete mapa[k];
  }
  const movs = mapa[atual] && Array.isArray(mapa[atual].movimentos) ? mapa[atual].movimentos : [];
  while (total > limite && movs.length) {
    total -= bytesDe(movs.pop()) + 1;
  }
  return mapa;
}

/**
 * Guarda a linha do tempo; acima do teto de processos saem primeiro as avulsas e as mais antigas,
 * e acima do teto em bytes vale apararAndamentos.
 */
function guardarAndamento(registro, acompanhados) {
  const teto = armazem.LIMITES.andamentos.processos;
  return armazem.atualizar("andamentos", (mapa0) => {
    const mapa = (mapa0 && typeof mapa0 === "object" && !Array.isArray(mapa0)) ? mapa0 : {};
    mapa[registro.processo] = registro;
    const chaves = Object.keys(mapa).filter((k) => k !== registro.processo);
    chaves.sort((a, b) => {
      const pa = acompanhados.has(a) ? 1 : 0;
      const pb = acompanhados.has(b) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      const ca = String((mapa[a] && mapa[a].consultadoEm) || "");
      const cb = String((mapa[b] && mapa[b].consultadoEm) || "");
      return ca < cb ? -1 : (ca > cb ? 1 : 0);
    });
    let excesso = Object.keys(mapa).length - teto;
    let i = 0;
    for (; i < chaves.length && excesso > 0; i++, excesso--) delete mapa[chaves[i]];
    return apararAndamentos(mapa, chaves.slice(i), registro.processo);
  });
}

/**
 * Guarda a linha do tempo a partir dos registros que a rotina diária do DataJud já trouxe (sem nova
 * consulta). Só para processo acompanhado; registros vazios gravam "não encontrado".
 */
export async function guardarDaRotina(digitos, registros) {
  const d = cnjSoDigitos(digitos);
  if (d.length !== 20) return null;
  const acompanhados = new Set();
  for (const p of (await armazem.ler("processos")) || []) {
    if (p && p.digitos && p.ativo !== false) acompanhados.add(String(p.digitos));
  }
  if (!acompanhados.has(d)) return null;
  const regs = Array.isArray(registros) ? registros : [];
  const indice = datajud.alias(d);
  const res = datajud.resumo(regs);
  const registro = {
    processo: d,
    tribunal: indice ? datajud.tribunalDoAlias(indice) : "",
    classe: res.classe || "",
    orgao: res.orgao || "",
    movimentos: datajud.movimentos(regs).reverse().slice(0, armazem.LIMITES.andamentos.movimentos).map(paraMovimento),
    ultimaCarga: res.ultimaCarga || "",
    consultadoEm: agora().toISOString(),
    encontrado: regs.length > 0
  };
  await guardarAndamento(registro, acompanhados);
  return registro;
}

/** Linha do tempo de um processo pelo DataJud. Formato completo no cabeçalho do módulo. */
export async function linhaDoTempo(digitos, opcoes) {
  const op = opcoes || {};
  const d = cnjSoDigitos(digitos);
  const processos = await armazem.ler("processos");
  const acompanhados = new Set();
  let proc = null;
  for (const p of (Array.isArray(processos) ? processos : [])) {
    if (!p || !p.digitos || p.ativo === false) continue;
    acompanhados.add(String(p.digitos));
    if (String(p.digitos) === d) proc = p;
  }
  const indice = d.length === 20 ? datajud.alias(d) : null;
  const base = {
    ok: true, erro: null, processo: d, processoFormatado: d.length === 20 ? cnjFormatar(d) : "",
    apelido: proc ? String(proc.apelido || "") : "", acompanhado: !!proc,
    tribunal: indice ? datajud.tribunalDoAlias(indice) : "", classe: "", orgao: "",
    movimentos: [], ultimaCarga: "", consultadoEm: "", guardado: false, encontrado: false,
    // Tribunal sem índice público no DataJud (STF, Conselhos): o processo vive só do DJEN.
    semDatajud: d.length === 20 && !indice
  };
  if (d.length !== 20 || (!cnjValido(d) && !proc)) {
    return Object.assign(base, { ok: false, erro: "Número de processo inválido. Confira os 20 dígitos do número CNJ." });
  }

  const mapa = await armazem.ler("andamentos");
  const guardado = mapa && mapa[d];
  if (guardado) {
    Object.assign(base, {
      tribunal: guardado.tribunal || base.tribunal, classe: guardado.classe || "", orgao: guardado.orgao || "",
      movimentos: Array.isArray(guardado.movimentos) ? guardado.movimentos : [],
      ultimaCarga: guardado.ultimaCarga || "", consultadoEm: guardado.consultadoEm || "",
      guardado: true, encontrado: guardado.encontrado !== false
    });
  }
  if (op.atualizar !== true) return base;

  if (!indice) {
    return Object.assign(base, { ok: false, erro: "Este tribunal não tem consulta pública no DataJud." });
  }
  const r = await datajud.consultar(d, { timeoutMs: op.timeoutMs, chave: op.chave, aoAtualizarChave: op.aoAtualizarChave });
  if (!r.ok) return Object.assign(base, { ok: false, erro: r.erro || "O DataJud não respondeu." });

  const movs = datajud.movimentos(r.registros).reverse().slice(0, armazem.LIMITES.andamentos.movimentos).map(paraMovimento);
  const res = datajud.resumo(r.registros);
  const registro = {
    processo: d,
    tribunal: base.tribunal,
    classe: res.classe || "",
    orgao: res.orgao || "",
    movimentos: movs,
    ultimaCarga: res.ultimaCarga || "",
    consultadoEm: agora().toISOString(),
    encontrado: r.registros.length > 0
  };
  await guardarAndamento(registro, acompanhados);
  return Object.assign(base, {
    ok: true, erro: null, classe: registro.classe, orgao: registro.orgao, movimentos: movs,
    ultimaCarga: registro.ultimaCarga, consultadoEm: registro.consultadoEm, guardado: true,
    encontrado: registro.encontrado
  });
}
