/**
 * processoDjen.js: publicações do DJEN de cada processo acompanhado, pelo número do processo.
 * Contrato: desenho/contrato-processo-djen.md (versão 1.1.0).
 *
 * O DJEN pelo número é a fonte principal do processo acompanhado: toda publicação nova nele é
 * avisada, com ou sem a OAB do advogado entre as destinatárias. Este módulo cuida de duas coisas:
 *
 * 1. Semeadura (semear): ao cadastrar um processo, e na primeira rodada da 1.1.0 para os que já
 *    eram acompanhados, as publicações que já existem no DJEN ficam marcadas como vistas
 *    (idsAvisados), sem aviso. Só entram as recentes (até DIAS_VISTOS dias), porque a consulta de
 *    rotina nunca olha mais para trás do que isso; as antigas não voltariam e só ocupariam o teto
 *    de idsAvisados.
 * 2. Cache (chave processosDjen): as publicações mais recentes de cada processo (teto
 *    LIMITES.processosDjen.itens), para a aba Processos do histórico, o botão Publicações do
 *    Telegram e o filtro de origem da aba Publicações. É gravado só por este módulo.
 *
 * Formato da chave processosDjen: { <20 dígitos>: { itens: ItemProcesso[], total, consultadoEm } }
 *   ItemProcesso: { id, hash, data ("AAAA-MM-DD"), tribunal, tipo, orgao, classe, processo (20
 *   dígitos), trecho (até 300 caracteres), texto (até LIMITES.processosDjen.texto), textoCortado,
 *   linkCertidao, oabs (rótulos "123456/SP" das OABs destinatárias) }
 *   total: count do DJEN na última consulta sem datas (null quando não veio).
 *
 * Campos que a semeadura grava no processo (chave processos):
 *   djenSemeadoEm (ISO; vazio ou ausente: falta semear), djenTotal (publicações no DJEN na
 *   semeadura), djenUltima ({ data, tipo, orgao, tribunal } da mais recente, ou null).
 *
 * Nada aqui avisa: aviso é com rotinas.js. Nada aqui toca em chrome.* fora do armazém.
 */
import * as armazem from "./armazem.js";
import * as djen from "./djen.js";
import { agora, hoje, somarDias, resumirTexto, textoPlano, cnjSoDigitos, cnjFormatar } from "./util.js";

/**
 * Janela, em dias, das publicações marcadas como vistas na semeadura: a janela máxima da rotina do
 * DJEN (30 dias, rotinas.DIAS_JANELA_MAX) mais um dia de folga.
 */
export const DIAS_VISTOS = 31;
const CHAVE = "processosDjen";
const ITENS_POR_PAGINA = 100;
const TRECHO = 300;

/** Ajustes trocáveis nos testes: dormir (espera entre tentativas do DJEN) e tempo limite. */
export const ajustes = { dormir: undefined, timeoutMs: 20000 };

const codificador = new TextEncoder();
function bytesDe(v) { return codificador.encode(JSON.stringify(v)).length; }

function compararId(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (x.length !== y.length) return x.length - y.length;
  return x < y ? -1 : (x > y ? 1 : 0);
}

/** Mais recente primeiro; no mesmo dia, id maior primeiro. */
function ordenar(itens) {
  return itens.sort((a, b) => {
    if ((a.data || "") !== (b.data || "")) return (a.data || "") < (b.data || "") ? 1 : -1;
    return compararId(b.id, a.id);
  });
}

/** "123.456/sp" ou "123456 SP" viram "123456/SP"; sem UF, "". Pura. */
export function chaveOab(rotulo) {
  const m = String(rotulo || "").trim().match(/^([\d.\s]+)\s*[/\s-]\s*([A-Za-z]{2})$/);
  if (!m) return "";
  const n = m[1].replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return n ? n + "/" + m[2].toUpperCase() : "";
}

/**
 * A publicação tem alguma das OABs ativas do advogado entre as destinatárias? Pura.
 * @param {{oabs?: string[]}} pub publicação normalizada (oabs em "123456/SP")
 * @param {Array<{oab, uf, ativa}>} oabs lista de OABs do armazém
 */
export function daMinhaOab(pub, oabs) {
  const minhas = new Set();
  for (const o of (Array.isArray(oabs) ? oabs : [])) {
    if (!o || o.ativa === false) continue;
    const k = chaveOab(String(o.oab) + "/" + String(o.uf));
    if (k) minhas.add(k);
  }
  return (Array.isArray(pub && pub.oabs) ? pub.oabs : []).some((r) => minhas.has(chaveOab(r)));
}

