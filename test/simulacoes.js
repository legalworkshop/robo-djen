// Simulações para os testes: chrome falso, fetch falso e relógio fixo. Sem dependência externa.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const pastaFixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

/** Lê um arquivo de test/fixtures como texto. */
export function fixtureTexto(nome) { return readFileSync(path.join(pastaFixtures, nome), "utf8"); }
/** Lê um arquivo JSON de test/fixtures. */
export function fixtureJson(nome) { return JSON.parse(fixtureTexto(nome)); }

/** Os testes vivos só rodam com VIVO=1. */
export const VIVO = process.env.VIVO === "1";
/** OAB real para os testes VIVO, por variável de ambiente (VIVO_OAB=123456 VIVO_UF=SP): nenhuma OAB real fica no repositório. */
export const VIVO_OAB = process.env.VIVO_OAB || "";
export const VIVO_UF = (process.env.VIVO_UF || "SP").toUpperCase();

// Mesma semântica do chrome.storage: valores passam por clonagem JSON.
function clonar(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function ouvinte(lista) {
  return { addListener: (fn) => { lista.push(fn); }, removeListener: (fn) => { const i = lista.indexOf(fn); if (i >= 0) lista.splice(i, 1); }, hasListener: (fn) => lista.includes(fn) };
}

/**
 * Instala globalThis.chrome falso.
 * @return {{dados: Object, alarmes: Map, notificacoes: Array, limpar: Function,
 *   ouvintes: Object, abas: Array, contadores: Object, menus: Array}} dados é o conteúdo do storage.local;
 *   alarmes mapeia nome para { periodInMinutes, delayInMinutes, when }; notificacoes guarda
 *   { id, opcoes }; ouvintes guarda os callbacks registrados (alarme, notificacaoClicada,
 *   aoIniciar, aoInstalar, mensagem); runtime.sendMessage entrega aos ouvintes de
 *   runtime.onMessage e devolve a resposta; contadores.getPlatformInfo conta o keepalive; menus
 *   guarda os itens de contextMenus.create (id repetido vira runtime.lastError, como no Chrome);
 *   ouvintes.menuClicado e ouvintes.botaoNotificacao recebem contextMenus.onClicked e
 *   notifications.onButtonClicked; notificacoesLimpas guarda os ids de notifications.clear.
 */
export function instalarChromeFalso() {
  const dados = {};
  const alarmes = new Map();
  const notificacoes = [];
  const abas = [];
  const contadores = { getPlatformInfo: 0, openOptionsPage: 0 };
  const ouvintes = { alarme: [], notificacaoClicada: [], aoIniciar: [], aoInstalar: [], mensagem: [], menuClicado: [], botaoNotificacao: [] };
  const menus = [];
  const notificacoesLimpas = [];
  let seqNotificacao = 0;

  const local = {
    async get(chaves) {
      if (chaves === null || chaves === undefined) return clonar(dados);
      const saida = {};
      if (typeof chaves === "string") {
        if (chaves in dados) saida[chaves] = clonar(dados[chaves]);
      } else if (Array.isArray(chaves)) {
        for (const c of chaves) if (c in dados) saida[c] = clonar(dados[c]);
      } else if (typeof chaves === "object") {
        for (const c of Object.keys(chaves)) saida[c] = c in dados ? clonar(dados[c]) : clonar(chaves[c]);
      }
      return saida;
    },
    async set(obj) { for (const c of Object.keys(obj || {})) { if (obj[c] !== undefined) dados[c] = clonar(obj[c]); } },
    async remove(chaves) { for (const c of [].concat(chaves)) delete dados[c]; },
    async clear() { for (const c of Object.keys(dados)) delete dados[c]; }
  };

  const chrome = {
    storage: { local },
    alarms: {
      async create(nome, info) {
        if (typeof nome === "object") { info = nome; nome = ""; }
        alarmes.set(nome, Object.assign({}, info));
      },
      async clear(nome) { return alarmes.delete(nome === undefined ? "" : nome); },
      async clearAll() { const havia = alarmes.size > 0; alarmes.clear(); return havia; },
      async getAll() { return [...alarmes.entries()].map(([name, info]) => Object.assign({ name }, info)); },
      onAlarm: ouvinte(ouvintes.alarme)
    },
    notifications: {
      async create(id, opcoes) {
        if (typeof id === "object" && id !== null) { opcoes = id; id = undefined; }
        const idFinal = id || "notificacao-" + (++seqNotificacao);
        notificacoes.push({ id: idFinal, opcoes: clonar(opcoes) });
        return idFinal;
      },
      async clear(id) { notificacoesLimpas.push(id); return true; },
      onClicked: ouvinte(ouvintes.notificacaoClicada),
      onButtonClicked: ouvinte(ouvintes.botaoNotificacao)
    },
    contextMenus: {
      create(props, cb) {
        const repetido = menus.some((x) => x.id === props.id);
        if (repetido) chrome.runtime.lastError = { message: "Cannot create item with duplicate id " + props.id };
        else menus.push(clonar(props));
        if (typeof cb === "function") cb();
        chrome.runtime.lastError = undefined;
        return props.id;
      },
      removeAll(cb) {
        menus.length = 0;
        if (typeof cb === "function") cb();
        return Promise.resolve();
      },
      onClicked: ouvinte(ouvintes.menuClicado)
    },
    runtime: {
      id: "robo-djen-teste",
      lastError: undefined,
      onMessage: ouvinte(ouvintes.mensagem),
      /**
       * Entrega a mensagem aos ouvintes de onMessage como o Chrome faz entre as telas e o service
       * worker: o ouvinte que devolve true responde depois, pelo terceiro argumento.
       */
      sendMessage(mensagem) {
        return new Promise((resolver, rejeitar) => {
          let respondeu = false;
          let espera = false;
          const responder = (valor) => { if (!respondeu) { respondeu = true; resolver(clonar(valor)); } };
          try {
            for (const fn of ouvintes.mensagem.slice()) {
              const r = fn(clonar(mensagem), { id: "robo-djen-teste", url: "chrome-extension://robo-djen-teste/painel.html" }, responder);
              if (r === true) espera = true;
              if (respondeu) return;
            }
          } catch (e) { rejeitar(e); return; }
          if (!espera) resolver(undefined);
        });
      },
      async getPlatformInfo() { contadores.getPlatformInfo++; return { os: "win", arch: "x86-64" }; },
      onStartup: ouvinte(ouvintes.aoIniciar),
      onInstalled: ouvinte(ouvintes.aoInstalar),
      async openOptionsPage() { contadores.openOptionsPage++; },
      getURL: (p) => "chrome-extension://robo-djen-teste/" + String(p || "").replace(/^\//, "")
    },
    tabs: { async create(opcoes) { abas.push(clonar(opcoes)); return Object.assign({ id: abas.length }, clonar(opcoes)); } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} }
  };

  globalThis.chrome = chrome;
  function limpar() {
    for (const c of Object.keys(dados)) delete dados[c];
    alarmes.clear();
    notificacoes.length = 0;
    abas.length = 0;
    menus.length = 0;
    notificacoesLimpas.length = 0;
    contadores.getPlatformInfo = 0;
    contadores.openOptionsPage = 0;
    for (const k of Object.keys(ouvintes)) ouvintes[k].length = 0;
    seqNotificacao = 0;
  }
  return { dados, alarmes, notificacoes, limpar, ouvintes, abas, contadores, menus, notificacoesLimpas };
}

let fetchOriginal = null;

/**
 * Substitui globalThis.fetch. Cada regra: { url: string|RegExp, metodo?, resposta } em que
 * resposta é { status, json?, texto?, cabecalhos?, erro?, pendente? } ou uma função
 * (url, opcoes) => resposta (pode ser async). resposta pode ser também uma lista: cada chamada
 * consome o próximo item e o último se repete. url em texto casa por "contém". Com
 * erro: "mensagem" o fetch lança (rede caída); com pendente: true fica sem responder até o
 * AbortSignal disparar (simula tempo esgotado). Sem regra correspondente, lança erro.
 * A primeira regra que casa vence.
 * @return {{chamadas: Array<{url: string, metodo: string, cabecalhos: Object, corpo: *, json: *}>}}
 */
export function instalarFetchFalso(regras) {
  if (fetchOriginal === null) fetchOriginal = globalThis.fetch;
  const chamadas = [];
  const contagem = new Map();
  globalThis.fetch = async function fetchFalso(url, opcoes) {
    const op = opcoes || {};
    const metodo = String(op.method || "GET").toUpperCase();
    const cabecalhos = {};
    for (const [k, v] of Object.entries(op.headers || {})) cabecalhos[k] = v;
    let json = null;
    if (typeof op.body === "string") { try { json = JSON.parse(op.body); } catch (e) { json = null; } }
    chamadas.push({ url: String(url), metodo, cabecalhos, corpo: op.body === undefined ? null : op.body, json });

    const indice = (regras || []).findIndex((r) => {
      const casaUrl = r.url instanceof RegExp ? r.url.test(String(url)) : String(url).includes(r.url);
      return casaUrl && (!r.metodo || String(r.metodo).toUpperCase() === metodo);
    });
    if (indice < 0) throw new Error("fetch falso: sem regra para " + metodo + " " + url);
    const regra = regras[indice];
    let resposta = regra.resposta;
    if (typeof resposta === "function") resposta = await resposta(String(url), op);
    else if (Array.isArray(resposta)) {
      const n = contagem.get(regra) || 0;
      contagem.set(regra, n + 1);
      resposta = resposta[Math.min(n, resposta.length - 1)];
      if (typeof resposta === "function") resposta = await resposta(String(url), op);
    }
    resposta = resposta || {};
    if (resposta.erro) throw new TypeError(resposta.erro);
    if (resposta.pendente) {
      await new Promise((_, rejeitar) => {
        const parar = () => { const e = new Error("The operation was aborted."); e.name = "AbortError"; rejeitar(e); };
        if (op.signal && op.signal.aborted) parar(); else if (op.signal) op.signal.addEventListener("abort", parar, { once: true });
      });
    }
    const status = resposta.status === undefined ? 200 : resposta.status;
    let corpo = "";
    const cab = Object.assign({}, resposta.cabecalhos || {});
    if (resposta.json !== undefined) { corpo = JSON.stringify(resposta.json); if (!cab["Content-Type"]) cab["Content-Type"] = "application/json"; }
    else if (resposta.texto !== undefined) corpo = String(resposta.texto);
    return new Response(corpo, { status, headers: cab });
  };
  return { chamadas };
}

/** Restaura o fetch original. */
export function soltarFetchFalso() { if (fetchOriginal !== null) { globalThis.fetch = fetchOriginal; fetchOriginal = null; } }

/** Fixa a hora corrente que agora() devolve (texto ISO). */
export function fixarAgora(iso) { globalThis.__agoraFixa = iso; }
/** Volta ao relógio real. */
export function soltarAgora() { delete globalThis.__agoraFixa; }

// ---------------------------------------------------------------------------
// DJEN por número de processo (1.1.0): itens sintéticos, sem dado real
// ---------------------------------------------------------------------------

/**
 * Item cru do DJEN, sintético, no formato da API. extra: { processo (20 dígitos), tribunal, tipo,
 * orgao, texto, oab: "123456/SP" (destinatária) }.
 */
export function itemDjenSintetico(id, data, extra) {
  const e = extra || {};
  const d = e.processo || "00043214020218260100";
  const mascara = d.slice(0, 7) + "-" + d.slice(7, 9) + "." + d.slice(9, 13) + "." + d.slice(13, 14) + "." + d.slice(14, 16) + "." + d.slice(16);
  const advs = [];
  if (e.oab) {
    const [numero, uf] = String(e.oab).split("/");
    advs.push({ id: Number(id) * 10, comunicacao_id: Number(id), advogado: { id: 1, nome: "ADVOGADO FICTICIO", numero_oab: numero, uf_oab: uf } });
  }
  return {
    id: Number(id), data_disponibilizacao: data, siglaTribunal: e.tribunal || "TJSP",
    tipoComunicacao: e.tipo || "Intimação", nomeOrgao: e.orgao || "1ª Vara Cível de Cidade Exemplo",
    texto: e.texto || "Texto sintético da publicação " + id + ".", numero_processo: d,
    numeroprocessocommascara: mascara, nomeClasse: "PROCEDIMENTO COMUM CÍVEL",
    hash: "hashSintetico" + String(id).padStart(19, "0"), destinatarioadvogados: advs
  };
}

/** Resposta da API do DJEN com os itens dados, mais recente primeiro (como a API devolve). */
export function respostaDjenSintetica(itens, cabecalhos) {
  const lista = (itens || []).slice().sort((a, b) => (a.data_disponibilizacao < b.data_disponibilizacao ? 1 : a.data_disponibilizacao > b.data_disponibilizacao ? -1 : b.id - a.id));
  return { status: 200, json: { status: "success", message: "", count: lista.length, items: lista }, cabecalhos: cabecalhos || { "X-RateLimit-Limit": "20", "X-RateLimit-Remaining": "19" } };
}

/**
 * Regra de fetch falso do DJEN que responde pela consulta: por número de processo, os itens de
 * porProcesso[digitos] (filtrados pelas datas da URL, quando houver); pela OAB, os de porOab.
 * Conta as chamadas em contador.processo e contador.oab.
 */
export function regraDjen(porProcesso, porOab, contador) {
  const c = contador || {};
  c.processo = c.processo || 0;
  c.oab = c.oab || 0;
  return {
    url: "comunicaapi.pje.jus.br/api/v1/comunicacao?",
    resposta: (url) => {
      const u = new URL(url);
      const ini = u.searchParams.get("dataDisponibilizacaoInicio") || "";
      const fim = u.searchParams.get("dataDisponibilizacaoFim") || "9999";
      const noPeriodo = (it) => (!ini || it.data_disponibilizacao >= ini) && it.data_disponibilizacao <= fim;
      const pagina = Number(u.searchParams.get("pagina") || 1);
      const tamanho = Number(u.searchParams.get("itensPorPagina") || 100);
      const fatiar = (lista) => {
        const r = respostaDjenSintetica(lista);
        r.json.items = r.json.items.slice((pagina - 1) * tamanho, pagina * tamanho);
        return r;
      };
      const numero = u.searchParams.get("numeroProcesso");
      if (numero) {
        c.processo++;
        return fatiar(((porProcesso || {})[numero] || []).filter(noPeriodo));
      }
      c.oab++;
      return fatiar((typeof porOab === "function" ? porOab(u) : (porOab || [])).filter(noPeriodo));
    }
  };
}
