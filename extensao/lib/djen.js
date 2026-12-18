/**
 * djen.js: consulta e normalização das publicações do DJEN (Diário de Justiça Eletrônico
 * Nacional) pela OAB do advogado.
 *
 * API pública do CNJ, sem autenticação: https://comunicaapi.pje.jus.br/api/v1/comunicacao
 * Limite medido: 20 requisições por janela (cabeçalho X-RateLimit-Limit). A API só responde a
 * origem brasileira; por isso a consulta sai do navegador do próprio advogado.
 */
import { fetchJson, dormir, textoPlano } from "./util.js";

export const URL_BASE = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
const ITENS_POR_PAGINA = 100;
const MAX_PAGINAS = 30;          // trava de segurança (3.000 publicações)
const MAX_TENTATIVAS = 3;        // por página, em 429 e 5xx
const ESPERA_PADRAO_MS = 5000;
const ESPERA_MAXIMA_MS = 20000;
const TIMEOUT_CHAMADA_MS = 30000;
const TIMEOUT_LENTO_MS = 20000;  // falha de rede que levou isso ou mais conta como tempo esgotado
const ERRO_PRAZO = "A consulta ao DJEN foi interrompida para não passar do tempo máximo da rotina. Nova tentativa na próxima rodada.";

/**
 * Busca as publicações do DJEN em que a OAB informada é destinatária.
 * @param {string} oab número da OAB (a pontuação é removida)
 * @param {string} uf sigla da seccional (ex. "SP")
 * @param {string} dataIni "AAAA-MM-DD" (disponibilização inicial)
 * @param {string} dataFim "AAAA-MM-DD" (disponibilização final)
 * @param {{prazoMs?: number, timeoutMs?: number, dormir?: Function, maxPaginas?: number}=} opcoes
 *   prazoMs é o instante (Date.now()) a partir do qual nenhuma chamada nova começa; a busca para
 *   antes e devolve ok:false com timeout:true. timeoutMs é o limite de cada chamada (30 s). dormir
 *   substitui a espera entre tentativas (testes). maxPaginas (1 a 30, padrão 30) limita as páginas
 *   de 100 desta busca: o histórico usa poucas e, no teto, quebra o período em partes menores.
 * @return {Promise<{ok: boolean, itens: Object[], erro: (string|null), parcial: boolean, timeout: boolean, teto: boolean}>}
 *   timeout é true quando o DJEN não respondeu a tempo: a rotina não insiste nas demais OABs
 *   nesta rodada. teto é true quando a busca parou no limite de páginas (há mais publicações no
 *   período do que as devolvidas). total é o count do DJEN na primeira página (publicações no
 *   período), ou null quando não veio. Com maxPaginas e count acima do que elas comportam, a busca
 *   para na primeira página, com teto: o período não cabe e não adianta paginar.
 */
