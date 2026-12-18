// conversa.test.js: a conversa guiada no Telegram (desenho/contrato-conversa.md, seções 1 a 7).
// Menu, telas, passo a passo, número colado, botão vencido, chat estranho, escuta ativa e menu fixo.
// O Telegram é falso: nenhuma chamada sai da máquina.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, itemDjenSintetico, regraDjen } from "./simulacoes.js";
import * as c from "../extensao/lib/comandos.js";
import * as m from "../extensao/lib/mensagens.js";
import * as tg from "../extensao/lib/telegram.js";
import * as rotinas from "../extensao/lib/rotinas.js";

const TOKEN = "123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKK12";
const DONO = 111;
const ESTRANHO = 999;
const P1 = "00043214020218260100";
const CNJ1 = "0004321-40.2021.8.26.0100";
const P2 = "00123452920198190001";
const AGORA = "2026-12-17T15:00:00.000Z";

/** Número CNJ sintético com o dígito verificador certo (módulo 97, Resolução CNJ 65/2008). */
function gerarCnj(n7, ano, j, tr, origem) {
  const base = BigInt(n7 + ano + j + tr + origem) * 100n;
  const dv = String(98n - (base % 97n)).padStart(2, "0");
  return n7 + dv + ano + j + tr + origem;
}
const P3 = gerarCnj("0000777", "2024", "8", "26", "0001");
const SEM_TRIBUNAL = gerarCnj("0000123", "2024", "4", "09", "0001"); // TRF9 não existe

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
// Telegram falso
// ---------------------------------------------------------------------------

/**
 * Telegram falso. lotes: respostas do getUpdates, um lote por leitura (depois, vazio). Registra
 * sendMessage, editMessageText, answerCallbackQuery, setMyCommands e as leituras.
 * opcoes.editar: resposta do editMessageText ({ ok } padrão); opcoes.getUpdates: função própria;
 * opcoes.djen: publicações sintéticas do DJEN por número de processo ({ digitos: [itens] }).
 */
function telegramFalso(lotes, opcoes) {
  const op = opcoes || {};
  const t = { enviadas: [], editadas: [], respostas: [], comandos: [], leituras: [], acoes: [], ordem: [] };
  let n = 0;
  let id = 500;
  t.djen = {};
  instalarFetchFalso([regraDjen(op.djen || {}, [], t.djen), {
    url: /api\.telegram\.org\/bot[^/]+\/\w+$/,
    resposta: (url, req) => {
      const metodo = /\/(\w+)$/.exec(url)[1];
      const j = JSON.parse(req.body || "{}");
      t.ordem.push(metodo);
      switch (metodo) {
        case "getUpdates": {
          t.leituras.push(j);
          if (op.getUpdates) return op.getUpdates(j, t.leituras.length);
          const lote = n < (lotes || []).length ? lotes[n] : [];
          n++;
          return { json: { ok: true, result: lote } };
        }
        case "sendMessage":
          t.enviadas.push({ chat: j.chat_id, texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null });
          return { json: { ok: true, result: { message_id: ++id } } };
        case "editMessageText":
          t.editadas.push({ chat: j.chat_id, mensagem: j.message_id, texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null });
          return op.editar || { json: { ok: true, result: {} } };
        case "answerCallbackQuery":
          t.respostas.push({ id: j.callback_query_id, texto: j.text || "" });
          return { json: { ok: true, result: true } };
        case "sendChatAction":
          t.acoes.push({ chat: j.chat_id, acao: j.action });
          return op.acao || { json: { ok: true, result: true } };
        case "setMyCommands":
          t.comandos.push(j.commands);
          return op.setMyCommands || { json: { ok: true, result: true } };
        default:
          return { status: 404, json: { ok: false, description: "Not Found" } };
      }
    }
  }]);
  /** Última tela mostrada ao dono, editada ou enviada. */
  t.ultima = () => {
    const e = t.enviadas.filter((x) => x.chat === DONO).at(-1);
    return t.ultimaFoiEdicao ? t.editadas.at(-1) : e;
  };
  return t;
}

let seq = 1;
function msg(texto, chat) {
  const id = seq++;
  return { update_id: id, message: { message_id: id, chat: { id: chat || DONO, type: "private" }, from: { first_name: "Ana" }, text: texto } };
}
function toque(dados, chat, mensagemId) {
  const id = seq++;
  return {
    update_id: id,
    callback_query: { id: "cb" + id, from: { id: chat || DONO, first_name: "Ana" }, data: dados, message: { message_id: mensagemId || 77, chat: { id: chat || DONO, type: "private" } } }
  };
}

function configurar(extra) {
  chrome.dados.config = Object.assign({ token: TOKEN, chatId: DONO, usuarioBot: "meu_bot", configurado: true, telegramAtivo: true, escutaContinua: false }, extra || {});
}

const datajudFalso = {
  alias: (d) => (d === SEM_TRIBUNAL ? null : "api_publica_tjsp"),
  consultar: async () => ({ ok: true, registros: [{ numeroProcesso: P1 }] }),
  movimentos: () => [{ dataHora: "2026-09-28T09:00:00.000Z", codigo: 11010, nome: "Mero expediente" }],
  resumo: () => ({ classe: "Procedimento Comum Cível", orgao: "01 VARA CIVEL", ultimaCarga: "2026-10-09T21:37:22.928000Z" })
};

/** Uma rodada de leitura com as atualizações dadas. */
async function rodada(t, updates, deps) {
  t.ultimaFoiEdicao = false;
  return c.processarAtualizacoes(Object.assign({ datajud: datajudFalso }, deps || {}));
}

/** Instala o Telegram com um lote só e roda. */
async function conversar(updates, deps, opcoes) {
  const t = telegramFalso([updates], opcoes);
  await rodada(t, updates, deps);
  return t;
}

const dadosDosBotoes = (botoes) => (botoes || []).flat().map((b) => b.callback_data);
const rotulosDosBotoes = (botoes) => (botoes || []).flat().map((b) => b.text);

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

test("menu: /menu e texto solto mostram o menu com o estado numa linha e os sete botões", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  chrome.dados.processos = [{ digitos: P1, ativo: true }, { digitos: P2, ativo: false }];
  const t = await conversar([msg("/menu"), msg("bom dia")]);
  assert.equal(t.enviadas.length, 2);
  for (const e of t.enviadas) {
    assert.match(e.texto, /Robô DJEN\.<\/b> O que você quer fazer\?/);
    assert.match(e.texto, /1 OAB consultada, 1 processo acompanhado\. Avisos ativos\./);
    assert.deepEqual(dadosDosBotoes(e.botoes), ["m:proc:0", "m:oab", "m:hist", "m:agora", "m:status", "m:pausar", "m:ajuda"]);
    assert.deepEqual(rotulosDosBotoes(e.botoes), ["Processos acompanhados", "Minhas OABs", "Publicações anteriores", "Consultar agora", "Situação do robô", "Pausar avisos", "Ajuda"]);
  }
});