/** Item do cache a partir da publicação normalizada (djen.normalizar). Pura. */
export function paraItem(pub) {
  const p = pub || {};
  const lim = armazem.LIMITES.processosDjen;
  const texto = textoPlano(p.texto || "");
  const digitos = cnjSoDigitos(p.processoDigitos || p.processo);
  return {
    id: String(p.id === undefined || p.id === null ? "" : p.id),
    hash: String(p.hash || ""),
    data: p.dataDisponibilizacao || "",
    tribunal: p.tribunal || "",
    tipo: p.tipo || "",
    orgao: p.orgao || "",
    classe: p.classe || "",
    processo: digitos.length === 20 ? digitos : "",
    trecho: resumirTexto(texto, TRECHO),
    texto: texto.length > lim.texto ? texto.slice(0, lim.texto) : texto,
    textoCortado: texto.length > lim.texto,
    linkCertidao: p.linkCertidao || "",
    oabs: Array.isArray(p.oabs) ? p.oabs.map(String) : []
  };
}

/** Item do cache no formato de publicação de djen.normalizar (para mensagens.msgPublicacao). Pura. */
export function paraPublicacao(item) {
  const it = item || {};
  const d = cnjSoDigitos(it.processo);
  return {
    id: String(it.id || ""), hash: String(it.hash || ""), dataDisponibilizacao: it.data || "",
    tribunal: it.tribunal || "", processo: d.length === 20 ? cnjFormatar(d) : "",
    processoDigitos: d.length === 20 ? d : "", tipo: it.tipo || "", orgao: it.orgao || "",
    classe: it.classe || "", texto: textoPlano(it.texto || it.trecho || ""),
    linkCertidao: it.linkCertidao || "", linkTribunal: "", oabs: Array.isArray(it.oabs) ? it.oabs.slice() : []
  };
}

/**
 * Teto em bytes da chave inteira: primeiro some o texto das publicações mais antigas (de todos os
 * processos), depois as próprias publicações mais antigas. O processo atual perde por último.
 * Altera mapa. Pura (sem armazém).
 */
export function aparar(mapa, atual) {
  const limite = armazem.LIMITES.processosDjen.bytes;
  let total = bytesDe(mapa);
  if (total <= limite) return mapa;
  const todos = [];
  for (const d of Object.keys(mapa)) {
    for (const it of (mapa[d].itens || [])) todos.push({ d, it });
  }
  // Mais antigas primeiro; o processo atual vai para o fim da fila.
  todos.sort((a, b) => {
    const pa = a.d === atual ? 1 : 0;
    const pb = b.d === atual ? 1 : 0;
    if (pa !== pb) return pa - pb;
    if ((a.it.data || "") !== (b.it.data || "")) return (a.it.data || "") < (b.it.data || "") ? -1 : 1;
    return compararId(a.it.id, b.it.id);
  });
  for (const x of todos) {
    if (total <= limite) return mapa;
    if (!x.it.texto) continue;
    const antes = bytesDe(x.it);
    x.it.texto = "";
    x.it.textoCortado = true;
    total -= antes - bytesDe(x.it);
  }
  for (const x of todos) {
    if (total <= limite) return mapa;
    const lista = mapa[x.d] && mapa[x.d].itens;
    const i = lista ? lista.indexOf(x.it) : -1;
    if (i < 0) continue;
    total -= bytesDe(x.it) + 1;
    lista.splice(i, 1);
  }
  return mapa;
}

async function digitosAcompanhados() {
  const set = new Set();
  for (const p of (await armazem.ler("processos")) || []) {
    if (p && p.digitos && p.ativo !== false) set.add(String(p.digitos));
  }
  return set;
}

/**
 * Funde publicações no cache do processo (mais recentes primeiro, teto por processo, teto em bytes)
 * e tira do cache os processos que deixaram de ser acompanhados.
 * @param {string} digitos
 * @param {Object[]} pubs publicações normalizadas (djen.normalizar)
 * @param {{total?: (number|null)}=} extra total: count do DJEN numa consulta sem datas
 */