export async function buscarPorOab(oab, uf, dataIni, dataFim, opcoes) {
  const op = opcoes || {};
  const numero = String(oab || "").replace(/\D/g, "");
  const sigla = String(uf || "").trim().toUpperCase();
  if (!numero || !/^[A-Z]{2}$/.test(sigla)) {
    return { ok: false, itens: [], erro: "OAB ou UF inválida. Informe o número da OAB e a sigla do estado (por exemplo, SP).", parcial: false, timeout: false, teto: false };
  }

  const limitado = op.maxPaginas > 0;
  const maxPaginas = limitado ? Math.min(Math.floor(op.maxPaginas), MAX_PAGINAS) : MAX_PAGINAS;
  const itens = [];
  let total = null;
  for (let pagina = 1; pagina <= maxPaginas; pagina++) {
    const url = URL_BASE +
      "?numeroOab=" + encodeURIComponent(numero) +
      "&ufOab=" + encodeURIComponent(sigla) +
      "&dataDisponibilizacaoInicio=" + encodeURIComponent(dataIni) +
      "&dataDisponibilizacaoFim=" + encodeURIComponent(dataFim) +
      "&pagina=" + pagina +
      "&itensPorPagina=" + ITENS_POR_PAGINA;

    const r = await buscarPagina(url, op);
    if (!r.ok) {
      return { ok: false, itens, erro: r.erro, parcial: itens.length > 0, timeout: !!r.timeout, teto: false, total };
    }
    const lote = (r.json && Array.isArray(r.json.items)) ? r.json.items : [];
    for (const it of lote) itens.push(normalizar(it));
    if (pagina === 1 && r.json && r.json.count !== undefined && r.json.count !== null && Number.isFinite(Number(r.json.count))) {
      total = Number(r.json.count);
    }
    if (lote.length < ITENS_POR_PAGINA) {
      return { ok: true, itens, erro: null, parcial: false, timeout: false, teto: false, total };
    }
    if (limitado && total !== null && total > maxPaginas * ITENS_POR_PAGINA) break;
  }
  // Chegou ao teto de páginas: devolve o que tem e avisa que ficou incompleto.
  return {
    ok: false,
    itens,
    erro: "Muitas publicações no período; a consulta foi interrompida no limite de segurança. Reduza o período e tente de novo.",
    parcial: true,
    timeout: false,
    teto: true,
    total
  };
}

/** Busca uma página, com repetição em 429 (limite de uso) e 5xx (instabilidade). */
async function buscarPagina(url, op) {
  const espera = op.dormir || dormir;
  const timeoutMs = op.timeoutMs > 0 ? op.timeoutMs : TIMEOUT_CHAMADA_MS;
  const temPrazo = typeof op.prazoMs === "number" && Number.isFinite(op.prazoMs) && op.prazoMs > 0;
  const estoura = (extraMs) => temPrazo && Date.now() + extraMs + timeoutMs > op.prazoMs;
  let ultimoErro = "Falha desconhecida ao consultar o DJEN.";

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
    if (estoura(0)) {
      return { ok: false, json: null, erro: tentativa > 1 ? ultimoErro : ERRO_PRAZO, timeout: true };
    }
    const r = await fetchJson(url, { metodo: "GET", cabecalhos: { Accept: "application/json" }, timeoutMs });
    if (r.ok && r.json) return { ok: true, json: r.json, erro: null, timeout: false };

    const status = r.status || 0;
    if (status === 429) {
      ultimoErro = "O DJEN limitou o número de consultas (muitas em pouco tempo). Tente de novo em alguns minutos.";
      const espera429 = esperaRetryAfter(r.cabecalhos);
      if (tentativa < MAX_TENTATIVAS && !estoura(espera429)) {
        await espera(espera429);
        continue;
      }
    } else if (status >= 500 || status === 0) {
      ultimoErro = "O DJEN está instável ou fora do ar neste momento" + (status ? " (resposta " + status + ")" : "") + ".";
      if (status === 0 && (r.timeout || (r.ms || 0) >= TIMEOUT_LENTO_MS)) {
        return { ok: false, json: null, erro: "O DJEN não respondeu a tempo (fora do ar ou muito lento).", timeout: true };
      }
      const esperaErro = 2000 * tentativa * tentativa; // 2 s, 8 s
      if (tentativa < MAX_TENTATIVAS && !estoura(esperaErro)) {
        await espera(esperaErro);
        continue;
      }
      if (tentativa < MAX_TENTATIVAS) return { ok: false, json: null, erro: ultimoErro, timeout: true };
    } else if (status >= 400) {
      // Erro do pedido: repetir não adianta.
      return { ok: false, json: null, erro: "O DJEN recusou a consulta (resposta " + status + ").", timeout: false };
    } else {
      ultimoErro = "O DJEN respondeu num formato inesperado.";
    }
  }
  return { ok: false, json: null, erro: ultimoErro, timeout: false };
}