test("menu: /start com o robô já conectado abre o menu; pausado mostra Retomar avisos", async () => {
  configurar({ pausado: true });
  const t = await conversar([msg("/start")]);
  assert.match(t.enviadas[0].texto, /Avisos pausados/);
  assert.ok(dadosDosBotoes(t.enviadas[0].botoes).includes("m:retomar"));
  assert.ok(!dadosDosBotoes(t.enviadas[0].botoes).includes("m:pausar"));
});

test("navegação edita a mensagem do botão; edição recusada vira mensagem nova", async () => {
  configurar();
  let t = await conversar([toque("m:menu", DONO, 42)]);
  assert.equal(t.editadas.length, 1);
  assert.equal(t.editadas[0].mensagem, 42);
  assert.equal(t.enviadas.length, 0);
  assert.equal(t.respostas.length, 1, "todo toque recebe answerCallbackQuery");
  soltarFetchFalso();
  t = await conversar([toque("m:ajuda", DONO, 42)], null, { editar: { status: 400, json: { ok: false, description: "Bad Request: message to edit not found" } } });
  assert.equal(t.editadas.length, 1);
  assert.equal(t.enviadas.length, 1);
  assert.match(t.enviadas[0].texto, /Como usar o Robô DJEN/);
});

test("toque duplo: \"message is not modified\" quer dizer que a tela já está certa, e nada é reenviado", async () => {
  configurar();
  const t = await conversar([toque("m:proc:0", DONO, 42), toque("m:proc:0", DONO, 42)], null,
    { editar: { status: 400, json: { ok: false, error_code: 400, description: "Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message" } } });
  assert.equal(t.editadas.length, 2);
  assert.equal(t.enviadas.length, 0, "sem lista duplicada no chat");
  assert.equal(t.respostas.length, 2);
  const r = await tg.editar("x", { chatId: DONO, mensagemId: 42, token: TOKEN });
  assert.deepEqual(r, { ok: true, erro: null, semMudanca: true });
});

test("botão de mensagem de resultado abre a tela em mensagem nova, e o resultado fica no chat", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  // Processo incluído: [Ver processos] [Menu] com o sufixo; tocar em Menu manda mensagem nova.
  let t = await conversar([msg("/acompanhar " + CNJ1 + " Caso")]);
  const resultado = t.enviadas.at(-1);
  assert.match(resultado.texto, /Processo adicionado/);
  assert.deepEqual(dadosDosBotoes(resultado.botoes), ["m:proc:0:n", "m:menu:n"]);
  soltarFetchFalso();
  t = await conversar([toque("m:menu:n", DONO, 600), toque("m:proc:0:n", DONO, 600)]);
  assert.equal(t.editadas.length, 0, "a mensagem do resultado não é editada");
  assert.equal(t.enviadas.length, 2);
  assert.match(t.enviadas[0].texto, /O que você quer fazer/);
  assert.match(t.enviadas[1].texto, /Processos acompanhados/);
  assert.deepEqual(dadosDosBotoes(t.enviadas[0].botoes), ["m:proc:0", "m:oab", "m:hist", "m:agora", "m:status", "m:pausar", "m:ajuda"], "a tela nova volta a navegar no lugar");
  soltarFetchFalso();
  // Ver processo com sufixo (depois do apelido) e Voltar da tela nova: a tela nova se edita.
  t = await conversar([toque("p:ver:" + P1 + ":n", DONO, 600)]);
  assert.equal(t.editadas.length, 0);
  assert.match(t.enviadas[0].texto, /0004321-40\.2021\.8\.26\.0100/);
  soltarFetchFalso();
  // Resumo do Consultar agora, pausa, retomada, OAB e remoção: todos com o sufixo.
  t = await conversar([toque("m:agora"), toque("m:pausarsim"), toque("m:retomar"), msg("/addoab 111 BA"), msg("/removeroab 111 BA"), toque("p:remsim:" + P1)],
    { consultarAgora: async () => ({ ok: true, novas: 0 }) });
  const resultados = t.enviadas.filter((e) => e.botoes);
  assert.ok(resultados.length >= 6);
  for (const e of resultados) assert.ok(dadosDosBotoes(e.botoes).every((d) => d.endsWith(":n")), e.texto.slice(0, 60));
});

test("botão de um passo a passo antigo não age sobre o passo a passo atual", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  // Conversa antiga: OAB 111111 sem UF. O teclado de UF fica no chat.
  const t = telegramFalso([[toque("o:novo")], [msg("111111")], [msg("/cancelar")], [toque("o:novo")], [msg("222222")]]);
  for (let i = 0; i < 5; i++) await rodada(t);
  const perguntasUf = t.enviadas.filter((e) => /De qual estado/.test(e.texto));
  assert.equal(perguntasUf.length, 2);
  const [antigo, atual] = perguntasUf;
  const ufAntiga = dadosDosBotoes(antigo.botoes).find((d) => d.startsWith("o:uf:RJ:"));
  const cancelarAntigo = dadosDosBotoes(antigo.botoes).at(-1);
  const ufAtual = dadosDosBotoes(atual.botoes).find((d) => d.startsWith("o:uf:MG:"));
  assert.notEqual(ufAntiga.split(":")[3], ufAtual.split(":")[3], "cada conversa tem o seu id");
  soltarFetchFalso();
  // RJ do teclado antigo, no passo da UF da OAB 222222: aviso curto e nada muda.
  let t2 = await conversar([toque(ufAntiga), toque(cancelarAntigo)]);
  assert.deepEqual(t2.respostas.map((r) => r.texto), ["Esse botão é de uma conversa antiga.", "Esse botão é de uma conversa antiga."]);
  assert.equal(t2.enviadas.length + t2.editadas.length, 0, "a pergunta atual continua valendo");
  assert.deepEqual(chrome.dados.oabs.map((o) => o.oab + "/" + o.uf), ["987654/SP"]);
  assert.equal(chrome.dados.conversa.passo, "uf");
  soltarFetchFalso();
  // O teclado atual vale.
  t2 = await conversar([toque(ufAtual)]);
  assert.match(t2.enviadas.at(-1).texto, /OAB 222222\/MG incluída/);
  soltarFetchFalso();
  // Pular de um apelido antigo, com outro passo a passo em curso.
  t2 = await conversar([toque("p:novo")]);
  const kAtual = chrome.dados.conversa.id;
  soltarFetchFalso();
  t2 = await conversar([toque("f:pular:zzzz"), toque("c:todos:zzzz")]);
  assert.equal(t2.respostas.length, 2);
  assert.ok(t2.respostas.every((r) => r.texto === "Esse botão é de uma conversa antiga."));
  assert.equal(chrome.dados.conversa.id, kAtual, "o passo a passo atual segue");
  assert.equal(chrome.dados.processos, undefined);
});

