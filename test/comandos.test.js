import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, itemDjenSintetico, regraDjen } from "./simulacoes.js";
import * as c from "../extensao/lib/comandos.js";
import * as tg from "../extensao/lib/telegram.js";

const CNJ = "0004321-40.2021.8.26.0100";
const CNJ_DIGITOS = "00043214020218260100";
const TOKEN = "123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKK12";
const DONO = 111;

let chrome;
beforeEach(() => {
  chrome = instalarChromeFalso();
  tg.ajustes.esperar = async () => {};
  fixarAgora("2026-12-17T15:00:00.000Z");
});
afterEach(() => {
  soltarFetchFalso();
  soltarAgora();
});

// ---------------------------------------------------------------------------
// Interpretação (pura)
// ---------------------------------------------------------------------------

test("interpretar: comando, maiúsculas, @bot, espaços e argumentos", () => {
  assert.equal(c.interpretar("/start").comando, "start");
  assert.deepEqual(c.interpretar("/start").args, []);
  assert.equal(c.interpretar("  /status  ").comando, "status");
  assert.equal(c.interpretar("/Processos").comando, "processos");
  const r = c.interpretar("/status@MeuRoboDjen_bot");
  assert.equal(r.comando, "status");
  assert.equal(r.bot, "meurobodjen_bot");
  const a = c.interpretar("/add " + CNJ + "   Cliente   Silva e Filhos");
  assert.deepEqual(a.args, [CNJ, "Cliente", "Silva", "e", "Filhos"]);
  assert.equal(a.resto, CNJ + " Cliente Silva e Filhos");
  assert.deepEqual(c.interpretar("/addoab 123456 SP").args, ["123456", "SP"]);
  assert.deepEqual(c.interpretar("/addoab").args, []);
});

test("interpretar: número CNJ solto, com e sem pontuação, e o que não é CNJ", () => {
  assert.deepEqual(c.interpretar(CNJ), { comando: "cnj", args: [CNJ_DIGITOS], resto: CNJ, bot: "" });
  assert.equal(c.interpretar("Olha esse processo " + CNJ + ", por favor.").comando, "cnj");
  assert.deepEqual(c.interpretar(CNJ_DIGITOS).args, [CNJ_DIGITOS]);
  assert.deepEqual(c.interpretar("processo " + CNJ_DIGITOS + ".").args, [CNJ_DIGITOS]);
  assert.equal(c.interpretar("1234567890").comando, "texto");
  assert.equal(c.interpretar(CNJ_DIGITOS + "9").comando, "texto");
  assert.equal(c.interpretar("9" + CNJ_DIGITOS).comando, "texto");
  assert.equal(c.interpretar("bom dia").comando, "texto");
  assert.equal(c.interpretar("").comando, "");
  assert.equal(c.interpretar(null).comando, "");
  assert.equal(c.interpretar("/").comando, "");
});

test("separarCnjEApelido, limparApelido e lerOabEUf", () => {
  assert.deepEqual(c.separarCnjEApelido(CNJ + " Cliente Silva"), { digitos: CNJ_DIGITOS, apelido: "Cliente Silva" });
  assert.equal(c.separarCnjEApelido("Cliente Silva " + CNJ).apelido, "Cliente Silva");
  assert.equal(c.separarCnjEApelido(CNJ).apelido, "");
  assert.equal(c.separarCnjEApelido("sem numero"), null);
  assert.equal(c.limparApelido("=SOMA(A1)"), "SOMA(A1)");
  assert.equal(c.limparApelido("- Cliente: "), "Cliente");
  assert.ok(c.limparApelido("x".repeat(200)).length <= 60);
  assert.deepEqual(c.lerOabEUf("123456 SP"), { oab: "123456", uf: "SP" });
  assert.deepEqual(c.lerOabEUf("123456/sp"), { oab: "123456", uf: "SP" });
  assert.deepEqual(c.lerOabEUf("SP 123456"), { oab: "123456", uf: "SP" });
  assert.deepEqual(c.lerOabEUf("123456SP"), { oab: "123456", uf: "SP" });
  assert.equal(c.lerOabEUf("123456"), null);
  assert.equal(c.lerOabEUf("123456 XX"), null);
});

