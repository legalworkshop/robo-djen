// historico-telegram.test.js: publicações anteriores e linha do tempo no Telegram
// (desenho/contrato-historico.md, seções 3 e 4). Telegram e DJEN falsos; OABs e números fictícios.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora } from "./simulacoes.js";
import * as c from "../extensao/lib/comandos.js";
import * as m from "../extensao/lib/mensagens.js";
import * as tg from "../extensao/lib/telegram.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import { somarDias } from "../extensao/lib/util.js";

const TOKEN = "123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKK12";
const DONO = 111;
const AGORA = "2026-12-17T15:00:00.000Z";
const A = "111111/SP";
const OAB_A = { oab: "111111", uf: "SP", ativa: true };
const P1 = "00043214020218260100";
const CNJ1 = "0004321-40.2021.8.26.0100";
const P2 = "00123452920198190001";
const CNJ2 = "0012345-29.2019.8.19.0001";

const ajustesOriginais = Object.assign({}, rotinas.ajustes);
let chrome;
beforeEach(() => {
  chrome = instalarChromeFalso();
  tg.ajustes.esperar = async () => {};
  fixarAgora(AGORA);
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, pausaVoltaVaziaMs: 0 });
});
afterEach(() => {
  soltarFetchFalso();
  soltarAgora();
  Object.assign(rotinas.ajustes, ajustesOriginais);
});

// ---------------------------------------------------------------------------
// Telegram e DJEN falsos, no mesmo fetch
// ---------------------------------------------------------------------------

function pub(id, data, extra) {
  return Object.assign({ id, data, oabs: [A], tribunal: "TJSP", tipo: "Intimação", processo: P2, texto: "Texto fictício da publicação " + id + "." }, extra || {});
}

function cru(p) {
  return {
    id: p.id,
    data_disponibilizacao: p.data,
    siglaTribunal: p.tribunal,
    tipoComunicacao: p.tipo,
    nomeOrgao: "Vara Fictícia",
    nomeClasse: "PROCEDIMENTO COMUM CÍVEL",
    texto: p.texto,
    numero_processo: p.processo,
    hash: "hash" + p.id,
    destinatarioadvogados: p.oabs.map((o) => ({ advogado: { nome: "ADVOGADO FICTICIO", numero_oab: o.split("/")[0], uf_oab: o.split("/")[1] } }))
  };
}

/**
 * Instala o fetch falso. base: publicações do DJEN (ou djen: função de resposta própria). lotes:
 * respostas do getUpdates, um lote por leitura. Registra mensagens, edições, toques respondidos,
 * "digitando...", setMyCommands, as consultas ao DJEN e a ordem de tudo.
 */
function ligar(lotes, opcoes) {
  const op = opcoes || {};
  const t = { enviadas: [], editadas: [], respostas: [], acoes: [], comandos: [], djen: [], ordem: [] };
  let n = 0;
  let id = 500;
  const djen = op.djen || ((url) => {
    const q = new URL(url).searchParams;
    const k = q.get("numeroOab") + "/" + q.get("ufOab");
    const ini = q.get("dataDisponibilizacaoInicio");
    const fim = q.get("dataDisponibilizacaoFim");
    const pagina = Number(q.get("pagina"));
    const itens = Number(q.get("itensPorPagina"));
    const todos = (op.base || []).filter((p) => p.oabs.includes(k) && p.data >= ini && p.data <= fim)
      .sort((a, b) => (a.data < b.data ? 1 : (a.data > b.data ? -1 : b.id - a.id)));
    return { json: { status: "success", count: todos.length, items: todos.slice((pagina - 1) * itens, pagina * itens).map(cru) } };
  });
  instalarFetchFalso([
    {
      url: "comunicaapi.pje.jus.br",
      resposta: (url, req) => { t.djen.push(url); t.ordem.push("djen"); return djen(url, req); }
    },
    {
      url: /api\.telegram\.org\/bot[^/]+\/\w+$/,
      resposta: (url, req) => {
        const metodo = /\/(\w+)$/.exec(url)[1];
        const j = JSON.parse(req.body || "{}");
        t.ordem.push(metodo);
        switch (metodo) {
          case "getUpdates": {
            const lote = n < (lotes || []).length ? lotes[n] : [];
            n++;
            return { json: { ok: true, result: lote } };
          }
          case "sendMessage":
            t.enviadas.push({ id: id + 1, chat: j.chat_id, texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null });
            return { json: { ok: true, result: { message_id: ++id } } };
          case "editMessageText":
            t.editadas.push({ chat: j.chat_id, mensagem: j.message_id, texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null });
            return { json: { ok: true, result: {} } };
          case "answerCallbackQuery":
            t.respostas.push({ id: j.callback_query_id, texto: j.text || "" });
            return { json: { ok: true, result: true } };
          case "sendChatAction":
            t.acoes.push(j.action);
            return { json: { ok: true, result: true } };
          case "setMyCommands":
            t.comandos.push(j.commands);
            return { json: { ok: true, result: true } };
          default:
            return { status: 404, json: { ok: false, description: "Not Found" } };
        }
      }
    }
  ]);
  return t;
}