test("/situação com acento chega ao alias", async () => {
  configurar();
  assert.equal(c.interpretar("/situação").comando, "situação");
  assert.equal(c.interpretar("/Situação@meu_bot").bot, "meu_bot");
  const t = await conversar([msg("/situação"), msg("/situa\u0063\u0327a\u0303o")]);
  assert.equal(t.enviadas.length, 2);
  for (const e of t.enviadas) assert.match(e.texto, /Situação do Robô DJEN/);
});

test("falha do armazenamento antes do despacho: o botão recebe a resposta e o lote continua", async () => {
  configurar();
  const local = globalThis.chrome.storage.local;
  const set = local.set;
  let falhas = 0;
  // A gravação da escuta (estado) falha uma vez, como numa cota estourada.
  local.set = async (obj) => {
    if (obj && "estado" in obj && falhas === 0) { falhas++; throw new Error("QUOTA_BYTES quota exceeded"); }
    return set.call(local, obj);
  };
  try {
    const t = await conversar([toque("m:menu", DONO, 42), msg("/ajuda")]);
    assert.equal(falhas, 1);
    assert.equal(t.respostas.length, 1, "o botão não fica girando");
    assert.ok(t.enviadas.some((e) => /Como usar o Robô DJEN/.test(e.texto)), "a mensagem seguinte do lote é atendida");
    assert.ok(chrome.dados.registro.some((x) => x.resultado === "erro" && /QUOTA/.test(x.detalhe)));
  } finally {
    local.set = set;
  }
});

test("reconexão do mesmo bot durante a espera longa: o /start não é confirmado nem atendido pelo service worker", async () => {
  configurar({ updateOffset: 10 });
  let leituras = 0;
  const t = telegramFalso(null, {
    getUpdates: () => {
      leituras++;
      // A página passou a esperar o /start enquanto esta leitura estava em curso.
      chrome.dados.config.conexaoEmCursoAte = "2026-12-17T15:03:00.000Z";
      return { json: { ok: true, result: [{ update_id: 10, message: { message_id: 1, chat: { id: DONO, type: "private" }, text: "/start CodigoDaPagina" } }] } };
    }
  });
  const r = await c.processarAtualizacoes({ datajud: datajudFalso, esperaS: 20 });
  assert.equal(r.adiado, true);
  assert.equal(r.processadas, 0);
  assert.equal(chrome.dados.config.updateOffset, 10, "o offset fica: a página lê a partir dele e recebe o /start");
  assert.equal(t.enviadas.length, 0, "nada de menu em resposta ao /start da página");
  assert.equal(leituras, 1);
  // Fora da conexão, a mesma atualização é atendida normalmente.
  delete chrome.dados.config.conexaoEmCursoAte;
  soltarFetchFalso();
  const t2 = await conversar([{ update_id: 10, message: { message_id: 1, chat: { id: DONO, type: "private" }, text: "/menu" } }]);
  assert.equal(chrome.dados.config.updateOffset, 11);
  assert.match(t2.enviadas[0].texto, /O que você quer fazer/);
});

test("rótulos dos botões: verbo ou nome da tela, até 24 caracteres, sem emoji", () => {
  for (const [k, v] of Object.entries(m.ROTULOS)) {
    assert.ok(v.length <= 24, k + " passa de 24: " + v);
    assert.ok(!/\p{Extended_Pictographic}/u.test(v), k);
  }
  for (const uf of c.UFS) assert.equal(uf.length, 2);
});

// ---------------------------------------------------------------------------
// Fluxo "acompanhar processo"
// ---------------------------------------------------------------------------

for (const [nome, formato] of [["formatado", CNJ1], ["só dígitos", P1], ["com espaços e texto em volta", "é o 0004321 40 2021 8 26 0100, obrigada"]]) {
  test("fluxo acompanhar completo, número " + nome + ": número, apelido e resultado", async () => {
    configurar();
    const t = telegramFalso([[toque("p:novo")], [msg(formato)], [msg("Caso Silva")]]);
    await rodada(t);
    assert.match(t.editadas[0].texto, /Mande o número do processo/);
    const k = chrome.dados.conversa.id;
    assert.match(k, /^[A-Za-z0-9]{4}$/);
    assert.deepEqual(dadosDosBotoes(t.editadas[0].botoes), ["f:cancelar:" + k]);
    assert.equal(chrome.dados.conversa.fluxo, "acompanhar");
    await rodada(t);
    assert.match(t.enviadas.at(-1).texto, /Quer dar um apelido/);
    assert.deepEqual(dadosDosBotoes(t.enviadas.at(-1).botoes), ["f:pular:" + k, "f:cancelar:" + k], "mesma conversa, mesmo id");
    assert.equal(chrome.dados.conversa.passo, "apelido");
    await rodada(t);
    const p = chrome.dados.processos;
    assert.equal(p.length, 1);
    assert.equal(p[0].digitos, P1);
    assert.equal(p[0].apelido, "Caso Silva");
    // DJEN pelo número primeiro (semeadura); o DataJud fica para depois, sem segurar a resposta.
    assert.ok(p[0].djenSemeadoEm);
    assert.equal(p[0].situacao, c.SITUACAO_AGUARDANDO);
    assert.match(t.enviadas.at(-1).texto, /Processo adicionado/);
    assert.match(t.enviadas.at(-1).texto, /Ainda sem publicação no DJEN/);
    assert.deepEqual(dadosDosBotoes(t.enviadas.at(-1).botoes), ["m:proc:0:n", "m:menu:n"], "botões de resultado abrem mensagem nova");
    assert.deepEqual(chrome.dados.conversa, {}, "fluxo encerrado");
  });
}

test("fluxo acompanhar: número curto e dígito errado pedem de novo sem sair do fluxo; repetido volta ao menu", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Antigo", ativo: true }];
  const t = telegramFalso([[msg("/acompanhar")], [msg("12345-67")], [msg("0004321-40.2021.8.26.0101")], [msg(CNJ1)]]);
  await rodada(t);
  await rodada(t);
  assert.match(t.enviadas.at(-1).texto, /tem 7 dígitos/);
  assert.equal(chrome.dados.conversa.passo, "numero");
  await rodada(t);
  assert.match(t.enviadas.at(-1).texto, /dígito verificador/);
  assert.equal(chrome.dados.conversa.passo, "numero");
  await rodada(t);
  const ult = t.enviadas.slice(-2);
  assert.match(ult[0].texto, /já está sendo acompanhado/);
  assert.match(ult[1].texto, /O que você quer fazer/);
  assert.deepEqual(chrome.dados.conversa, {});
});