/** Lê o cabeçalho Retry-After (segundos), sem diferenciar maiúsculas; entre 1 s e o teto. */
export function esperaRetryAfter(cabecalhos) {
  let ms = ESPERA_PADRAO_MS;
  if (cabecalhos) {
    for (const chave of Object.keys(cabecalhos)) {
      if (chave.toLowerCase() === "retry-after") {
        const s = parseFloat(cabecalhos[chave]);
        if (Number.isFinite(s) && s > 0) ms = Math.round(s * 1000);
      }
    }
  }
  return Math.max(1000, Math.min(ms, ESPERA_MAXIMA_MS));
}

/** Converte um item cru da API na publicação do contrato. Pura. */
export function normalizar(item) {
  item = item || {};
  const digitos = String(item.numero_processo || item.numeroprocessocommascara || "").replace(/\D/g, "");

  let processo = item.numeroprocessocommascara || "";
  if (!processo && digitos.length === 20) {
    processo = digitos.slice(0, 7) + "-" + digitos.slice(7, 9) + "." + digitos.slice(9, 13) + "." +
      digitos.slice(13, 14) + "." + digitos.slice(14, 16) + "." + digitos.slice(16, 20);
  }

  const oabs = [];
  const dest = Array.isArray(item.destinatarioadvogados) ? item.destinatarioadvogados : [];
  for (const d of dest) {
    const adv = d && d.advogado;
    if (adv && adv.numero_oab) {
      const rotulo = String(adv.numero_oab) + "/" + String(adv.uf_oab || "").toUpperCase();
      if (!oabs.includes(rotulo)) oabs.push(rotulo);
    }
  }

  const hash = item.hash || "";
  return {
    id: String(item.id === undefined || item.id === null ? "" : item.id),
    hash,
    dataDisponibilizacao: dataIso(item.data_disponibilizacao, item.datadisponibilizacao),
    tribunal: item.siglaTribunal || "",
    processo,
    processoDigitos: digitos,
    tipo: item.tipoComunicacao || item.tipoDocumento || "",
    orgao: item.nomeOrgao || "",
    classe: item.nomeClasse || "",
    // Alguns tribunais (o STJ) mandam o texto em HTML: vira texto plano já na origem.
    texto: textoPlano(item.texto || ""),
    linkCertidao: hash ? URL_BASE + "/" + hash + "/certidao" : "",
    linkTribunal: item.link || "",
    oabs
  };
}

/** Data de disponibilização em "AAAA-MM-DD". Aceita "AAAA-MM-DD" ou "DD/MM/AAAA". */
function dataIso(iso, br) {
  const a = String(iso || "").match(/^(\d{4}-\d{2}-\d{2})/);
  if (a) return a[1];
  const b = String(br || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return b ? b[3] + "-" + b[2] + "-" + b[1] : "";
}

/**
 * Devolve só as publicações cujo id ainda não foi avisado, sem repetição dentro do lote.
 * @param {Object[]} publicacoes
 * @param {(Set|string[]|Object)} idsJaAvisados Set, lista de ids ou objeto com ids como chave
 */
export function filtrarNovas(publicacoes, idsJaAvisados) {
  const lista = Array.isArray(publicacoes) ? publicacoes : [];
  let jaTem;
  if (idsJaAvisados && typeof idsJaAvisados.has === "function") {
    jaTem = (id) => idsJaAvisados.has(id) || idsJaAvisados.has(Number(id));
  } else if (Array.isArray(idsJaAvisados)) {
    const conj = new Set(idsJaAvisados.map(String));
    jaTem = (id) => conj.has(id);
  } else if (idsJaAvisados && typeof idsJaAvisados === "object") {
    jaTem = (id) => Object.prototype.hasOwnProperty.call(idsJaAvisados, id);
  } else {
    jaTem = () => false;
  }
  const vistos = new Set();
  const novas = [];
  for (const p of lista) {
    const id = String(p.id);
    if (!jaTem(id) && !vistos.has(id)) {
      vistos.add(id);
      novas.push(p);
    }
  }
  return novas;
}