let seq = 1;
function msg(texto) {
  const id = seq++;
  return { update_id: id, message: { message_id: id, chat: { id: DONO, type: "private" }, from: { first_name: "Ana" }, text: texto } };
}
function toque(dados, mensagemId) {
  const id = seq++;
  return {
    update_id: id,
    callback_query: { id: "cb" + id, from: { id: DONO, first_name: "Ana" }, data: dados, message: { message_id: mensagemId || 77, chat: { id: DONO, type: "private" } } }
  };
}

function configurar(extra) {
  chrome.dados.config = Object.assign({ token: TOKEN, chatId: DONO, usuarioBot: "meu_bot", configurado: true, telegramAtivo: true, escutaContinua: false }, extra || {});
  chrome.dados.oabs = [OAB_A];
}

/** Uma rodada com as atualizações dadas. */
async function conversar(updates, opcoes, deps) {
  const t = ligar([updates], opcoes);
  await c.processarAtualizacoes(deps || {});
  return t;
}

const dadosDosBotoes = (botoes) => (botoes || []).flat().map((b) => b.callback_data || b.url);
const rotulosDosBotoes = (botoes) => (botoes || []).flat().map((b) => b.text);

/** Sete publicações nos últimos dias, a primeira de um processo acompanhado. */
function baseSete() {
  const base = [];
  for (let i = 0; i < 7; i++) base.push(pub(9001 + i, somarDias("2026-12-16", -i)));
  base[0].processo = P1;
  base[3].tipo = "Lista de distribuição";
  base[3].tribunal = "TJRJ";
  return base;
}

// ---------------------------------------------------------------------------
// Menu e comando
// ---------------------------------------------------------------------------

test("histórico: o menu traz Publicações anteriores (m:hist) numa linha própria", async () => {
  configurar();
  const t = await conversar([msg("/menu")], { base: [] });
  const botoes = t.enviadas[0].botoes;
  assert.deepEqual(botoes[1].map((b) => b.callback_data), ["m:hist"]);
  assert.equal(botoes[1][0].text, "Publicações anteriores");
  assert.ok(botoes[1][0].text.length <= 24);
});