test("código de conexão: 20 caracteres, imprevisível e link com o bot", async () => {
  const a = c.gerarCodigoConexao();
  assert.match(a, /^[A-Za-z0-9]{20}$/);
  assert.notEqual(a, c.gerarCodigoConexao());
  chrome.dados.config = { token: TOKEN, usuarioBot: "meu_bot" };
  const p = await c.prepararConexao();
  assert.equal(chrome.dados.config.codigoConexao, p.codigo);
  assert.equal(p.link, "https://t.me/meu_bot?start=" + p.codigo);
});

// ---------------------------------------------------------------------------
// Telegram falso
// ---------------------------------------------------------------------------

/**
 * Instala o Telegram falso. `lotes` é a lista de respostas do getUpdates (um lote por leitura;
 * o último se repete vazio). Devolve { enviadas } com { chat, texto, offsetNoEnvio }.
 */
function telegramFalso(updates, djenPorProcesso) {
  const enviadas = [];
  let lidos = 0;
  instalarFetchFalso([
    regraDjen(djenPorProcesso || {}, []),
    { url: "getUpdates", resposta: () => ({ json: { ok: true, result: lidos++ === 0 ? updates : [] } }) },
    { url: "sendMessage", resposta: (url, op) => {
      const j = JSON.parse(op.body);
      enviadas.push({ chat: j.chat_id, texto: j.text, botoes: j.reply_markup ? j.reply_markup.inline_keyboard : null, offsetNoEnvio: chrome.dados.config && chrome.dados.config.updateOffset });
      return { json: { ok: true, result: {} } };
    } }
  ]);
  return { enviadas };
}

function msg(id, chat, texto, extra) {
  return { update_id: id, message: Object.assign({ chat: { id: chat, type: "private" }, from: { first_name: "Ana" }, text: texto }, extra || {}) };
}

function configurar(extra) {
  chrome.dados.config = Object.assign({ token: TOKEN, chatId: DONO, usuarioBot: "meu_bot", configurado: true }, extra || {});
}

const registroDatajud = {
  alias: () => "api_publica_tjsp",
  consultar: async () => ({ ok: true, registros: [{ numeroProcesso: CNJ_DIGITOS }] }),
  movimentos: () => [
    { dataHora: "2026-08-06T16:23:13.000Z", codigo: 123, nome: "Remessa" },
    { dataHora: "2026-09-28T09:00:00.000Z", codigo: 11010, nome: "Mero expediente" }
  ],
  resumo: () => ({ classe: "Procedimento Comum Cível", orgao: "01 VARA CIVEL", ultimaCarga: "2026-10-09T21:37:22.928000Z" })
};

// ---------------------------------------------------------------------------
// Trava do chat dono e conexão
// ---------------------------------------------------------------------------

test("trava do chat dono: estranho não executa nada, recebe um aviso só e o offset avança", async () => {
  configurar();
  const t = telegramFalso([msg(10, 999, "/pausar"), msg(11, 999, "/pausar"), msg(12, DONO, "/status")]);
  const r = await c.processarAtualizacoes();
  assert.equal(r.processadas, 1);
  assert.notEqual(chrome.dados.config.pausado, true, "o /pausar de estranho não pode executar");
  const paraEstranho = t.enviadas.filter((e) => e.chat === 999);
  assert.equal(paraEstranho.length, 1, "uma única resposta ao estranho");
  assert.match(paraEstranho[0].texto, /uso pessoal/);
  const paraDono = t.enviadas.filter((e) => e.chat === DONO);
  assert.equal(paraDono.length, 1);
  assert.match(paraDono[0].texto, /Situação do Robô DJEN/);
  assert.equal(chrome.dados.config.updateOffset, 13);
});

test("offset gravado antes de agir em cada mensagem", async () => {
  configurar();
  const t = telegramFalso([msg(5, DONO, "/ajuda")]);
  await c.processarAtualizacoes();
  assert.equal(t.enviadas[0].offsetNoEnvio, 6);
});