export async function guardar(digitos, pubs, extra) {
  const d = cnjSoDigitos(digitos);
  if (d.length !== 20) return null;
  const acompanhados = await digitosAcompanhados();
  const teto = armazem.LIMITES.processosDjen.itens;
  const novos = (Array.isArray(pubs) ? pubs : []).map(paraItem).filter((it) => it.id);
  return armazem.atualizar(CHAVE, (m0) => {
    const mapa = (m0 && typeof m0 === "object" && !Array.isArray(m0)) ? m0 : {};
    for (const k of Object.keys(mapa)) if (k !== d && !acompanhados.has(k)) delete mapa[k];
    const e = mapa[d] && typeof mapa[d] === "object" ? mapa[d] : { itens: [], total: null, consultadoEm: "" };
    const porId = new Map((e.itens || []).map((it) => [String(it.id), it]));
    for (const n of novos) {
      const v = porId.get(n.id);
      // Fica o texto mais longo (o cache pode ter perdido o texto pelo teto em bytes).
      if (v && String(v.texto || "").length > String(n.texto || "").length) { n.texto = v.texto; n.textoCortado = v.textoCortado; }
      porId.set(n.id, n);
    }
    e.itens = ordenar([...porId.values()]).slice(0, teto);
    e.consultadoEm = agora().toISOString();
    if (extra && extra.total !== undefined && extra.total !== null && Number.isFinite(Number(extra.total))) e.total = Number(extra.total);
    mapa[d] = e;
    return aparar(mapa, d);
  });
}

function resumoUltima(pub) {
  if (!pub) return null;
  return { data: pub.dataDisponibilizacao || "", tipo: pub.tipo || "", orgao: pub.orgao || "", tribunal: pub.tribunal || "" };
}

function maisRecentePrimeiro(pubs) {
  return pubs.slice().sort((a, b) => {
    if ((a.dataDisponibilizacao || "") !== (b.dataDisponibilizacao || "")) return (a.dataDisponibilizacao || "") < (b.dataDisponibilizacao || "") ? 1 : -1;
    return compararId(b.id, a.id);
  });
}

/**
 * Semeia o processo: consulta o DJEN pelo número (sem datas, uma página de 100, da mais recente
 * para a mais antiga), marca como vistas as publicações dos últimos DIAS_VISTOS dias, sem avisar
 * nenhuma, guarda as mais recentes no cache e grava no processo djenSemeadoEm, djenTotal e
 * djenUltima. Processo com mais de 100 publicações no período recente ganha uma segunda consulta,
 * com datas, para nenhuma recente ficar sem marca.
 * @param {string} digitos
 * Publicação com uma OAB ativa do advogado entre as destinatárias nunca é marcada: ela é avisada (ou
 * já foi) pela rotina da OAB.
 * @param {{excluir?: Set<string>, avisarDesde?: string, prazoMs?: number, dormir?: Function, timeoutMs?: number}=} opcoes
 *   excluir: ids que a rodada em curso achou pela OAB e ainda vai avisar (não viram "vistos")
 *   avisarDesde: "AAAA-MM-DD"; as publicações desta data em diante não viram vistas e voltam em
 *   aAvisar, para a rotina avisar (semeadura atrasada de processo cujo cadastro não semeou)
 * @return {Promise<{ok: boolean, total: number, ultima: (Object|null), vistos: number, erro: (string|null),
 *   limitado: boolean, timeout: boolean, restante: (number|null), chamadas: number, itens: Object[],
 *   aAvisar: Object[]}>}
 */