test("histórico: /historico, /publicacoes e /histórico abrem a tela; o aviso de busca vira a lista", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso Ana", ativo: true }];
  const t = await conversar([msg("/historico")], { base: baseSete() });
  // Sem mensagem a editar: o aviso sai em mensagem nova e a lista vem no lugar dele.
  assert.match(t.enviadas[0].texto, /Buscando no DJEN publicações de 12\/2026/);
  assert.equal(t.enviadas.length, 1);
  const lista = t.editadas.at(-1);
  assert.equal(lista.mensagem, t.enviadas[0].id);
  assert.match(lista.texto, /<b>Publicações anteriores<\/b>/);
  assert.match(lista.texto, /<b>1\.<\/b> 16\/12\/2026 · TJSP · Intimação · Caso Ana/, "apelido no lugar do número");
  assert.match(lista.texto, /<b>2\.<\/b> 15\/12\/2026 · TJSP · Intimação · 0012345-29\.2019\.8\.19\.0001/);
  assert.ok(t.acoes.includes("typing"), "digitando... enquanto busca");
  assert.ok(t.djen.length >= 1);

  // Os outros nomes, com o cache já aquecido: sem consulta nova ao DJEN e sem aviso de busca.
  soltarFetchFalso();
  const t2 = await conversar([msg("/publicacoes"), msg("/histórico"), msg("/Historico@meu_bot")], { base: baseSete() });
  assert.equal(t2.djen.length, 0);
  assert.equal(t2.enviadas.length, 3);
  for (const e of t2.enviadas) assert.match(e.texto, /<b>1\.<\/b> 16\/12\/2026/);
});

// ---------------------------------------------------------------------------
// Telas h:p
// ---------------------------------------------------------------------------

test("histórico: m:hist mostra 5 por tela, botões [1] a [5], Mais antigas e Menu; responde o toque antes do DJEN", async () => {
  configurar();
  const t = await conversar([toque("m:hist", 42)], { base: baseSete() });
  assert.equal(t.enviadas.length, 0, "navegação edita a própria mensagem");
  assert.match(t.editadas[0].texto, /Buscando no DJEN/);
  const tela = t.editadas.at(-1);
  assert.equal(tela.mensagem, 42);
  assert.equal((tela.texto.match(/<b>\d\.<\/b>/g) || []).length, 5);
  assert.match(tela.texto, /<b>4\.<\/b> 13\/12\/2026 · TJRJ · Lista de distribuição · 0012345/);
  assert.match(tela.texto, /\(página 1\)/);
  assert.deepEqual(rotulosDosBotoes(tela.botoes), ["1", "2", "3", "4", "5", "Mais antigas", "Menu"]);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["h:v:9001", "h:v:9002", "h:v:9003", "h:v:9004", "h:v:9005", "h:p:1", "m:menu"]);
  assert.equal(t.respostas.length, 1);
  assert.ok(t.ordem.indexOf("answerCallbackQuery") < t.ordem.indexOf("djen"), "o botão para de girar antes da busca");
  assert.ok(t.acoes.includes("typing"));
});

test("histórico: h:p:1 traz as mais antigas, Mais recentes, e o fim com a nota de cobertura parcial", async () => {
  configurar();
  await conversar([toque("m:hist", 42)], { base: baseSete() });
  soltarFetchFalso();
  const t = await conversar([toque("h:p:1", 42)], { base: baseSete() });
  const tela = t.editadas.at(-1);
  assert.equal((tela.texto.match(/<b>\d\.<\/b>/g) || []).length, 2);
  assert.match(tela.texto, /<b>1\.<\/b> 11\/12\/2026/, "numeração da própria tela");
  assert.match(tela.texto, /\(página 2\)/);
  // A data é a da publicação mais antiga, e o piso vem à parte (a busca não olha antes dele).
  assert.match(tela.texto, /Não há publicações anteriores a 10\/12\/2026 no DJEN para as suas OABs\. A busca vai até 01\/01\/2020\./);
  assert.ok(!/anteriores a 01\/01\/2020/.test(tela.texto));
  assert.match(tela.texto, /Antes de 2025, o DJEN pode não ter todas as publicações/);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["h:v:9006", "h:v:9007", "h:p:0", "m:menu"]);
  assert.deepEqual(rotulosDosBotoes(tela.botoes), ["1", "2", "Mais recentes", "Menu"]);
  // Volta para a primeira, já guardada: sem DJEN.
  soltarFetchFalso();
  const t2 = await conversar([toque("h:p:0", 42)], { base: baseSete() });
  assert.equal(t2.djen.length, 0);
  assert.deepEqual(dadosDosBotoes(t2.editadas.at(-1).botoes).slice(0, 5), ["h:v:9001", "h:v:9002", "h:v:9003", "h:v:9004", "h:v:9005"]);
});