test("sem token nada é lido; mensagem sem texto do dono é ignorada em silêncio", async () => {
  chrome.dados.config = {};
  const f = instalarFetchFalso([]);
  const r = await c.processarAtualizacoes();
  assert.equal(r.processadas, 0);
  assert.equal(f.chamadas.length, 0);
  configurar();
  const t = telegramFalso([{ update_id: 1, message: { chat: { id: DONO }, photo: [{}] } }]);
  assert.equal((await c.processarAtualizacoes()).processadas, 0);
  assert.equal(t.enviadas.length, 0);
});

test("conexão: o código certo conecta o chat, é consumido e manda as boas-vindas", async () => {
  chrome.dados.config = { token: TOKEN, usuarioBot: "meu_bot", codigoConexao: "CODIGOUNICO123" };
  const t = telegramFalso([msg(1, 222, "/start CODIGOUNICO123")]);
  const r = await c.processarAtualizacoes();
  assert.equal(r.conectou, true);
  assert.equal(chrome.dados.config.chatId, 222);
  assert.equal(chrome.dados.config.codigoConexao, "");
  assert.match(t.enviadas[0].texto, /está conectado/);
  assert.equal(t.enviadas[0].chat, 222);
});

test("conexão: /start sem código, código errado e código já usado não conectam", async () => {
  chrome.dados.config = { token: TOKEN, usuarioBot: "meu_bot", codigoConexao: "CODIGOUNICO123" };
  let t = telegramFalso([msg(1, 222, "/start"), msg(2, 333, "/start OUTROCODIGO0000"), msg(3, 333, "/pausar")]);
  let r = await c.processarAtualizacoes();
  assert.equal(r.conectou, false);
  assert.equal(chrome.dados.config.chatId, undefined);
  assert.equal(chrome.dados.config.codigoConexao, "CODIGOUNICO123", "código errado não consome o código");
  assert.equal(t.enviadas.filter((e) => e.chat === 222).length, 1);
  assert.equal(t.enviadas.filter((e) => e.chat === 333).length, 1, "um aviso só por chat");
  soltarFetchFalso();

  // o dono conecta; depois outro chat tenta reaproveitar o mesmo código
  t = telegramFalso([msg(4, 222, "/start CODIGOUNICO123"), msg(5, 444, "/start CODIGOUNICO123")]);
  r = await c.processarAtualizacoes();
  assert.equal(chrome.dados.config.chatId, 222);
  assert.equal(t.enviadas.filter((e) => e.chat === 444).length, 1);
  assert.match(t.enviadas.filter((e) => e.chat === 444)[0].texto, /uso pessoal/);
});

test("conexão: não conecta por grupo", async () => {
  chrome.dados.config = { token: TOKEN, codigoConexao: "CODIGOUNICO123" };
  telegramFalso([msg(1, -500, "/start CODIGOUNICO123", { chat: { id: -500, type: "group" } })]);
  const r = await c.processarAtualizacoes();
  assert.equal(r.conectou, false);
  assert.equal(chrome.dados.config.chatId, undefined);
});

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

/** Publicações sintéticas do processo de teste no DJEN, achadas pelo número (sem a OAB do usuário). */
const DJEN_DO_PROCESSO = {
  [CNJ_DIGITOS]: [
    itemDjenSintetico(700000003, "2026-12-10", { processo: CNJ_DIGITOS, tipo: "Intimação", orgao: "1ª Vara Cível de Cidade Exemplo" }),
    itemDjenSintetico(700000002, "2026-11-02", { processo: CNJ_DIGITOS, tipo: "Edital" }),
    itemDjenSintetico(700000001, "2025-05-12", { processo: CNJ_DIGITOS, tipo: "Intimação" })
  ]
};