test("fluxo acompanhar: Pular inclui sem apelido; Cancelar e o texto cancelar não alteram nada", async () => {
  configurar();
  let t = telegramFalso([[msg("/add")], [msg(P1)], [toque("f:pular")]]);
  await rodada(t); await rodada(t); await rodada(t);
  assert.equal(chrome.dados.processos[0].apelido, "");
  assert.equal(t.respostas.length, 1);
  soltarFetchFalso();

  chrome.dados.processos = [];
  t = telegramFalso([[msg("/acompanhar")], [toque("f:cancelar")]]);
  await rodada(t); await rodada(t);
  assert.match(t.editadas.at(-1).texto, /Tudo bem, nada foi alterado\./);
  assert.match(t.editadas.at(-1).texto, /O que você quer fazer/);
  assert.deepEqual(chrome.dados.conversa, {});
  assert.deepEqual(chrome.dados.processos, []);
  soltarFetchFalso();

  t = telegramFalso([[msg("/acompanhar")], [msg(P1)], [msg("Cancelar")]]);
  await rodada(t); await rodada(t); await rodada(t);
  assert.match(t.enviadas.at(-1).texto, /Tudo bem, nada foi alterado\./);
  assert.deepEqual(chrome.dados.processos, []);
});

test("fluxo acompanhar: tribunal fora do DataJud segue para o apelido; o limite para antes", async () => {
  configurar();
  // 1.1.0: o DJEN é a fonte principal, então o tribunal sem índice no DataJud também entra.
  let t = await conversar([msg("/acompanhar"), msg(SEM_TRIBUNAL)]);
  assert.match(t.enviadas.at(-1).texto, /apelido/i);
  assert.equal(chrome.dados.conversa.passo, "apelido");
  soltarFetchFalso();
  chrome.dados.conversa = {};
  chrome.dados.processos = Array.from({ length: 50 }, (_, i) => ({ digitos: String(i).padStart(20, "9"), ativo: true }));
  t = await conversar([msg("/acompanhar")]);
  assert.match(t.enviadas.at(-1).texto, /limite/);
  assert.deepEqual(chrome.dados.conversa, {});
});

test("comando com barra no meio do fluxo cancela o fluxo e roda o comando", async () => {
  configurar();
  const t = await conversar([msg("/acompanhar"), msg("/situacao")]);
  assert.deepEqual(chrome.dados.conversa, {});
  assert.match(t.enviadas.at(-1).texto, /Situação do Robô DJEN/);
  assert.equal(chrome.dados.processos, undefined);
});

test("fluxo vencido em 10 minutos é descartado em silêncio e a mensagem vale como fora de fluxo", async () => {
  configurar();
  const t = telegramFalso([[msg("/acompanhar")], [msg(CNJ1)]]);
  await rodada(t);
  fixarAgora("2026-12-17T15:11:00.000Z");
  await rodada(t);
  // Fora de fluxo, o número colado vira a pergunta "Acompanhar o processo...?"
  assert.match(t.enviadas.at(-1).texto, /Acompanhar o processo/);
  assert.deepEqual(chrome.dados.conversa, {});
  assert.equal(chrome.dados.processos, undefined);
});

// ---------------------------------------------------------------------------
// Número colado fora de fluxo
// ---------------------------------------------------------------------------

test("número colado: um número pergunta, Acompanhar entra no passo do apelido", async () => {
  configurar();
  const t = telegramFalso([[msg("veja " + CNJ1)], [toque("c:um:" + P1)], [msg("Cliente X")]]);
  await rodada(t);
  assert.match(t.enviadas[0].texto, /Acompanhar o processo <code>0004321-40\.2021\.8\.26\.0100<\/code>\?/);
  await rodada(t);
  assert.match(t.editadas.at(-1).texto, /Quer dar um apelido/);
  await rodada(t);
  assert.equal(chrome.dados.processos[0].apelido, "Cliente X");
});

test("número colado: vários números perguntam uma vez e entram juntos, numa mensagem só", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P2, ativo: true }];
  const depois = [];
  const texto = "Processos: " + CNJ1 + "; " + P3 + "; " + P2 + "; 0004321-40.2021.8.26.0101; " + SEM_TRIBUNAL;
  const t = telegramFalso([[msg(texto)], [toque("c:todos")]]);
  await rodada(t);
  assert.match(t.enviadas[0].texto, /Encontrei 4 números de processo\. Acompanhar todos\?/);
  assert.match(t.enviadas[0].texto, /1 número tem o dígito verificador errado/);
  assert.equal(chrome.dados.conversa.fluxo, "colados");
  const antes = t.enviadas.length;
  await rodada(t, null, { consultarDepois: (l) => depois.push(...l) });
  assert.equal(t.enviadas.length, antes + 1, "resultado numa mensagem só");
  const r = t.enviadas.at(-1).texto;
  assert.match(r, /0004321-40\.2021\.8\.26\.0100<\/code>: incluído/);
  assert.match(r, /já estava na lista/);
  // Tribunal sem índice no DataJud entra (1.1.0), com a frase de que fica sem linha do tempo.
  assert.match(r, /: incluído\. O DataJud não cobre este tribunal, então ele fica sem linha do tempo\./);
  assert.doesNotMatch(r, /tribunal não está no DataJud/);
  assert.deepEqual(depois.sort(), [P1, P3, SEM_TRIBUNAL].sort(), "a primeira consulta sai depois, sem prender a conversa");
  const procs = chrome.dados.processos;
  assert.equal(procs.length, 4);
  assert.ok(procs.filter((p) => p.digitos !== P2 && p.digitos !== SEM_TRIBUNAL).every((p) => p.situacao === c.SITUACAO_AGUARDANDO));
  assert.equal(procs.find((p) => p.digitos === SEM_TRIBUNAL).situacao, c.SITUACAO_SEM_DATAJUD);
  assert.ok(procs.every((p) => p.digitos === P2 || p.djenIncluidoEm));
  assert.deepEqual(chrome.dados.conversa, {});
});

test("número colado: depois da primeira consulta, avisa os que o DataJud respondeu não ter", async () => {
  configurar();
  const t = telegramFalso([[msg("Processos: " + CNJ1 + "; " + P3)], [toque("c:todos")]]);
  await rodada(t);
  let fim;
  const terminou = new Promise((r) => { fim = r; });
  const antes = t.enviadas.length;
  await rodada(t, null, { consultarDepois: () => { const p = Promise.resolve({ ok: true, consultados: 2, naoLocalizados: [P1] }); p.then(() => setTimeout(fim, 20)); return p; } });
  await terminou;
  assert.equal(t.enviadas.length, antes + 2, "resultado dos colados e, depois, o aviso");
  assert.match(t.enviadas[antes].texto, /Processos colados/);
  const aviso = t.enviadas.at(-1);
  assert.match(aviso.texto, /Confira o número do processo/);
  assert.match(aviso.texto, /e o DJEN não tem publicação dele/);
  assert.match(aviso.texto, /<code>0004321-40\.2021\.8\.26\.0100<\/code>/);
  assert.match(aviso.texto, /número digitado errado/);
  assert.match(aviso.texto, /Parar de acompanhar/);
});

test("número colado: mais de 10 números entram só os 10 primeiros", () => {
  const varios = Array.from({ length: 12 }, (_, i) => gerarCnj(String(1000 + i).padStart(7, "0"), "2024", "8", "26", "0001"));
  const achados = c.acharCnjs(varios.join(" e "));
  assert.equal(achados.length, 12);
  assert.match(m.msgConfirmarColados(10, 2, 0), /Só os 10 primeiros/);
});