test("histórico: sem publicação nenhuma até o piso, a tela diz desde quando procurou", async () => {
  configurar();
  const t = await conversar([toque("m:hist", 42)], { base: [] });
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /Não há publicações no DJEN para as suas OABs desde 01\/01\/2020/);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["m:menu"]);
});

test("histórico: sem OAB ativa, nada vai ao DJEN e a tela leva a Minhas OABs", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "111111", uf: "SP", ativa: false }];
  const t = await conversar([toque("m:hist", 42)], { base: baseSete() });
  assert.equal(t.djen.length, 0);
  assert.match(t.editadas.at(-1).texto, /Nenhuma OAB ativa/);
  assert.deepEqual(dadosDosBotoes(t.editadas.at(-1).botoes), ["m:oab", "m:menu"]);
});

test("histórico: DJEN fora do ar mostra o erro, manda conferir no DJEN e oferece Buscar de novo", async () => {
  configurar();
  const t = await conversar([toque("m:hist", 42)], { djen: () => ({ status: 400, json: { message: "erro" } }) });
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /Atenção: .*DJEN recusou a consulta/);
  assert.match(tela.texto, /confira direto no DJEN/);
  assert.ok(dadosDosBotoes(tela.botoes).includes("h:p:0"));
  assert.ok(rotulosDosBotoes(tela.botoes).includes("Buscar de novo"));
});

test("histórico: busca interrompida pelo prazo (incompleto) oferece Buscar de novo e passa o prazo ao motor", async () => {
  configurar();
  let pedido = null;
  let opcoes = null;
  const motor = {
    paginaPublicacoes: async (p, o) => {
      pedido = p;
      opcoes = o;
      return { ok: true, itens: [], pagina: p.pagina, temMaisAntigas: true, temMaisRecentes: p.pagina > 0, total: 0, cobertoAte: "2026-06-01", fim: false, incompleto: true, limiteAlcancado: false, erro: null };
    }
  };
  const antes = Date.now();
  const t = await conversar([toque("h:p:3", 42)], { base: [] }, { historico: motor });
  assert.deepEqual(pedido, { pagina: 3, tamanho: 5 });
  assert.ok(opcoes.prazoMs >= antes + c.HISTORICO_PRAZO_MS - 50 && opcoes.prazoMs <= Date.now() + c.HISTORICO_PRAZO_MS);
  assert.ok(opcoes.prazoMs - antes > 30000, "o motor só começa consulta com 30 s de folga até o prazo");
  assert.equal(typeof opcoes.aoBuscar, "function");
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /A busca no DJEN parou/);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["h:p:4", "h:p:2", "h:p:3", "m:menu"]);
});

test("histórico: limite do cache alcançado manda consultar o DJEN direto", () => {
  const texto = m.msgTelaHistorico({ itens: [{ data: "2024-01-02", tribunal: "TJSP", tipo: "Edital", processoFormatado: CNJ2 }], pagina: 119, limiteAlcancado: true, cobertoAte: "2024-01-02" });
  assert.match(texto, /chegou ao limite de publicações/);
  assert.match(texto, /Antes de 2025/);
});

// ---------------------------------------------------------------------------
// Abrir h:v
// ---------------------------------------------------------------------------

test("histórico: h:v abre a publicação em mensagem nova, com certidão e DJEN, sem marcar como avisada", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso Ana", ativo: true }];
  await conversar([toque("m:hist", 42)], { base: baseSete() });
  soltarFetchFalso();
  const notificacoesAntes = chrome.notificacoes.length;
  const t = await conversar([toque("h:v:9001", 42)], { base: baseSete() });
  assert.equal(t.editadas.length, 0, "a lista continua no chat");
  assert.equal(t.enviadas.length, 1);
  const e = t.enviadas[0];
  assert.match(e.texto, /Publicação anterior, do histórico/);
  assert.match(e.texto, /<b>Intimação no TJSP<\/b>/);
  assert.match(e.texto, new RegExp("Processo: <code>" + CNJ1.replace(/\./g, "\\.") + "</code>"));
  assert.match(e.texto, /Disponibilizada em: 16\/12\/2026/);
  assert.match(e.texto, /Texto fictício da publicação 9001/);
  assert.deepEqual(rotulosDosBotoes(e.botoes), ["Certidão (PDF)", "Consultar no DJEN"]);
  assert.match(e.botoes[0][0].url, /hash9001\/certidao/);
  assert.equal(chrome.dados.publicacoes, undefined, "não entra em publicacoes");
  assert.equal(chrome.dados.idsAvisados, undefined, "não entra em idsAvisados");
  assert.equal(chrome.notificacoes.length, notificacoesAntes, "nenhuma notificação");
  assert.equal(t.djen.length, 0);
});