test("/add: semeia o DJEN pelo número sem avisar, e a confirmação mostra a última publicação e quantas há", async () => {
  configurar();
  const t = telegramFalso([msg(1, DONO, "/add " + CNJ + " Caso Exemplo")], DJEN_DO_PROCESSO);
  let pedidoDepois = null;
  await c.processarAtualizacoes({ datajud: registroDatajud, consultarDepois: (l) => { pedidoDepois = l; return Promise.resolve({ naoLocalizados: [] }); } });
  const p = chrome.dados.processos;
  assert.equal(p.length, 1);
  assert.equal(p[0].digitos, CNJ_DIGITOS);
  assert.equal(p[0].apelido, "Caso Exemplo");
  assert.equal(p[0].ativo, true);
  assert.equal(p[0].tribunal, "TJSP");
  // Semeado: as publicações recentes (até 31 dias) viram vistas, sem aviso; a mais antiga não entra na lista.
  assert.equal(p[0].djenSemeadoEm, "2026-12-17T15:00:00.000Z");
  assert.equal(p[0].djenTotal, 3);
  assert.equal(p[0].djenUltima.data, "2026-12-10");
  assert.deepEqual(chrome.dados.idsAvisados, ["700000003"]);
  assert.equal(chrome.dados.publicacoes, undefined);
  // O DataJud fica para depois, sem segurar a resposta.
  assert.equal(p[0].situacao, c.SITUACAO_AGUARDANDO);
  assert.deepEqual(pedidoDepois, [CNJ_DIGITOS]);
  const ultima = t.enviadas[t.enviadas.length - 1].texto;
  assert.match(ultima, /Processo adicionado/);
  assert.match(ultima, /No DJEN há 3 publicações dele; a última em 10\/12\/2026 \(Intimação, 1ª Vara Cível de Cidade Exemplo\)/);
  assert.match(ultima, /marcadas como vistas/);
  assert.match(ultima, /com ou sem a sua OAB/);
  assert.equal(t.enviadas.length, 1, "uma mensagem só: nada do passado é avisado");
});

test("/add de processo sem publicação no DJEN: diz que ainda não há e que avisa a primeira", async () => {
  configurar();
  const t = telegramFalso([msg(1, DONO, "/add " + CNJ)], {});
  await c.processarAtualizacoes({ datajud: registroDatajud });
  const p = chrome.dados.processos[0];
  assert.equal(p.djenTotal, 0);
  assert.ok(p.djenSemeadoEm);
  assert.match(t.enviadas[t.enviadas.length - 1].texto, /Ainda sem publicação no DJEN\. O robô avisa a primeira que sair/);
});

test("/add com o DJEN fora do ar: o processo entra, a resposta diz que semeia na próxima consulta", async () => {
  configurar();
  const enviadas = [];
  let lidos = 0;
  instalarFetchFalso([
    { url: "comunicaapi", resposta: { status: 400 } },
    { url: "getUpdates", resposta: () => ({ json: { ok: true, result: lidos++ === 0 ? [msg(1, DONO, "/add " + CNJ)] : [] } }) },
    { url: "sendMessage", resposta: (url, op) => { enviadas.push(JSON.parse(op.body).text); return { json: { ok: true, result: {} } }; } }
  ]);
  await c.processarAtualizacoes({ datajud: registroDatajud });
  const p = chrome.dados.processos;
  assert.equal(p.length, 1);
  assert.equal(p[0].djenSemeadoEm, "");
  assert.equal(p[0].situacao, c.SITUACAO_AGUARDANDO);
  assert.equal(c.SITUACAO_AGUARDANDO, "aguardando primeira consulta");
  assert.match(enviadas[enviadas.length - 1], /O DJEN não respondeu agora/);
});