// ---------------------------------------------------------------------------
// Processos: lista, detalhe, renomear e remover
// ---------------------------------------------------------------------------

test("tela de processos: 8 por página, Anterior e Próxima, Acompanhar novo processo e Voltar; vazia explica", async () => {
  configurar();
  let t = await conversar([toque("m:proc:0")]);
  assert.match(t.editadas[0].texto, /cada publicação nova do processo no DJEN/);
  assert.ok(!/intimação|prazo/i.test(t.editadas[0].texto));
  assert.deepEqual(dadosDosBotoes(t.editadas[0].botoes), ["p:novo", "m:menu"]);
  soltarFetchFalso();
  chrome.dados.processos = Array.from({ length: 10 }, (_, i) => ({ digitos: gerarCnj(String(i).padStart(7, "0"), "2024", "8", "26", "0001"), apelido: i === 0 ? "Primeiro" : "", ativo: true }));
  t = await conversar([toque("m:proc:0"), toque("m:proc:1")]);
  const p1 = dadosDosBotoes(t.editadas[0].botoes);
  assert.equal(p1.filter((d) => d.startsWith("p:ver:")).length, 8);
  assert.ok(p1.includes("m:proc:1") && !p1.includes("m:proc:-1"));
  assert.ok(p1.includes("p:novo") && p1.includes("m:menu"));
  assert.equal(t.editadas[0].botoes[0][0].text, "Primeiro");
  assert.match(t.editadas[0].texto, /Página 1 de 2/);
  const p2 = dadosDosBotoes(t.editadas[1].botoes);
  assert.equal(p2.filter((d) => d.startsWith("p:ver:")).length, 2);
  assert.ok(p2.includes("m:proc:0"));
  for (const d of p1.concat(p2)) assert.ok(Buffer.byteLength(d) <= 64, d);
});

test("detalhe do processo e renomear: novo apelido por texto, e Tirar o apelido", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Velho", ativo: true, tribunal: "TJSP", ultimaDescricao: "Mero expediente (código 11010)", ultimaVista: "2026-09-28T09:00:00.000Z", situacao: "OK" }];
  const t = telegramFalso([[toque("p:ver:" + P1)], [toque("p:ren:" + P1)], [msg("Novo nome")], [toque("p:ren:" + P1)], [toque("p:semap:" + P1)]]);
  await rodada(t);
  const det = t.editadas[0];
  assert.match(det.texto, /Apelido: Velho/);
  assert.match(det.texto, /Tribunal: TJSP/);
  assert.match(det.texto, /Mero expediente \(código 11010\), em 28\/09\/2026/);
  assert.match(det.texto, /Publicações no DJEN: aguardando a primeira consulta pelo número/);
  assert.match(det.texto, /O DataJud atrasa semanas ou meses e não gera aviso/);
  assert.deepEqual(dadosDosBotoes(det.botoes), ["p:pub:" + P1, "p:lt:" + P1, "p:ren:" + P1, "p:rem:" + P1, "m:proc:0"]);
  assert.deepEqual(rotulosDosBotoes(det.botoes).slice(0, 2), ["Publicações", "Linha do tempo"]);
  await rodada(t);
  assert.match(t.editadas.at(-1).texto, /Mande o novo apelido/);
  assert.equal(chrome.dados.conversa.fluxo, "renomear");
  await rodada(t);
  assert.equal(chrome.dados.processos[0].apelido, "Novo nome");
  assert.match(t.enviadas.at(-1).texto, /agora se chama Novo nome/);
  await rodada(t);
  await rodada(t);
  assert.equal(chrome.dados.processos[0].apelido, "");
  assert.deepEqual(chrome.dados.conversa, {});
});

test("parar de acompanhar pede confirmação; Sim, parar remove e responde em mensagem nova", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso", ativo: true }];
  const t = telegramFalso([[toque("p:rem:" + P1)], [toque("p:remsim:" + P1)]]);
  await rodada(t);
  assert.match(t.editadas[0].texto, /Parar de acompanhar <code>0004321-40\.2021\.8\.26\.0100<\/code> \(Caso\)\?/);
  assert.match(t.editadas[0].texto, /deixa de avisar as publicações dele/);
  assert.deepEqual(rotulosDosBotoes(t.editadas[0].botoes), ["Sim, parar", "Não"]);
  assert.equal(chrome.dados.processos.length, 1, "nada sai antes da confirmação");
  await rodada(t);
  assert.equal(chrome.dados.processos.length, 0);
  assert.match(t.enviadas.at(-1).texto, /Parei de acompanhar/);
});

test("detalhe do processo: botão Publicações mostra as 5 mais recentes do DJEN pelo número e abre cada uma", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "Caso", ativo: true, tribunal: "TJSP", djenSemeadoEm: AGORA, djenUltima: { data: "2026-12-10", tipo: "Intimação", orgao: "1ª Vara" } }];
  const itens = Array.from({ length: 7 }, (_, i) => itemDjenSintetico(800000001 + i, "2026-12-0" + (i + 1), { processo: P1, tipo: i % 2 ? "Edital" : "Intimação" }));
  const t = telegramFalso([[toque("p:ver:" + P1)], [toque("p:pub:" + P1)], [toque("h:v:800000007")]], { djen: { [P1]: itens } });
  await rodada(t);
  assert.match(t.editadas[0].texto, /Última publicação no DJEN: 10\/12\/2026 \(Intimação, 1ª Vara\)/);
  await rodada(t);
  const tela = t.editadas.at(-1);
  assert.match(tela.texto, /<b>Publicações<\/b> <code>0004321-40\.2021\.8\.26\.0100<\/code> \(Caso\)/);
  assert.match(tela.texto, /As 5 mais recentes no DJEN, de 7/);
  assert.match(tela.texto, /<b>1\.<\/b> 07\/12\/2026/);
  assert.match(tela.texto, /03\/12\/2026/);
  assert.ok(!/02\/12\/2026/.test(tela.texto), "só as 5 mais recentes");
  assert.equal(t.djen.processo, 1, "uma consulta ao DJEN pelo número");
  const dados = dadosDosBotoes(tela.botoes);
  assert.deepEqual(dados.filter((d) => d.startsWith("h:v:")), ["h:v:800000007", "h:v:800000006", "h:v:800000005", "h:v:800000004", "h:v:800000003"]);
  assert.ok(dados.includes("p:lt:" + P1) && dados.includes("p:ver:" + P1));
  // Consultar não marca como vista nem avisa.
  assert.equal(chrome.dados.idsAvisados, undefined);
  assert.equal(chrome.dados.publicacoes, undefined);
  await rodada(t);
  const aberta = t.enviadas.at(-1) || t.editadas.at(-1);
  assert.match((aberta && aberta.texto) || "", /Texto sintético da publicação 800000007/);
});