test("histórico: publicação já avisada diz quando; item que saiu do cache só responde no botão", async () => {
  configurar();
  chrome.dados.publicacoes = [{ id: "9002", hash: "hash9002", avisadoEm: "2026-12-15T11:00:00.000Z", dataDisponibilizacao: "2026-12-15", tribunal: "TJSP", tipo: "Intimação", processoDigitos: P2 }];
  await conversar([toque("m:hist", 42)], { base: baseSete() });
  soltarFetchFalso();
  let t = await conversar([toque("h:v:9002", 42)], { base: baseSete() });
  assert.match(t.enviadas[0].texto, /O robô a avisou em 15\/12\/2026/);
  soltarFetchFalso();
  t = await conversar([toque("h:v:123456789", 42)], { base: baseSete() });
  assert.equal(t.enviadas.length + t.editadas.length, 0);
  assert.deepEqual(t.respostas.map((r) => r.texto), [m.msgHistoricoItemSumiu()]);
});

test("histórico: botão vencido (página inválida) volta ao menu; id que não cabe no botão fica sem botão", async () => {
  configurar();
  const t = await conversar([toque("h:p:abc", 42), toque("h:p:", 42)], { base: [] });
  assert.deepEqual(t.respostas.map((r) => r.texto), ["Esse botão é de uma conversa antiga.", "Esse botão é de uma conversa antiga."]);
  assert.ok(t.enviadas.every((e) => /O que você quer fazer/.test(e.texto)));
  assert.equal(t.djen.length, 0);
  assert.equal(c.idDoBotaoHistorico({ id: "123", hash: "abc" }), "123");
  assert.equal(c.idDoBotaoHistorico({ id: "", hash: "abc" }), "abc");
  assert.equal(c.idDoBotaoHistorico({ id: "x".repeat(61), hash: "" }), "");
  assert.equal(c.idDoBotaoHistorico({ id: "a:b", hash: "h" }), "h");
});

// ---------------------------------------------------------------------------
// Linha do tempo no detalhe do processo
// ---------------------------------------------------------------------------

test("linha do tempo: sem guardado, manda abrir a página Histórico da extensão e não consulta o DataJud", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso Ana", ativo: true, tribunal: "TJSP", situacao: "OK" }];
  const t = await conversar([toque("p:ver:" + P1, 42), toque("p:lt:" + P1, 42)], { base: [] });
  assert.ok(dadosDosBotoes(t.editadas[0].botoes).includes("p:lt:" + P1));
  assert.deepEqual(rotulosDosBotoes(t.editadas[0].botoes).slice(0, 2), ["Publicações", "Linha do tempo"]);
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /Ainda não há linha do tempo guardada/);
  assert.match(tela.texto, /página Histórico/);
  assert.match(tela.texto, /aba Processos/);
  assert.match(tela.texto, /uma vez por dia/);
  assert.match(tela.texto, /cerca de um minuto/);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["p:ver:" + P1, "m:menu"]);
  assert.equal(chrome.dados.andamentos, undefined);
});