test("/add: número inválido, já acompanhado, tribunal sem índice, número possivelmente errado e teto", async () => {
  configurar();
  let t = telegramFalso([msg(1, DONO, "/add 0004321-40.2021.8.26.0101"), msg(2, DONO, "/add")]);
  await c.processarAtualizacoes({ datajud: registroDatajud });
  assert.match(t.enviadas[0].texto, /dígito verificador/);
  // /add sem número abre o passo a passo (o mesmo do botão Acompanhar um processo).
  assert.match(t.enviadas[1].texto, /Mande o número do processo/);
  assert.equal(chrome.dados.conversa.fluxo, "acompanhar");
  assert.equal(chrome.dados.processos, undefined);
  soltarFetchFalso();

  chrome.dados.processos = [{ digitos: CNJ_DIGITOS, apelido: "A", ativo: true }];
  t = telegramFalso([msg(3, DONO, "/add " + CNJ)]);
  await c.processarAtualizacoes({ datajud: registroDatajud });
  assert.match(t.enviadas[0].texto, /já está sendo acompanhado/);
  soltarFetchFalso();

  chrome.dados.processos = [];
  t = telegramFalso([msg(4, DONO, "/add " + CNJ)]);
  await c.processarAtualizacoes({ datajud: Object.assign({}, registroDatajud, { alias: () => null }) });
  // Tribunal sem índice no DataJud entra (1.1.0: o DJEN é a fonte principal), sem linha do tempo.
  assert.match(t.enviadas[0].texto, /Processo adicionado/);
  assert.match(t.enviadas[0].texto, /O DataJud não cobre este tribunal, então este processo fica sem linha do tempo\./);
  assert.doesNotMatch(t.enviadas[0].texto, /botão Linha do tempo/);
  assert.equal(chrome.dados.processos[0].situacao, c.SITUACAO_SEM_DATAJUD);
  assert.equal(chrome.dados.processos[0].tribunal, "");
  assert.ok(chrome.dados.processos[0].djenIncluidoEm, "data do cadastro, para a semeadura atrasada");
  soltarFetchFalso();
  chrome.dados.processos = [];

  // O DataJud não tem o processo e o DJEN não tem publicação dele: aviso de número possivelmente
  // errado, depois da confirmação, com o botão para desistir.
  t = telegramFalso([msg(5, DONO, "/add " + CNJ)], {});
  await c.processarAtualizacoes({
    datajud: registroDatajud, esperarConsultaDepois: true,
    consultarDepois: async (l) => ({ naoLocalizados: l })
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.match(t.enviadas[0].texto, /Processo adicionado/);
  const ultimaNao = t.enviadas[t.enviadas.length - 1];
  assert.match(ultimaNao.texto, /Confira o número do processo/);
  assert.match(ultimaNao.texto, /não tem registro deste processo, e o DJEN não tem publicação dele/);
  assert.match(ultimaNao.texto, /número digitado errado/);
  assert.ok(JSON.stringify(ultimaNao.botoes || ultimaNao).includes("p:remsim:" + CNJ_DIGITOS), JSON.stringify(ultimaNao));
  assert.equal(chrome.dados.processos.length, 1);
  soltarFetchFalso();

  // Com publicação no DJEN, o "não encontrado no DataJud" não vira aviso.
  chrome.dados.processos = [];
  t = telegramFalso([msg(6, DONO, "/add " + CNJ)], DJEN_DO_PROCESSO);
  await c.processarAtualizacoes({ datajud: registroDatajud, esperarConsultaDepois: true, consultarDepois: async () => ({ naoLocalizados: [] }) });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.enviadas.length, 1);
  soltarFetchFalso();

  chrome.dados.processos = Array.from({ length: 50 }, (_, i) => ({ digitos: String(i).padStart(20, "9"), ativo: true }));
  t = telegramFalso([msg(7, DONO, "/add " + CNJ)]);
  await c.processarAtualizacoes({ datajud: registroDatajud });
  assert.match(t.enviadas[0].texto, /limite/);
  assert.equal(chrome.dados.processos.length, 50);
});

test("/add reativa processo desligado, mantém o apelido e semeia de novo (a pausa não vira aviso)", async () => {
  configurar();
  chrome.dados.processos = [{ digitos: CNJ_DIGITOS, apelido: "Antigo", ativo: false, djenSemeadoEm: "2026-01-01T00:00:00.000Z" }];
  const t = telegramFalso([msg(1, DONO, "/add " + CNJ)], DJEN_DO_PROCESSO);
  await c.processarAtualizacoes({ datajud: registroDatajud });
  assert.equal(chrome.dados.processos.length, 1);
  assert.equal(chrome.dados.processos[0].ativo, true);
  assert.equal(chrome.dados.processos[0].apelido, "Antigo");
  assert.equal(chrome.dados.processos[0].djenSemeadoEm, "2026-12-17T15:00:00.000Z");
  assert.ok(chrome.dados.idsAvisados.includes("700000003"));
  assert.match(t.enviadas[t.enviadas.length - 1].texto, /Acompanhamento retomado/);
});

test("/remover por número e por apelido; /processos lista", async () => {
  configurar();
  chrome.dados.processos = [
    { digitos: CNJ_DIGITOS, apelido: "Aluguel loja", ativo: true, ultimaDescricao: "Remessa (código 123)" },
    { digitos: "50000000020218260100", apelido: "", ativo: true, situacao: c.SITUACAO_AGUARDANDO }
  ];
  let t = telegramFalso([msg(1, DONO, "/processos")]);
  await c.processarAtualizacoes();
  // /processos abre a tela com um botão por processo (apelido ou número formatado).
  assert.match(t.enviadas[0].texto, /Processos acompanhados<\/b> \(2 de 50\)/);
  const rotulos = t.enviadas[0].botoes.flat().map((b) => b.text);
  assert.ok(rotulos.includes("Aluguel loja"));
  assert.ok(rotulos.includes("5000000-00.2021.8.26.0100"));
  soltarFetchFalso();

  t = telegramFalso([msg(2, DONO, "/remover aluguel LOJA")]);
  await c.processarAtualizacoes();
  assert.equal(chrome.dados.processos.length, 1);
  assert.match(t.enviadas[0].texto, /Parei de acompanhar/);
  soltarFetchFalso();

  t = telegramFalso([msg(3, DONO, "/remover " + CNJ)]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /Não achei/);
});

test("número CNJ solto: pergunta se quer acompanhar, ou avisa que já está na lista", async () => {
  configurar();
  let t = telegramFalso([msg(1, DONO, "olha este " + CNJ)]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /Acompanhar o processo/);
  assert.deepEqual(t.enviadas[0].botoes[0].map((b) => b.callback_data), ["c:um:" + CNJ_DIGITOS, "c:nao"]);
  soltarFetchFalso();
  chrome.dados.processos = [{ digitos: CNJ_DIGITOS, ativo: true }];
  t = telegramFalso([msg(2, DONO, CNJ)]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /já está sendo acompanhado/);
});

test("OABs: incluir, repetir, teto de 3, listar e remover", async () => {
  configurar();
  const t = telegramFalso([
    msg(1, DONO, "/addoab 123456 SP"), msg(2, DONO, "/addoab 123456/sp"), msg(3, DONO, "/addoab 222222 RJ"),
    msg(4, DONO, "/addoab 333333 MG"), msg(5, DONO, "/addoab 444444 BA"), msg(6, DONO, "/oabs"),
    msg(7, DONO, "/removeroab 222222 RJ"), msg(8, DONO, "/removeroab 999 SP"), msg(9, DONO, "/addoab xx")
  ]);
  await c.processarAtualizacoes();
  const r = t.enviadas.map((e) => e.texto);
  assert.match(r[0], /incluída/);
  assert.match(r[1], /já está cadastrada/);
  assert.match(r[3], /incluída/);
  assert.match(r[4], /limite/);
  assert.match(r[5], /Minhas OABs/);
  assert.ok(t.enviadas[5].botoes.flat().some((b) => b.text === "123456/SP"));
  assert.match(r[6], /removida/);
  assert.match(r[7], /não está na sua lista/);
  assert.match(r[8], /Não entendi a OAB/);
  assert.deepEqual(chrome.dados.oabs.map((o) => o.oab + "/" + o.uf), ["123456/SP", "333333/MG"]);
});

test("/pausar e /retomar gravam a pausa; /retomar avisa a lacuna depois de muito tempo parado", async () => {
  configurar();
  chrome.dados.estado = { ultimaDjenOk: "2026-12-01T10:00:00.000Z" };
  const t = telegramFalso([msg(1, DONO, "/pausar"), msg(2, DONO, "/retomar")]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /resumo diário/);
  assert.equal(chrome.dados.config.pausado, false);
  assert.match(t.enviadas[1].texto, /desde 10\/12\/2026/);
  assert.match(t.enviadas[1].texto, /01\/12\/2026 a 09\/12\/2026/);
});

test("/status junta o retrato atual e as publicações de hoje", async () => {
  configurar({ horaResumo: 9 });
  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  chrome.dados.publicacoes = [{ id: "1", avisadoEm: "2026-12-17T13:00:00.000Z" }, { id: "2", avisadoEm: "2026-12-16T13:00:00.000Z" }];
  chrome.dados.estado = { djen: { em: "2026-12-17T14:00:00.000Z", ok: true, novas: 1 } };
  const t = telegramFalso([msg(1, DONO, "/status")]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /987654\/SP/);
  assert.match(t.enviadas[0].texto, /1 publicação nova avisada/);
  assert.match(t.enviadas[0].texto, /às 9h/);
});

test("/agora usa a consulta imediata, respeita pausa e falta de OAB", async () => {
  configurar();
  let t = telegramFalso([msg(1, DONO, "/agora")]);
  await c.processarAtualizacoes();
  assert.match(t.enviadas[0].texto, /Não há nenhuma OAB ativa/);
  soltarFetchFalso();

  chrome.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  let chamadas = 0;
  t = telegramFalso([msg(2, DONO, "/agora")]);
  await c.processarAtualizacoes({ consultarAgora: async () => { chamadas++; return { ok: true, novas: 2, pendentes: 0 }; } });
  assert.equal(chamadas, 1);
  assert.match(t.enviadas[0].texto, /Consultando o DJEN agora/);
  assert.match(t.enviadas[1].texto, /2 publicações novas enviadas/);
  soltarFetchFalso();

  chrome.dados.config.pausado = true;
  t = telegramFalso([msg(3, DONO, "/agora")]);
  await c.processarAtualizacoes({ consultarAgora: async () => { chamadas++; return {}; } });
  assert.equal(chamadas, 1, "pausado não consulta");
  assert.match(t.enviadas[0].texto, /pausado/);
  soltarFetchFalso();

  chrome.dados.config.pausado = false;
  t = telegramFalso([msg(4, DONO, "/agora")]);
  await c.processarAtualizacoes({ consultarAgora: async () => ({ ok: false, erro: "HTTP 403" }) });
  assert.match(t.enviadas[1].texto, /não funcionou por completo \(HTTP 403\)/);
});

test("comando de outro bot em grupo é ignorado; comando desconhecido e texto livre respondem", async () => {
  configurar();
  const t = telegramFalso([msg(1, DONO, "/status@outro_bot"), msg(2, DONO, "/xyz"), msg(3, DONO, "bom dia"), msg(4, DONO, "/help")]);
  await c.processarAtualizacoes();
  assert.equal(t.enviadas.length, 3);
  assert.match(t.enviadas[0].texto, /\/xyz/);
  assert.match(t.enviadas[1].texto, /O que você quer fazer\?/, "texto solto abre o menu");
  assert.match(t.enviadas[2].texto, /Como usar o Robô DJEN/);
});

test("erro dentro de um comando vira mensagem curta e não derruba a rodada", async () => {
  configurar();
  const t = telegramFalso([msg(1, DONO, "/add " + CNJ), msg(2, DONO, "/ajuda")]);
  const dj = Object.assign({}, registroDatajud, { alias: () => { throw new Error("quebrou"); } });
  const r = await c.processarAtualizacoes({ datajud: dj });
  assert.equal(r.ok, true);
  assert.match(t.enviadas[0].texto, /Não consegui concluir esse pedido/);
  assert.match(t.enviadas[1].texto, /Como usar o Robô DJEN/);
  assert.ok(chrome.dados.registro.some((x) => x.resultado === "erro"));
  assert.ok(!JSON.stringify(chrome.dados.registro).includes(TOKEN));
});

test("falha na leitura do Telegram é anotada sem o token e devolvida", async () => {
  configurar();
  instalarFetchFalso([{ url: "getUpdates", resposta: { status: 502, texto: "bad gateway" } }]);
  const r = await c.processarAtualizacoes();
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(chrome.dados.registro).includes(TOKEN));
});