export async function semear(digitos, opcoes) {
  const op = opcoes || {};
  const d = cnjSoDigitos(digitos);
  const base = { ok: false, total: 0, ultima: null, vistos: 0, erro: null, limitado: false, timeout: false, restante: null, chamadas: 0, itens: [] };
  if (d.length !== 20) return Object.assign(base, { erro: "Número de processo inválido." });
  const opDjen = {
    maxPaginas: 1, prazoMs: op.prazoMs, dormir: op.dormir || ajustes.dormir,
    timeoutMs: op.timeoutMs > 0 ? op.timeoutMs : ajustes.timeoutMs
  };
  let r;
  try {
    r = await djen.buscarPorProcesso(d, "", "", opDjen);
  } catch (e) {
    r = { ok: false, itens: [], erro: String((e && e.message) || e) };
  }
  base.chamadas = 1;
  base.restante = r.restante === undefined ? null : r.restante;
  if (!r.ok && !r.teto) {
    return Object.assign(base, { erro: r.erro || "O DJEN não respondeu.", limitado: !!r.limitado, timeout: !!r.timeout });
  }
  const itens = maisRecentePrimeiro(r.itens || []);
  const corte = somarDias(hoje(), -DIAS_VISTOS);
  let recentes = itens.filter((p) => (p.dataDisponibilizacao || "") >= corte);
  if (itens.length >= ITENS_POR_PAGINA && (itens[itens.length - 1].dataDisponibilizacao || "") >= corte) {
    // Mais de 100 publicações no período recente: busca o período inteiro, com paginação.
    let r2;
    try {
      r2 = await djen.buscarPorProcesso(d, corte, hoje(), Object.assign({}, opDjen, { maxPaginas: 10 }));
    } catch (e) {
      r2 = { ok: false, itens: [], erro: String((e && e.message) || e) };
    }
    base.chamadas++;
    if (r2.restante !== undefined && r2.restante !== null) base.restante = r2.restante;
    if (!r2.ok && !r2.teto) {
      return Object.assign(base, { erro: r2.erro || "O DJEN não respondeu.", limitado: !!r2.limitado, timeout: !!r2.timeout });
    }
    recentes = r2.itens || [];
  }
  const excluir = op.excluir instanceof Set ? op.excluir : new Set();
  // A publicação com a OAB do advogado é da rotina pela OAB: se ainda não foi avisada (rodada que
  // não passou, robô pausado, DJEN fora), marcá-la como vista aqui a engoliria sem aviso. Quem já
  // foi avisada já está em idsAvisados.
  const oabs = await armazem.ler("oabs");
  // avisarDesde ("AAAA-MM-DD"): semeadura atrasada pela rotina de um processo cujo cadastro não
  // conseguiu semear; o que saiu desde o dia do cadastro não vira visto e é avisado pela rotina.
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(op.avisarDesde || "")) ? String(op.avisarDesde) : "";
  const aAvisar = desde ? recentes.filter((p) => (p.dataDisponibilizacao || "") >= desde) : [];
  const fora = new Set(aAvisar.map((p) => String(p.id)));
  const ids = recentes
    .filter((p) => !daMinhaOab(p, oabs))
    .map((p) => String(p.id)).filter((id) => id && !excluir.has(id) && !fora.has(id));
  await armazem.marcarVistos(ids);
  const total = r.total !== null && r.total !== undefined && Number.isFinite(Number(r.total)) ? Number(r.total) : itens.length;
  await guardar(d, itens.slice(0, armazem.LIMITES.processosDjen.itens), { total });
  const ultima = itens.length ? itens[0] : null;
  const quando = agora().toISOString();
  await armazem.atualizar("processos", (lista) => {
    const p = lista.find((x) => x.digitos === d);
    if (p) {
      Object.assign(p, { djenSemeadoEm: quando, djenTotal: total, djenUltima: resumoUltima(ultima) });
      // Tribunal sem índice no DataJud: a sigla vem da própria publicação.
      if (!p.tribunal && ultima && ultima.tribunal) p.tribunal = ultima.tribunal;
    }
    return lista;
  });
  return Object.assign(base, { ok: true, total, ultima, vistos: ids.length, itens, aAvisar });
}

/** O processo já foi semeado (as publicações que existiam no cadastro estão marcadas como vistas)? */
export function semeado(p) {
  return !!(p && p.djenSemeadoEm);
}

/**
 * Depois de uma consulta de rotina pelo número: guarda as publicações no cache e, se veio alguma
 * mais recente que a última conhecida, atualiza djenUltima no processo.
 */
export async function registrarConsulta(digitos, pubs) {
  const d = cnjSoDigitos(digitos);
  const lista = Array.isArray(pubs) ? pubs : [];
  await guardar(d, lista);
  if (!lista.length) return;
  const nova = maisRecentePrimeiro(lista)[0];
  await armazem.atualizar("processos", (procs) => {
    const p = procs.find((x) => x.digitos === d);
    if (!p) return procs;
    const atual = p.djenUltima && p.djenUltima.data ? p.djenUltima.data : "";
    if ((nova.dataDisponibilizacao || "") >= atual) p.djenUltima = resumoUltima(nova);
    return procs;
  });
}

/**
 * Busca de novo no DJEN as publicações mais recentes do processo (uma página de 100, sem datas) e
 * guarda no cache, sem marcar nada como visto e sem avisar: a página Histórico e o botão
 * Publicações do Telegram. A publicação nova que aparecer aqui continua sendo avisada pela rotina.
 * → { ok, erro }
 */
