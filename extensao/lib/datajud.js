/**
 * datajud.js: andamento de processos pela API pública do DataJud (CNJ).
 *
 * O DataJud traz metadados e movimentos enviados pelos tribunais, com atraso de semanas ou
 * meses, conforme o tribunal. Serve para acompanhar andamento, nunca para intimação nem prazo.
 * A fonte oficial de publicação é o DJEN.
 *
 * A chave pública vigente fica em config.datajudChave (lib/armazem.js, importado de forma
 * estática: import() dinâmico é proibido no service worker). Quem chama pode injetar a chave por opcoes.chave e receber a nova por
 * opcoes.aoAtualizarChave(chave), o que dispensa o armazém (testes e uso isolado).
 */
import { fetchJson, dataDoInstante } from "./util.js";
import * as armazem from "./armazem.js";

export const URL_BASE = "https://api-publica.datajud.cnj.jus.br/";
export const URL_ACESSO = "https://datajud-wiki.cnj.jus.br/api-publica/acesso/";
export const TIMEOUT_CONSULTA_MS = 120000;
/**
 * Dias distintos sem resposta do DataJud sobre o mesmo processo, sem nenhuma resposta no meio, a
 * partir dos quais o resumo diário menciona o processo. Antes disso a falha é tratada como
 * passageira (o DataJud é lento e vive sobrecarregado) e o robô só tenta de novo.
 */
export const DIAS_SEM_RESPOSTA_AVISO = 3;
const TIMEOUT_WIKI_MS = 30000;

// Código do tribunal (dígitos TR do número CNJ) para a sigla da UF. Vale para a Justiça
// Estadual (J=8), a Eleitoral (J=6) e a Militar Estadual (J=9, só alguns estados).
const UF = {
  "01": "ac", "02": "al", "03": "ap", "04": "am", "05": "ba", "06": "ce", "07": "df",
  "08": "es", "09": "go", "10": "ma", "11": "mt", "12": "ms", "13": "mg", "14": "pa",
  "15": "pb", "16": "pr", "17": "pe", "18": "pi", "19": "rj", "20": "rn", "21": "rs",
  "22": "ro", "23": "rr", "24": "sc", "25": "se", "26": "sp", "27": "to"
};

// Campos pedidos ao DataJud (reduz o tamanho da resposta).
const CAMPOS = ["numeroProcesso", "grau", "classe", "orgaoJulgador",
  "dataHoraUltimaAtualizacao", "movimentos", "tribunal", "nivelSigilo"];

/** Sigla do tribunal a partir do alias do índice ("api_publica_tjsp" vira "TJSP"). */
export function tribunalDoAlias(alias) {
  return String(alias || "").replace(/^api_publica_/, "").toUpperCase();
}

/**
 * Deduz o índice (alias) do DataJud a partir do número CNJ, conforme a tabela oficial de
 * endpoints (https://datajud-wiki.cnj.jus.br/api-publica/endpoints, conferida em 16/12/2026).
 * @return {(string|null)} alias, ou null se o número for inválido ou o segmento não tiver índice
 *   (STF e Conselhos não têm índice público).
 */
export function alias(digitos20) {
  const d = String(digitos20 || "").replace(/\D/g, "");
  if (d.length !== 20) return null;
  const j = d.slice(13, 14);
  const tr = d.slice(14, 16);
  const p = "api_publica_";

  if (j === "8") { // Justiça Estadual
    if (tr === "07") return p + "tjdft";
    return UF[tr] ? p + "tj" + UF[tr] : null;
  }
  if (j === "4") { // Justiça Federal: TRF1 a TRF6
    const n = parseInt(tr, 10);
    return (n >= 1 && n <= 6) ? p + "trf" + n : null;
  }
  if (j === "5") { // Justiça do Trabalho: TST (00) e TRT1 a TRT24
    if (tr === "00") return p + "tst";
    const n = parseInt(tr, 10);
    return (n >= 1 && n <= 24) ? p + "trt" + n : null;
  }
  if (j === "6") { // Justiça Eleitoral: TSE (00) e TRE por UF, com hífen (tre-sp, tre-dft)
    if (tr === "00") return p + "tse";
    if (tr === "07") return p + "tre-dft";
    return UF[tr] ? p + "tre-" + UF[tr] : null;
  }
  if (j === "7") return p + "stm"; // Justiça Militar da União
  if (j === "9") { // Justiça Militar Estadual: só MG, RS e SP têm tribunal próprio
    const mapa = { "13": "tjmmg", "21": "tjmrs", "26": "tjmsp" };
    return mapa[tr] ? p + mapa[tr] : null;
  }
  if (j === "3") return p + "stj";
  return null; // STF (J=1) e Conselhos (J=2) não têm índice público
}