test("linha do tempo: com guardado, mostra os 10 mais recentes e diz quantos ficaram de fora", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso Ana", ativo: true, tribunal: "TJSP", situacao: "OK" }];
  const movimentos = [];
  for (let i = 0; i < 12; i++) {
    movimentos.push({ dataHora: somarDias("2026-09-30", -i) + "T12:00:00.000Z", descricao: "Movimento fictício " + i + " (código " + (100 + i) + ")", complementos: "", grau: i === 0 ? "G2" : "G1", orgao: "", codigo: 100 + i });
  }
  chrome.dados.andamentos = { [P1]: { processo: P1, tribunal: "TJSP", classe: "Procedimento Comum Cível", orgao: "01 VARA", movimentos, ultimaCarga: "2026-10-09T21:37:22.928Z", consultadoEm: "2026-12-16T13:00:00.000Z", encontrado: true } };
  const t = await conversar([toque("p:lt:" + P1, 42)], { base: [] });
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, new RegExp("Linha do tempo</b> <code>" + CNJ1.replace(/\./g, "\\.") + "</code> \\(Caso Ana\\)"));
  assert.match(tela.texto, /consulta de 16\/12\/2026/);
  assert.match(tela.texto, /30\/09\/2026: Movimento fictício 0 \(código 100\) \(2º grau\)/);
  assert.match(tela.texto, /21\/09\/2026: Movimento fictício 9/);
  assert.ok(!/Movimento fictício 10/.test(tela.texto));
  assert.match(tela.texto, /Mostrei os 10 mais recentes de 12/);
  assert.match(tela.texto, /Última carga do tribunal no DataJud: 09\/10\/2026/);
  assert.deepEqual(dadosDosBotoes(tela.botoes), ["p:ver:" + P1, "m:menu"]);
});

test("linha do tempo: processo que não é acompanhado é botão vencido", async () => {
  configurar();
  const t = await conversar([toque("p:lt:" + P1, 42)], { base: [] });
  assert.deepEqual(t.respostas.map((r) => r.texto), ["Esse botão é de uma conversa antiga."]);
});

// ---------------------------------------------------------------------------
// Menu fixo
// ---------------------------------------------------------------------------

test("menu fixo: /historico depois de processos, e a versão nova regrava a lista gravada pela anterior", async () => {
  const nomes = m.COMANDOS_MENU.map((x) => x.command);
  assert.equal(nomes.indexOf("historico"), nomes.indexOf("processos") + 1);
  assert.ok(nomes.every((x) => /^[a-z0-9_]{1,32}$/.test(x)));
  assert.equal(m.VERSAO, "1.1.0");
  configurar({ comandosVersao: "0.2.1:meu_bot" });
  rotinas.ajustes.escutaMaxMs = 0;
  const t = ligar([[], []], { base: [] });
  await rotinas.rotinaComandos();
  assert.equal(t.comandos.length, 1);
  assert.ok(t.comandos[0].some((x) => x.command === "historico"));
  assert.equal(chrome.dados.config.comandosVersao, "1.1.0:meu_bot");
});

test("textos do histórico: sem travessão, sem emoji; os do DataJud sem intimação nem prazo", () => {
  fixarAgora(AGORA);
  const lt = { processo: P1, processoFormatado: CNJ1, apelido: "x", movimentos: [{ dataHora: "2026-09-28T09:00:00.000Z", descricao: "Mero expediente (código 11010)", grau: "G1" }], consultadoEm: AGORA, ultimaCarga: "2026-10-09T00:00:00Z", encontrado: true };
  const datajud = [
    m.msgLinhaDoTempo(lt, 10), m.msgLinhaDoTempo(Object.assign({}, lt, { movimentos: [], encontrado: false }), 10),
    m.msgLinhaDoTempoVazia(CNJ1, "x")
  ].join("\n");
  const outros = [
    m.msgTelaHistorico({ itens: [{ data: "2026-12-16", tribunal: "TJSP", tipo: "Edital", processoFormatado: CNJ2 }], pagina: 0, fim: true, cobertoAte: "2020-01-01", incompleto: true, erro: "falha" }),
    m.msgTelaHistorico({ itens: [], pagina: 0, fim: true, cobertoAte: "2020-01-01" }),
    m.msgHistoricoBuscando("2026-12-17"), m.msgHistoricoSemOab(), m.msgHistoricoItemSumiu(), m.msgAjuda()
  ].join("\n");
  const todos = datajud + "\n" + outros;
  assert.ok(!/[\u2013\u2014]/.test(todos), "travessão");
  assert.ok(!/\p{Extended_Pictographic}/u.test(todos), "emoji");
  assert.ok(!/intima|prazo/i.test(datajud), "o DataJud dá andamento");
  assert.ok(!/intima|prazo/i.test(outros));
  assert.ok(Object.values(m.ROTULOS).every((r) => r.length <= 24));
  assert.match(m.msgAjuda(), /\/historico/);
});