test("detalhe do processo: Publicações com o DJEN fora do ar mostra o guardado e a ressalva", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, apelido: "", ativo: true, djenSemeadoEm: AGORA }];
  chrome.dados.processosDjen = { [P1]: { consultadoEm: AGORA, total: 1, itens: [{ id: "800000001", hash: "h1", data: "2026-12-01", tribunal: "TJSP", tipo: "Intimação", orgao: "1ª Vara", classe: "", processo: P1, trecho: "Trecho guardado.", texto: "Texto guardado.", textoCortado: false, linkCertidao: "", oabs: [] }] } };
  // O DJEN responde 400 (falha definitiva, sem nova tentativa); o Telegram é um falso mínimo.
  const t2 = { leituras: [], editadas: [], enviadas: [] };
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 400 } }, { url: /api\.telegram\.org/, resposta: (url, req) => {
    const metodo = /\/(\w+)$/.exec(url)[1];
    const j = JSON.parse(req.body || "{}");
    if (metodo === "getUpdates") return { json: { ok: true, result: t2.leituras.push(j) === 1 ? [toque("p:pub:" + P1)] : [] } };
    if (metodo === "editMessageText") t2.editadas.push({ texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null });
    if (metodo === "sendMessage") t2.enviadas.push({ chat: j.chat_id, texto: j.text });
    return { json: { ok: true, result: { message_id: 1 } } };
  } }]);
  await rodada(t2);
  const tela = t2.editadas.at(-1);
  assert.match(tela.texto, /01\/12\/2026/);
  assert.match(tela.texto, /Atenção:/);
  assert.match(tela.texto, /confira direto no DJEN/);
});

// ---------------------------------------------------------------------------
// OABs
// ---------------------------------------------------------------------------

test("OAB com UF no mesmo texto entra direto; sem UF, teclado das 27 UFs em linhas de 6", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  let t = telegramFalso([[toque("o:novo")], [msg("OAB/RJ 123.456")]]);
  await rodada(t);
  assert.match(t.editadas[0].texto, /Mande o número da OAB/);
  await rodada(t);
  assert.match(t.enviadas.at(-1).texto, /OAB 123456\/RJ incluída/);
  soltarFetchFalso();

  t = telegramFalso([[toque("o:novo")], [msg("654321")], [toque("o:uf:MG")]]); // sem id: botão de versão anterior vale
  await rodada(t);
  await rodada(t);
  const teclado = t.enviadas.at(-1).botoes;
  assert.match(t.enviadas.at(-1).texto, /De qual estado\?/);
  assert.deepEqual(teclado.map((l) => l.length), [6, 6, 6, 6, 3, 1]);
  assert.deepEqual(teclado.slice(0, 5).flat().map((b) => b.text), c.UFS);
  const k = chrome.dados.conversa.id;
  assert.ok(teclado.slice(0, 5).flat().every((b, i) => b.callback_data === "o:uf:" + c.UFS[i] + ":" + k), "UF com o id da conversa");
  assert.equal(teclado.at(-1)[0].callback_data, "f:cancelar:" + k);
  await rodada(t);
  assert.match(t.enviadas.at(-1).texto, /OAB 654321\/MG incluída/);
  assert.deepEqual(chrome.dados.oabs.map((o) => o.oab + "/" + o.uf), ["987654/SP", "123456/RJ", "654321/MG"]);
  soltarFetchFalso();

  // Teto de 3: o fluxo nem começa.
  t = await conversar([toque("o:novo")]);
  assert.match(t.enviadas.at(-1).texto, /limite/);
});

test("OAB: UF digitada no passo da UF também vale; UF inválida pede de novo", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  const t = await conversar([msg("/addoab"), msg("111"), msg("xx"), msg("ba")]);
  assert.match(t.enviadas[2].texto, /Não reconheci a UF/);
  assert.match(t.enviadas[3].texto, /OAB 111\/BA incluída/);
});

test("OAB: remover pede confirmação; a última OAB ativa não sai e aponta Pausar", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }, { oab: "111", uf: "BA", ativa: true }];
  let t = await conversar([toque("m:oab"), toque("o:rem:111:BA"), toque("o:remsim:111:BA")]);
  assert.deepEqual(dadosDosBotoes(t.editadas[0].botoes), ["o:ver:987654:SP", "o:ver:111:BA", "o:novo", "m:menu"]);
  assert.match(t.editadas[1].texto, /Remover a OAB 111\/BA\?/);
  assert.match(t.enviadas.at(-1).texto, /OAB 111\/BA removida/);
  soltarFetchFalso();

  t = await conversar([toque("o:rem:987654:SP"), toque("o:remsim:987654:SP"), msg("/removeroab 987654 SP")]);
  assert.match(t.editadas[0].texto, /é a única ativa, e sem OAB não há publicação a buscar/);
  assert.ok(dadosDosBotoes(t.editadas[0].botoes).includes("m:pausar"));
  assert.match(t.enviadas.at(-2).texto, /única ativa/);
  assert.match(t.enviadas.at(-1).texto, /única ativa/);
  assert.deepEqual(chrome.dados.oabs.map((o) => o.oab), ["987654"]);
});

// ---------------------------------------------------------------------------
// Pausa, situação, consultar agora
// ---------------------------------------------------------------------------

test("pausar pelo botão pede confirmação; Cancelar não pausa; Pausar pausa; Retomar age direto", async () => {
  configurar();
  let t = await conversar([toque("m:pausar"), toque("f:cancelar")]);
  assert.match(t.editadas[0].texto, /Enquanto pausado, o robô não busca nem avisa publicações\./);
  assert.deepEqual(rotulosDosBotoes(t.editadas[0].botoes), ["Pausar", "Cancelar"]);
  assert.notEqual(chrome.dados.config.pausado, true);
  soltarFetchFalso();
  t = await conversar([toque("m:pausar"), toque("m:pausarsim")]);
  assert.equal(chrome.dados.config.pausado, true);
  assert.match(t.enviadas.at(-1).texto, /Robô pausado/);
  soltarFetchFalso();
  t = await conversar([toque("m:retomar")]);
  assert.equal(chrome.dados.config.pausado, false);
  assert.match(t.enviadas.at(-1).texto, /Robô retomado/);
});

test("Situação e Consultar agora pelos botões usam a mesma lógica dos comandos", async () => {
  configurar();
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  let chamadas = 0;
  const t = await conversar([toque("m:status"), toque("m:agora")], { consultarAgora: async () => { chamadas++; return { ok: true, novas: 0 }; } });
  assert.match(t.editadas[0].texto, /Situação do Robô DJEN/);
  assert.equal(chamadas, 1);
  assert.match(t.enviadas.at(-1).texto, /nenhuma publicação nova/);
  assert.equal(t.respostas.length, 2);
});

// ---------------------------------------------------------------------------
// Botões vencidos e chat estranho
// ---------------------------------------------------------------------------