/** Chave guardada em config.datajudChave, ou null (inclusive se o armazém não puder ser lido). */
async function chaveGuardada() {
  try {
    const cfg = await armazem.ler("config");
    return (cfg && cfg.datajudChave) ? String(cfg.datajudChave) : null;
  } catch (e) {
    return null;
  }
}

async function guardarChave(chave, op) {
  if (typeof op.aoAtualizarChave === "function") { await op.aoAtualizarChave(chave); return; }
  try {
    await armazem.atualizar("config", (cfg) => Object.assign({}, cfg || {}, { datajudChave: chave }));
  } catch (e) { /* sem armazém, a chave vale só nesta consulta */ }
}

/** Chave pública do DataJud: a guardada; se não houver, a da wiki do CNJ. */
export async function chave(opcoes) {
  const op = opcoes || {};
  if (op.chave) return String(op.chave);
  const guardada = await chaveGuardada();
  return guardada || atualizarChave(op);
}

/**
 * Baixa a página de acesso da wiki do CNJ, extrai a chave pública vigente ("APIKey atual") e a
 * guarda. O CNJ troca a chave sem aviso, por isso a busca é automática.
 * @return {Promise<(string|null)>} a chave, ou null se não foi possível obter
 */
export async function atualizarChave(opcoes) {
  const op = opcoes || {};
  const r = await fetchJson(URL_ACESSO, { metodo: "GET", timeoutMs: op.timeoutWikiMs || TIMEOUT_WIKI_MS });
  if (!r.texto) return null;
  const nova = extrairChave(r.texto);
  if (nova) await guardarChave(nova, op);
  return nova;
}

/**
 * Extrai a chave do HTML da wiki. Tolera tags entre "APIKey atual" e a chave
 * (hoje: "APIKey atual</strong>:<ul><li>Authorization: APIKey <strong>CHAVE</strong>"). Pura.
 */
export function extrairChave(html) {
  const bruto = String(html || "");
  const re = /APIKey\s+atual[\s\S]{0,600}?Authorization:\s*(?:<[^>]*>|&nbsp;|\s)*APIKey(?:<[^>]*>|&nbsp;|\s)+([A-Za-z0-9+\/=_-]{16,})/i;
  const m = bruto.match(re);
  return m ? m[1] : null;
}

/**
 * Consulta um processo no índice do tribunal do número. Nunca lança. Cada chamada tem
 * AbortController de 120 s. Em 401/403 (chave trocada) atualiza a chave pela wiki uma vez e
 * repete. Em 429, 5xx, erro de rede e tempo esgotado devolve ok:false sem repetir: a rotina tenta
 * de novo depois (o DataJud é lento e costuma estar sobrecarregado; insistir só piora).
 *
 * Classes de resultado:
 *  - ok:true com registros: o processo existe no DataJud;
 *  - ok:true sem registros: o DataJud respondeu e não tem o processo (número errado, segredo de
 *    justiça, tribunal que ainda não enviou). Não é falha do serviço;
 *  - ok:false com transitorio:true: tempo esgotado, 429, 5xx, rede ou wiki fora do ar (chave);
 *  - ok:false com transitorio:false: chave recusada mesmo depois de atualizada, resposta 4xx
 *    inesperada, número sem índice público.
 * @param {string} digitos20
 * @param {{chave?: string, aoAtualizarChave?: Function, timeoutMs?: number}=} opcoes
 * @return {Promise<{ok: boolean, registros: Object[], erro: (string|null), status: number, timeout: boolean, transitorio: boolean}>}
 */
