/**
 * armazem.js: única porta para chrome.storage.local (nunca sync).
 *
 * Chaves: config, oabs, processos, publicacoes, idsAvisados, estado, registro, conversa,
 * historico e andamentos. O formato de cada uma está no contrato (seção Dados); conversa é o
 * passo a passo em curso no Telegram, { fluxo, passo, dados, expiraEm }
 * (desenho/contrato-conversa.md, seção 2). historico (cache das publicações do DJEN para trás,
 * { porOab, itens }) e andamentos (última linha do tempo do DataJud por processo) são gravados
 * só por lib/historico.js (desenho/contrato-historico.md, seção 1). Toda
 * leitura devolve cópia: quem altera o valor
 * precisa gravar de volta, de preferência por atualizar(), que serializa as alterações para
 * duas rotinas não se atropelarem (leitura, mudança e gravação viram uma fila).
 *
 * A fila vale só dentro do mesmo contexto: a página de opções, o painel e o service worker têm
 * cada um a sua. Por isso config e oabs só são gravados pelo service worker; as telas pedem a
 * mudança por mensagem (rotinas.tratarMensagem: mudarConfig, mudarOab, gravarOabs), mandando
 * só os campos que mudaram. A gravação direta da tela fica como reserva, quando o service worker
 * não responde.
 *
 * O token do bot nunca entra em registro, CSV, mensagem nem console.
 */
import { agora, textoPlano } from "./util.js";

export const LIMITES = {
  oabs: 3,
  processos: 50,
  publicacoes: 1000,
  idsAvisados: 5000,
  registro: 300,
  resumoPublicacao: 300,
  detalheRegistro: 1000,
  /** Cache do histórico (lib/historico.js): itens, tamanho aproximado em bytes (JSON em UTF-8),
   *  trecho e texto guardados por publicação, em caracteres. */
  historico: { itens: 600, bytes: 3000000, trecho: 300, texto: 8000 },
  /** Linhas do tempo guardadas (lib/historico.js): processos, movimentos por processo e tamanho
   *  aproximado em bytes (JSON em UTF-8), abaixo da cota de 10 MB do chrome.storage.local. */
  andamentos: { processos: 50, movimentos: 300, bytes: 2000000 }
};

/** Valor devolvido por ler() quando a chave ainda não foi gravada. */
const PADROES = {
  config: () => ({}),
  oabs: () => [],
  processos: () => [],
  publicacoes: () => [],
  idsAvisados: () => [],
  estado: () => ({}),
  registro: () => [],
  conversa: () => ({}),
  historico: () => ({ porOab: {}, itens: [] }),
  andamentos: () => ({})
};

export const CHAVES = Object.keys(PADROES);