// ---------------------------------------------------------------------------
// Correções da revisão de 17/12/2026 (desenho/relatos/historico-revisao.md, itens 6 e 7)
// ---------------------------------------------------------------------------

/** Motor falso: conta as chamadas e guarda as opções de cada uma. */
function motorFalso() {
  const chamadas = [];
  return {
    chamadas,
    paginaPublicacoes: async (pedido, opcoes) => {
      chamadas.push({ pedido, opcoes });
      return { ok: true, itens: [], pagina: pedido.pagina, temMaisAntigas: false, temMaisRecentes: pedido.pagina > 0, total: 0, cobertoAte: "", fim: false, incompleto: false, limiteAlcancado: false, erro: null };
    },
    itemPorId: async () => null,
    paraPublicacao: (x) => x
  };
}

test("histórico (revisão 7): toques repetidos na mesma tela do histórico no mesmo lote atendem só o último", async () => {
  configurar();
  const motor = motorFalso();
  const t = await conversar([toque("h:p:1", 42), toque("h:p:1", 42), toque("h:p:2", 42), toque("m:hist", 43)], {}, { historico: motor });
  assert.deepEqual(motor.chamadas.map((c) => c.pedido.pagina), [2, 0], "um por tela: o último da 42 e o da 43");
  assert.equal(t.respostas.length, 4, "todo toque é respondido, para o botão parar de girar");
});

test("histórico (revisão 7): a tela não busca no DJEN além do fim da execução da escuta", async () => {
  configurar();
  const motor = motorFalso();
  const limiteMs = Date.now() + 10000;
  await conversar([toque("m:hist", 42)], {}, { historico: motor, limiteMs });
  assert.equal(motor.chamadas.length, 1);
  assert.equal(motor.chamadas[0].opcoes.prazoMs, limiteMs);
  // Sem limite, vale o prazo próprio da tela.
  const motor2 = motorFalso();
  const antes = Date.now();
  await conversar([toque("m:hist", 42)], {}, { historico: motor2 });
  const prazo = motor2.chamadas[0].opcoes.prazoMs;
  assert.ok(prazo >= antes + c.HISTORICO_PRAZO_MS && prazo <= Date.now() + c.HISTORICO_PRAZO_MS);
});

test("histórico (revisão 7): na rotina de comandos, a tela respeita o fim da escuta (limiteMs)", async () => {
  configurar();
  // Escuta que já acabou: a tela não começa consulta ao DJEN e oferece Buscar de novo.
  const t = ligar([[toque("m:hist", 42)]], { base: baseSete() });
  rotinas.ajustes.escutaMaxMs = 0;
  const r = await rotinas.rotinaComandos({ semTrava: true });
  assert.equal(r.ok, true);
  assert.equal(t.djen.length, 0, "nenhuma consulta depois do fim da escuta");
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /A busca no DJEN parou/);
  assert.ok(dadosDosBotoes(tela.botoes).includes("h:p:0"), "Buscar de novo");
});

test("histórico (revisão 6): a linha do tempo no Telegram manda clicar, no computador, em Atualizar pelo DataJud", () => {
  const cheia = m.msgLinhaDoTempo({ processo: P1, processoFormatado: CNJ1, movimentos: [], encontrado: true });
  const vazia = m.msgLinhaDoTempoVazia(CNJ1, "");
  for (const t of [cheia, vazia]) {
    assert.match(t, /clique em Atualizar pelo DataJud/);
    assert.ok(!/toque em Atualizar pelo DataJud/.test(t));
  }
});