test("botão vencido: aviso curto no próprio botão e o menu em mensagem nova", async () => {
  configurar();
  const t = await conversar([toque("f:pular"), toque("p:ver:" + P1), toque("o:uf:SP"), toque("c:todos"), toque("xyz")]);
  assert.equal(t.respostas.length, 5);
  assert.ok(t.respostas.every((r) => r.texto === "Esse botão é de uma conversa antiga."));
  assert.equal(t.enviadas.length, 5);
  assert.ok(t.enviadas.every((e) => /O que você quer fazer/.test(e.texto)));
  assert.equal(t.editadas.length, 0);
});

test("botão de chat estranho só recebe o answerCallbackQuery, sem texto, e nada muda", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: P1, ativo: true }];
  const t = await conversar([toque("p:remsim:" + P1, ESTRANHO), toque("m:pausarsim", ESTRANHO)]);
  assert.deepEqual(t.respostas.map((r) => r.texto), ["", ""]);
  assert.equal(t.enviadas.length, 0);
  assert.equal(t.editadas.length, 0);
  assert.equal(chrome.dados.processos.length, 1);
  assert.notEqual(chrome.dados.config.pausado, true);
  assert.ok(chrome.dados.registro.some((x) => x.resultado === "ignorado"));
  assert.equal(chrome.dados.estado && chrome.dados.estado.escutaAte, undefined, "estranho não liga a escuta");
});

test("botão antes da conexão também só recebe o answerCallbackQuery", async () => {
  chrome.dados.config = { token: TOKEN, codigoConexao: "X" };
  const t = await conversar([toque("m:menu", 222)]);
  assert.equal(t.respostas.length, 1);
  assert.equal(t.enviadas.length + t.editadas.length, 0);
});

test("toda mensagem ou botão do dono grava a escuta ativa por 5 minutos", async () => {
  configurar();
  await conversar([msg("/menu")]);
  assert.equal(chrome.dados.estado.escutaAte, "2026-12-17T15:05:00.000Z");
  fixarAgora("2026-12-17T15:02:00.000Z");
  soltarFetchFalso();
  await conversar([toque("m:menu")]);
  assert.equal(chrome.dados.estado.escutaAte, "2026-12-17T15:07:00.000Z");
});

// ---------------------------------------------------------------------------
// Escuta ativa (rotina de comandos)
// ---------------------------------------------------------------------------

test("escuta: fora dela, uma leitura sem espera por disparo", async () => {
  configurar();
  const t = telegramFalso([[]]);
  const r = await rotinas.rotinaComandos();
  assert.equal(r.ok, true);
  assert.deepEqual(t.leituras.map((l) => l.timeout), [0]);
  assert.deepEqual(t.leituras[0].allowed_updates, ["message", "callback_query"]);
});

test("escuta: depois de uma mensagem do dono, laço com espera longa até o prazo da escuta passar", async () => {
  configurar();
  rotinas.ajustes.relogioMs = () => 0;
  const t = telegramFalso(null, {
    getUpdates: (j, n) => {
      if (n === 1) return { json: { ok: true, result: [msg("/menu")] } };
      // cada espera longa "dura" 2 minutos no relógio do robô
      fixarAgora(new Date(Date.parse(globalThis.__agoraFixa) + 2 * 60 * 1000).toISOString());
      return { json: { ok: true, result: [] } };
    }
  });
  const r = await rotinas.rotinaComandos();
  assert.equal(r.ok, true);
  assert.deepEqual(t.leituras.map((l) => l.timeout), [0, 20, 20, 20], "sai quando passa dos 5 minutos de escuta");
  assert.equal(r.voltas, 3);
  assert.equal(chrome.dados.estado.execucaoEmCurso, undefined, "trava solta");
});

test("escuta: um pedido feito durante a espera longa é atendido na mesma execução", async () => {
  configurar();
  rotinas.ajustes.relogioMs = () => 0;
  let volta = 0;
  const t = telegramFalso(null, {
    getUpdates: () => {
      volta++;
      if (volta === 1) return { json: { ok: true, result: [msg("/menu")] } };
      if (volta === 2) return { json: { ok: true, result: [msg("/ajuda")] } };
      fixarAgora("2026-12-17T16:00:00.000Z");
      return { json: { ok: true, result: [] } };
    }
  });
  const r = await rotinas.rotinaComandos();
  assert.equal(r.processadas, 2);
  assert.match(t.enviadas.at(-1).texto, /Como usar o Robô DJEN/);
});

test("escuta: 409 encerra o laço sem registrar falha", async () => {
  configurar();
  rotinas.ajustes.relogioMs = () => 0;
  const t = telegramFalso(null, {
    getUpdates: (j, n) => (n === 1
      ? { json: { ok: true, result: [msg("/menu")] } }
      : { status: 409, json: { ok: false, error_code: 409, description: "Conflict: terminated by other getUpdates request" } })
  });
  const r = await rotinas.rotinaComandos();
  assert.equal(r.ok, true);
  assert.equal(r.conflito, true);
  assert.equal(t.leituras.length, 2);
  assert.ok(!(chrome.dados.registro || []).some((x) => x.resultado === "falha"), "409 não é falha");
});

test("escuta: sai quando a página de configurações passa a esperar o /start", async () => {
  configurar();
  rotinas.ajustes.relogioMs = () => 0;
  const t = telegramFalso(null, {
    getUpdates: (j, n) => {
      if (n === 1) return { json: { ok: true, result: [msg("/menu")] } };
      chrome.dados.config.conexaoEmCursoAte = "2026-12-17T15:03:00.000Z";
      return { json: { ok: true, result: [] } };
    }
  });
  await rotinas.rotinaComandos();
  assert.equal(t.leituras.length, 2);
});

test("escuta: respeita os 235 s da execução, encurtando a última espera", async () => {
  configurar();
  let relogio = 0;
  rotinas.ajustes.relogioMs = () => relogio;
  const t = telegramFalso(null, {
    getUpdates: (j, n) => {
      if (n === 1) return { json: { ok: true, result: [msg("/menu")] } };
      relogio += n === 2 ? 225 * 1000 : 30 * 1000; // a primeira espera leva 225 s; sobram 10 s
      return { json: { ok: true, result: [] } };
    }
  });
  await rotinas.rotinaComandos();
  assert.deepEqual(t.leituras.map((l) => l.timeout), [0, 20, 10]);
  // Espera mais folga do fetch abaixo dos 30 s em que o Chrome pode encerrar o service worker.
  assert.ok(rotinas.ajustes.esperaLongaS * 1000 + tg.FOLGA_ESPERA_MS < 30000);
  assert.ok(rotinas.ajustes.escutaMaxMs < rotinas.TRAVA_MS);
});

// ---------------------------------------------------------------------------
// Menu fixo do Telegram (setMyCommands)
// ---------------------------------------------------------------------------