export async function consultar(digitos20, opcoes) {
  const op = opcoes || {};
  const d = String(digitos20 || "").replace(/\D/g, "");
  const indice = alias(d);
  if (!indice) {
    return { ok: false, registros: [], erro: "Número de processo inválido ou de tribunal sem consulta pública no DataJud.", status: 0, timeout: false, transitorio: false };
  }

  let k = await chave(op);
  if (!k) {
    return { ok: false, registros: [], erro: "Não foi possível obter a chave de acesso do DataJud. Tente novamente mais tarde.", status: 0, timeout: false, transitorio: true };
  }

  const corpo = JSON.stringify({ query: { match: { numeroProcesso: d } }, _source: CAMPOS, size: 10 });
  const url = URL_BASE + indice + "/_search";
  const chamar = (chaveAtual) => fetchJson(url, {
    metodo: "POST",
    cabecalhos: { "Content-Type": "application/json", Authorization: "APIKey " + chaveAtual },
    corpo,
    timeoutMs: op.timeoutMs > 0 ? op.timeoutMs : TIMEOUT_CONSULTA_MS
  });

  let r = await chamar(k);
  if (r.status === 401 || r.status === 403) {
    const nova = await atualizarChave(op);
    if (nova && nova !== k) {
      k = nova;
      r = await chamar(k);
    }
  }

  const status = r.status || 0;
  if (r.ok && r.json && r.json.hits && Array.isArray(r.json.hits.hits)) {
    const registros = [];
    for (const h of r.json.hits.hits) {
      if (h && h._source) registros.push(h._source);
    }
    return { ok: true, registros, erro: null, status, timeout: false, transitorio: false };
  }

  let erro;
  let transitorio = false;
  if (r.timeout) {
    erro = "O DataJud não respondeu a tempo. Nova tentativa depois.";
    transitorio = true;
  } else if (status === 429) {
    erro = "O DataJud está sobrecarregado agora (muitas consultas). Nova tentativa depois.";
    transitorio = true;
  } else if (status === 401 || status === 403) {
    erro = "O DataJud recusou a chave de acesso.";
  } else if (status >= 500 || status === 0) {
    erro = "O DataJud não respondeu" + (status ? " (resposta " + status + ")" : " a tempo") + ". Nova tentativa depois.";
    transitorio = true;
  } else if (r.ok) {
    // 200 sem hits.hits: corpo cortado ou fora do formato, típico de proxy sobrecarregado.
    erro = "O DataJud devolveu resposta incompleta. Nova tentativa depois.";
    transitorio = true;
  } else {
    erro = "O DataJud devolveu resposta inesperada (" + status + ").";
  }
  return { ok: false, registros: [], erro, status, timeout: !!r.timeout, transitorio };
}

/**
 * Campos do processo depois de uma tentativa sem resposta do DataJud (qualquer ok:false). Conta
 * os dias distintos da sequência sem resposta; semRespostaDesde guarda o instante da primeira
 * falha da sequência. Pura.
 * @param {Object} p processo como está gravado
 * @param {string} quandoIso instante da tentativa
 */
export function camposSemResposta(p, quandoIso) {
  const x = p || {};
  const dia = dataDoInstante(quandoIso);
  const continua = !!x.semRespostaDesde;
  const dias = !continua ? 1 : (x.ultimoDiaSemResposta === dia ? Math.max(1, Number(x.diasSemResposta) || 1) : (Number(x.diasSemResposta) || 0) + 1);
  return {
    semRespostaDesde: continua ? x.semRespostaDesde : quandoIso,
    diasSemResposta: dias,
    ultimoDiaSemResposta: dia,
    ultimaTentativa: quandoIso,
    tentativasDia: dia,
    tentativasHoje: x.tentativasDia === dia ? (Number(x.tentativasHoje) || 0) + 1 : 1
  };
}

/**
 * Campos do processo depois de uma resposta válida do DataJud (com ou sem o processo): zera a
 * sequência sem resposta. Pura.
 */
export function camposComResposta(p, quandoIso) {
  const x = p || {};
  const dia = dataDoInstante(quandoIso);
  return {
    semRespostaDesde: "",
    diasSemResposta: 0,
    ultimoDiaSemResposta: "",
    ultimaTentativa: quandoIso,
    tentativasDia: dia,
    tentativasHoje: x.tentativasDia === dia ? (Number(x.tentativasHoje) || 0) + 1 : 1
  };
}

/**
 * Processos ativos sem resposta do DataJud em DIAS_SEM_RESPOSTA_AVISO dias distintos seguidos, os
 * únicos que o resumo diário menciona. Pura.
 * @return {{digitos: string, apelido: string, desde: string}[]} desde: "AAAA-MM-DD"
 */
export function semRespostaProlongada(processos) {
  return (Array.isArray(processos) ? processos : [])
    .filter((p) => p && p.ativo !== false && p.semRespostaDesde && (Number(p.diasSemResposta) || 0) >= DIAS_SEM_RESPOSTA_AVISO)
    .map((p) => ({ digitos: String(p.digitos || ""), apelido: String(p.apelido || ""), desde: dataDoInstante(p.semRespostaDesde) }))
    .sort((a, b) => (a.desde < b.desde ? -1 : (a.desde > b.desde ? 1 : 0)));
}

/**
 * Normaliza data/hora do DataJud para ISO UTC ("AAAA-MM-DDTHH:MM:SS.sssZ"). Aceita ISO (com ou
 * sem Z) e o formato compacto "AAAAMMDDHHMMSS". Devolve "" se não entender.
 */
export function dataHora(valor) {
  const s = String(valor === undefined || valor === null ? "" : valor).trim();
  if (!s) return "";
  const compacto = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?$/);
  if (compacto) {
    return compacto[1] + "-" + compacto[2] + "-" + compacto[3] + "T" +
      (compacto[4] || "00") + ":" + (compacto[5] || "00") + ":" + (compacto[6] || "00") + ".000Z";
  }
  const t = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? s : s + "Z");
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}