export async function atualizarCache(digitos, opcoes) {
  const op = opcoes || {};
  const d = cnjSoDigitos(digitos);
  if (d.length !== 20) return { ok: false, erro: "Número de processo inválido." };
  let r;
  try {
    r = await djen.buscarPorProcesso(d, "", "", {
      maxPaginas: 1, prazoMs: op.prazoMs, dormir: op.dormir || ajustes.dormir,
      timeoutMs: op.timeoutMs > 0 ? op.timeoutMs : ajustes.timeoutMs
    });
  } catch (e) {
    r = { ok: false, itens: [], erro: String((e && e.message) || e) };
  }
  if (!r.ok && !r.teto) return { ok: false, erro: r.erro || "O DJEN não respondeu." };
  const itens = maisRecentePrimeiro(r.itens || []).slice(0, armazem.LIMITES.processosDjen.itens);
  await guardar(d, itens, { total: r.total });
  return { ok: true, erro: null };
}

async function avisadasPorId() {
  const mapa = new Map();
  for (const p of (await armazem.ler("publicacoes")) || []) {
    if (p && p.id !== undefined && p.id !== null && p.avisadoEm) mapa.set(String(p.id), p.avisadoEm);
  }
  return mapa;
}

function enfeitar(it, avisadas, oabs, apelido) {
  const r = Object.assign({}, it);
  r.texto = textoPlano(r.texto || "");
  r.trecho = resumirTexto(textoPlano(r.trecho || ""), TRECHO);
  r.processoFormatado = r.processo ? cnjFormatar(r.processo) : "";
  r.apelido = apelido || "";
  r.acompanhado = true;
  r.daMinhaOab = daMinhaOab(it, oabs);
  const av = avisadas.get(String(it.id));
  if (av) r.avisadoEm = av;
  return r;
}

/**
 * Publicações guardadas de um processo, da mais recente para a mais antiga, com apelido,
 * processoFormatado, avisadoEm (quando o robô avisou), daMinhaOab e acompanhado.
 * → { itens, total, consultadoEm, guardado }
 */
export async function doProcesso(digitos) {
  const d = cnjSoDigitos(digitos);
  const [mapa, avisadas, oabs, processos] = await Promise.all([
    armazem.ler(CHAVE), avisadasPorId(), armazem.ler("oabs"), armazem.ler("processos")
  ]);
  const p = (processos || []).find((x) => x && x.digitos === d);
  const e = mapa && mapa[d];
  if (!e) return { itens: [], total: p && Number.isFinite(Number(p.djenTotal)) ? Number(p.djenTotal) : null, consultadoEm: "", guardado: false };
  return {
    itens: ordenar((e.itens || []).slice()).map((it) => enfeitar(it, avisadas, oabs, p ? p.apelido : "")),
    total: Number.isFinite(Number(e.total)) && e.total !== null ? Number(e.total) : null,
    consultadoEm: e.consultadoEm || "",
    guardado: true
  };
}

/**
 * Publicações guardadas de todos os processos acompanhados (ativos), juntas, da mais recente para a
 * mais antiga, sem repetição. Para o filtro de origem da aba Publicações.
 */
export async function deTodos() {
  const [mapa, avisadas, oabs, processos] = await Promise.all([
    armazem.ler(CHAVE), avisadasPorId(), armazem.ler("oabs"), armazem.ler("processos")
  ]);
  const apelidos = new Map();
  for (const p of (processos || [])) if (p && p.digitos && p.ativo !== false) apelidos.set(String(p.digitos), String(p.apelido || ""));
  const vistos = new Set();
  const itens = [];
  for (const d of Object.keys(mapa || {})) {
    if (!apelidos.has(d)) continue;
    for (const it of (mapa[d].itens || [])) {
      const k = String(it.id);
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      itens.push(enfeitar(it, avisadas, oabs, apelidos.get(d)));
    }
  }
  return ordenar(itens);
}

/** Publicação guardada pelo id do DJEN (ou pelo hash), em qualquer processo; null se não houver. */
export async function itemPorId(id) {
  const alvo = String(id === null || id === undefined ? "" : id).trim();
  if (!alvo) return null;
  const todos = await deTodos();
  return todos.find((x) => String(x.id) === alvo) || todos.find((x) => x.hash && String(x.hash) === alvo) || null;
}