function clonar(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function padrao(chave) {
  return PADROES[chave] ? PADROES[chave]() : null;
}

/** Lê uma chave. Chave sem valor devolve o padrão da chave (objeto ou lista vazia). */
export async function ler(chave) {
  const r = await chrome.storage.local.get(chave);
  return (r && r[chave] !== undefined) ? r[chave] : padrao(chave);
}

/** Grava uma chave. */
export async function gravar(chave, valor) {
  await chrome.storage.local.set({ [chave]: valor });
  return valor;
}

// Fila de alterações: cada atualizar() espera a anterior terminar.
let fila = Promise.resolve();

/**
 * Lê, aplica fn e grava, em fila. fn recebe o valor atual (cópia) e devolve o novo valor; se
 * devolver undefined, vale a alteração feita no próprio objeto recebido. Devolve o valor gravado.
 */
export function atualizar(chave, fn) {
  const passo = fila.then(async () => {
    const atual = await ler(chave);
    const base = clonar(atual);
    const resultado = await fn(base);
    const novo = resultado === undefined ? base : resultado;
    await gravar(chave, novo);
    return novo;
  });
  fila = passo.then(() => undefined, () => undefined);
  return passo;
}

/** Mescla campos em estado (atalho de atualizar). */
export function mesclarEstado(mudancas) {
  return atualizar("estado", (e) => Object.assign(e && typeof e === "object" ? e : {}, mudancas));
}

/** Apaga tudo o que a extensão guarda. */
export async function apagarTudo() {
  await fila;
  await chrome.storage.local.clear();
}

/** Tira do texto o token do bot (valor gravado e o formato 123456:ABC...). */
export function limparSegredos(texto, token) {
  let t = String(texto === null || texto === undefined ? "" : texto);
  if (token) t = t.split(String(token)).join("***");
  return t.replace(/bot\d{6,}:[A-Za-z0-9_-]{20,}/g, "bot***").replace(/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, "***");
}

/**
 * Anota uma execução no registro (últimas 300). Nunca lança erro.
 * @param {string} rotina
 * @param {string} resultado "ok", "falha", "erro", "pulada", "aviso"...
 * @param {string} detalhe
 * @param {Date|string=} quando instante (ISO); sem valor usa o momento atual
 */
export async function registrar(rotina, resultado, detalhe, quando) {
  try {
    const config = await ler("config");
    let texto = limparSegredos(detalhe, config && config.token);
    if (texto.length > LIMITES.detalheRegistro) texto = texto.slice(0, LIMITES.detalheRegistro);
    const instante = quando instanceof Date ? quando.toISOString() : (quando || agora().toISOString());
    await atualizar("registro", (lista) => {
      lista.push({ quando: instante, rotina: String(rotina), resultado: String(resultado), detalhe: texto });
      if (lista.length > LIMITES.registro) lista.splice(0, lista.length - LIMITES.registro);
      return lista;
    });
    return true;
  } catch (e) {
    return false;
  }
}

/** Resumo curto (sem o texto integral) da publicação, para o histórico. */
function resumoDe(pub) {
  const bruto = textoPlano(pub.resumo || pub.texto || "").replace(/\s+/g, " ").trim();
  return bruto.length > LIMITES.resumoPublicacao ? bruto.slice(0, LIMITES.resumoPublicacao - 1) + "…" : bruto;
}

/**
 * Registra uma publicação já avisada: entra no histórico (mais recente primeiro, teto 1.000) e
 * seu ID entra em idsAvisados (teto 5.000, FIFO). O texto integral nunca é guardado. Guarda as
 * OABs destinatárias (pub.oabs), para o histórico não atribuir a avisada a outra OAB.
 * @param {Object} pub publicação normalizada do DJEN
 * @param {string} avisadoEm instante ISO
 */
export async function registrarPublicacao(pub, avisadoEm) {
  const id = String(pub.id);
  await atualizar("publicacoes", (lista) => {
    if (lista.some((p) => String(p.id) === id)) return lista;
    lista.unshift({
      id,
      dataDisponibilizacao: pub.dataDisponibilizacao || "",
      tribunal: pub.tribunal || "",
      processo: pub.processo || "",
      tipo: pub.tipo || "",
      orgao: pub.orgao || "",
      classe: pub.classe || "",
      resumo: resumoDe(pub),
      linkCertidao: pub.linkCertidao || "",
      avisadoEm: avisadoEm || agora().toISOString(),
      // OABs destinatárias ("123456/SP"): o histórico atribui a avisada só a elas.
      oabs: Array.isArray(pub.oabs) ? pub.oabs.map(String) : []
    });
    if (lista.length > LIMITES.publicacoes) lista.length = LIMITES.publicacoes;
    return lista;
  });
  await atualizar("idsAvisados", (ids) => {
    if (!ids.includes(id)) ids.push(id);
    if (ids.length > LIMITES.idsAvisados) ids.splice(0, ids.length - LIMITES.idsAvisados);
    return ids;
  });
}

/** IDs já avisados como Set de texto. */
export async function idsAvisados() {
  const lista = await ler("idsAvisados");
  return new Set(lista.map((i) => String(i)));
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const COLUNAS_CSV = [
  ["Disponibilização", "dataDisponibilizacao"],
  ["Tribunal", "tribunal"],
  ["Processo", "processo"],
  ["Tipo", "tipo"],
  ["Órgão", "orgao"],
  ["Classe", "classe"],
  ["Resumo", "resumo"],
  ["Certidão", "linkCertidao"],
  ["ID DJEN", "id"],
  ["Avisado em", "avisadoEm"]
];

/** Célula de CSV: aspas dobradas e, contra injeção de fórmula, apóstrofo antes de = + - @. */
function celula(valor) {
  let t = String(valor === null || valor === undefined ? "" : valor).replace(/\r?\n/g, " ");
  if (/^[=+\-@\t]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}

/**
 * Histórico de publicações em CSV (separador ponto e vírgula, para o Excel em português),
 * com BOM para os acentos abrirem certos. Não inclui token nem texto integral.
 */
export async function exportarCsvPublicacoes() {
  const lista = await ler("publicacoes");
  const linhas = [COLUNAS_CSV.map((c) => celula(c[0])).join(";")];
  for (const p of lista) linhas.push(COLUNAS_CSV.map((c) => celula(p[c[1]])).join(";"));
  return "\uFEFF" + linhas.join("\r\n") + "\r\n";
}