/**
 * Lista única de movimentos de todos os registros (graus e duplicatas), ordenada por data.
 *
 * Duplicata: mesma chave dataHora|codigo|complementos. Heurística adicional (medida em
 * 16/12/2026): o mesmo movimento aparece em registros diferentes com horas deslocadas em
 * exatamente 3 h (horário de Brasília gravado como se fosse UTC num registro e convertido
 * noutro). Quando código e complementos são iguais e a diferença é exatamente 3 h, vale como o
 * mesmo movimento e fica o de hora mais cedo. Dois atos genuínos idênticos separados por
 * exatamente 3 h seriam fundidos, o que é raro e aceitável num aviso de andamento.
 *
 * @param {Object[]} registros _source dos hits do DataJud
 * @return {{dataHora: string, codigo: number, nome: string, complementos: string[], grau: string, orgao: string}[]}
 */
export function movimentos(registros) {
  const lista = [];
  for (const reg0 of (Array.isArray(registros) ? registros : [])) {
    const reg = reg0 || {};
    for (const m0 of (Array.isArray(reg.movimentos) ? reg.movimentos : [])) {
      const m = m0 || {};
      const dh = dataHora(m.dataHora);
      if (!dh) continue;
      const complementos = [];
      for (const c0 of (Array.isArray(m.complementosTabelados) ? m.complementosTabelados : [])) {
        const c = c0 || {};
        const texto = c.nome || c.descricao || (c.valor !== undefined ? String(c.valor) : "");
        if (texto) complementos.push(String(texto));
      }
      lista.push({
        dataHora: dh,
        codigo: m.codigo,
        nome: m.nome || "",
        complementos,
        grau: reg.grau || "",
        orgao: (m.orgaoJulgador && m.orgaoJulgador.nome) || (reg.orgaoJulgador && reg.orgaoJulgador.nome) || ""
      });
    }
  }

  // ISO UTC com mesmo formato ordena como texto.
  lista.sort((a, b) => (a.dataHora < b.dataHora ? -1 : (a.dataHora > b.dataHora ? 1 : 0)));

  const TRES_HORAS_MS = 3 * 60 * 60 * 1000;
  const unicos = [];
  const chaves = new Set();
  const porCodComp = new Map(); // codigo|complementos -> instantes (ms) já aceitos
  for (const m of lista) {
    const k = m.dataHora + "|" + m.codigo + "|" + m.complementos.join(";");
    if (chaves.has(k)) continue;
    const cc = m.codigo + "|" + m.complementos.join(";");
    const t = Date.parse(m.dataHora);
    const vistos = porCodComp.get(cc) || [];
    if (vistos.some((v) => Math.abs(t - v) === TRES_HORAS_MS)) continue;
    chaves.add(k);
    vistos.push(t);
    porCodComp.set(cc, vistos);
    unicos.push(m);
  }
  return unicos;
}

/**
 * Resumo do processo a partir dos registros do DataJud.
 * @return {{classe: string, orgao: string, graus: string[], ultimaCarga: string, ultimoMovimento: (Object|null)}}
 */
export function resumo(registros) {
  const regs = Array.isArray(registros) ? registros : [];
  const graus = [];
  let ultimaCarga = "";
  let base = null; // registro com a carga mais recente: classe e órgão atuais
  let baseCarga = "";
  for (const r0 of regs) {
    const r = r0 || {};
    if (r.grau && !graus.includes(r.grau)) graus.push(r.grau);
    const carga = dataHora(r.dataHoraUltimaAtualizacao);
    if (carga && carga > ultimaCarga) ultimaCarga = carga;
    if (!base || (carga && carga > baseCarga)) { base = r; baseCarga = carga; }
  }
  graus.sort();
  const movs = movimentos(regs);
  return {
    classe: (base && base.classe && base.classe.nome) || "",
    orgao: (base && base.orgaoJulgador && base.orgaoJulgador.nome) || "",
    graus,
    ultimaCarga,
    ultimoMovimento: movs.length ? movs[movs.length - 1] : null
  };
}

/**
 * Movimentos posteriores à última data já vista. Sem data de referência devolve lista vazia: o
 * /add grava a referência na adição do processo, para nunca despejar o histórico inteiro como
 * se fosse novidade.
 * @param {Object[]} movs saída de movimentos()
 * @param {string} ultimaDataVista ISO
 */
export function novosMovimentos(movs, ultimaDataVista) {
  const ref = dataHora(ultimaDataVista);
  if (!ref) return [];
  return (Array.isArray(movs) ? movs : []).filter((m) => dataHora(m.dataHora) > ref);
}