test("setMyCommands: uma vez por versão e por bot, na ordem do contrato", async () => {
  configurar();
  rotinas.ajustes.escutaMaxMs = 0;
  const t = telegramFalso([[], [], []]);
  await rotinas.rotinaComandos();
  await rotinas.rotinaComandos();
  assert.equal(t.comandos.length, 1);
  assert.deepEqual(t.comandos[0].map((x) => x.command), ["menu", "acompanhar", "processos", "historico", "oabs", "agora", "situacao", "pausar", "retomar", "ajuda"]);
  assert.ok(t.comandos[0].every((x) => x.description && !/\p{Extended_Pictographic}/u.test(x.description)));
  assert.equal(chrome.dados.config.comandosVersao, m.VERSAO + ":meu_bot");
  // Outro bot (token trocado nas configurações): grava de novo.
  chrome.dados.config.usuarioBot = "outro_bot";
  await rotinas.rotinaComandos();
  assert.equal(t.comandos.length, 2);
});

test("setMyCommands recusado: tenta de novo só depois de uma hora", async () => {
  configurar();
  rotinas.ajustes.escutaMaxMs = 0;
  const t = telegramFalso([], { setMyCommands: { status: 400, json: { ok: false, description: "Bad Request" } } });
  await rotinas.rotinaComandos();
  await rotinas.rotinaComandos();
  assert.equal(t.comandos.length, 1);
  assert.equal(chrome.dados.config.comandosVersao, undefined);
  fixarAgora("2026-12-17T16:01:00.000Z");
  await rotinas.rotinaComandos();
  assert.equal(t.comandos.length, 2);
});

test("conexão pelo código grava o menu fixo e manda boas-vindas e o menu", async () => {
  chrome.dados.config = { token: TOKEN, usuarioBot: "meu_bot", codigoConexao: "CODIGOUNICO123" };
  const t = await conversar([msg("/start CODIGOUNICO123", 222)]);
  assert.equal(chrome.dados.config.chatId, 222);
  assert.equal(t.comandos.length, 1);
  assert.match(t.enviadas[0].texto, /está conectado/);
  assert.match(t.enviadas[0].texto, /\/menu/);
  assert.match(t.enviadas[1].texto, /O que você quer fazer/);
});

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

test("textos novos da conversa: sem travessão, sem emoji, sem intimação nem prazo", () => {
  fixarAgora(AGORA);
  const textos = [
    m.msgMenu({ oabs: 2, processos: 1, pausado: true, prefixo: m.msgFluxoCancelado() }), m.msgBotaoVencido(),
    m.msgTelaProcessos({ total: 9, max: 50, pagina: 0, paginas: 2 }), m.msgTelaProcessosVazia(),
    m.msgTelaProcesso({ digitos: P1, situacao: c.SITUACAO_AGUARDANDO }), m.msgPerguntaNumero(),
    m.msgNumeroRecusado({ motivo: "quantidade", quantidade: 19 }), m.msgNumeroRecusado({ motivo: "verificador" }),
    m.msgNumeroRecusado({ motivo: "vazio" }), m.msgPerguntaApelido(CNJ1), m.msgConfirmarColado(CNJ1),
    m.msgConfirmarColados(3, 1, 1), m.msgResultadoColados([{ cnj: CNJ1, resultado: "incluido" }], 1, 50),
    m.msgPerguntaRenomear(CNJ1, "x"), m.msgApelidoVazio(), m.msgApelidoMudado(CNJ1, "x"), m.msgApelidoTirado(CNJ1),
    m.msgConfirmarRemover(CNJ1, "x"), m.msgTelaOabs([], 3), m.msgTelaOabs([{ oab: "1", uf: "SP" }], 3),
    m.msgTelaOab({ oab: "1", uf: "SP", ativa: false }), m.msgConfirmarRemoverOab({ oab: "1", uf: "SP" }),
    m.msgUltimaOab({ oab: "1", uf: "SP" }), m.msgPerguntaOab(), m.msgOabNumeroRecusado(), m.msgPerguntaUf("1"),
    m.msgUfRecusada(), m.msgConfirmarPausa(), m.msgAjuda(), m.msgBoasVindas()
  ].join("\n");
  assert.ok(!/[\u2013\u2014]/.test(textos), "travessão");
  assert.ok(!/\p{Extended_Pictographic}/u.test(textos), "emoji");
  assert.ok(!/intima|prazo/i.test(textos.replace(m.msgBoasVindas(), "")), "o DataJud dá andamento; intimação e prazo, nunca");
  assert.ok(!/não perca|nunca perca/i.test(textos));
});

// ---------------------------------------------------------------------------
// Escuta contínua e "digitando..." (0.2.1, depois do piloto de 17/12/2026)
// ---------------------------------------------------------------------------

test("escuta contínua (padrão): sem mensagem nenhuma, o laço segue até 235 s e termina antes do alarme seguinte", async () => {
  configurar({ escutaContinua: undefined });
  let relogio = 0;
  rotinas.ajustes.relogioMs = () => relogio;
  const t = telegramFalso(null, {
    getUpdates: (j, n) => {
      if (n > 1) relogio += 20 * 1000;
      return { json: { ok: true, result: [] } };
    }
  });
  const r = await rotinas.rotinaComandos();
  assert.equal(r.ok, true);
  const esperas = t.leituras.map((l) => l.timeout);
  assert.equal(esperas[0], 0);
  assert.ok(esperas.slice(1).every((s) => s > 0 && s <= 20), "esperas longas depois da primeira leitura");
  assert.equal(esperas.slice(1).reduce((a, b) => a + b, 0), 235, "ouve até o teto da execução");
  assert.ok(rotinas.ajustes.escutaMaxMs < 240 * 1000, "termina antes do disparo do alarme que cai nos 240 s");
  assert.equal(rotinas.PERIODOS_MIN.comandos, 0.5);
});

test("escuta contínua desligada (escutaContinua: false): uma leitura sem espera por disparo", async () => {
  configurar({ escutaContinua: false });
  const t = telegramFalso([[]]);
  await rotinas.rotinaComandos();
  assert.deepEqual(t.leituras.map((l) => l.timeout), [0]);
});

test("digitando: o dono vê typing antes da resposta, no texto e no botão", async () => {
  configurar();
  const t = await conversar([msg("/menu")]);
  assert.deepEqual(t.acoes, [{ chat: DONO, acao: "typing" }]);
  assert.ok(t.ordem.indexOf("sendChatAction") < t.ordem.indexOf("sendMessage"), "typing sai antes da resposta");
  soltarFetchFalso();
  const t2 = await conversar([toque("m:menu")]);
  assert.equal(t2.acoes.length, 1);
  assert.equal(t2.acoes[0].chat, DONO);
});

test("digitando: chat estranho e botão de chat estranho não recebem typing", async () => {
  configurar();
  const t = await conversar([msg("/menu", 222), toque("m:menu", 222)]);
  assert.equal(t.acoes.length, 0);
});

test("digitando: falha do sendChatAction não impede a resposta", async () => {
  configurar();
  const t = await conversar([msg("/menu")], undefined, { acao: { status: 500, json: { ok: false, description: "erro" } } });
  assert.equal(t.acoes.length, 1);
  assert.ok(t.enviadas.length >= 1, "a resposta saiu");
});
