import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import * as notificar from "../extensao/lib/notificar.js";
import { ajustes as ajustesTelegram } from "../extensao/lib/telegram.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";
const AGORA = "2026-12-17T10:00:00-03:00"; // quinta-feira
const ajustesOriginais = Object.assign({}, rotinas.ajustes);

beforeEach(() => {
  chromeFalso.limpar();
  fixarAgora(AGORA);
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, escutaMaxMs: 0 });
});
afterEach(() => { soltarFetchFalso(); soltarAgora(); });

const iso = (s) => new Date(s).toISOString();

async function preparar(extra) {
  await armazem.gravar("config", Object.assign({
    token: TOKEN, chatId: 111, telegramAtivo: true, notificacoesNavegador: true,
    configurado: true, configuradoEm: iso("2026-12-01T09:00:00-03:00"), pausado: false, horaResumo: 8, escutaContinua: false
  }, extra || {}));
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
}

/** Resposta do DJEN com as 2 primeiras publicações da fixture (ids 900000001 e 900000002). */
function djenCom(n) {
  const base = fixtureJson("djen_amostra.json");
  const itens = base.items.slice(0, n);
  return { status: 200, json: { status: "success", message: "ok", count: itens.length, items: itens } };
}

function regrasBase(respostaDjen, extras) {
  return [
    { url: "comunicaapi.pje.jus.br/api/v1/comunicacao?", resposta: respostaDjen },
    { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } },
    { url: /api\.telegram\.org\/bot[^/]+\/getUpdates/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ].concat(extras || []);
}

const enviosTelegram = (f) => f.chamadas.filter((c) => /sendMessage/.test(c.url));
const consultasDjen = (f) => f.chamadas.filter((c) => /comunicacao\?/.test(c.url));

// ---------------------------------------------------------------------------
// Fluxo do DJEN
// ---------------------------------------------------------------------------

test("duas publicações novas: avisa no Telegram e no navegador, registra e guarda o estado", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true);
  assert.equal(r.novas, 2);
  assert.equal(enviosTelegram(f).length, 2);
  assert.equal(chromeFalso.notificacoes.length, 2);
  assert.ok(chromeFalso.notificacoes.some((n) => /^Nova intimação: TJSP$/.test(n.opcoes.title)));
  assert.ok(chromeFalso.notificacoes.every((n) => n.id.startsWith("pub-") && n.opcoes.type === "basic"));
  const botoes = enviosTelegram(f)[0].json.reply_markup.inline_keyboard;
  assert.ok(botoes.flat().length >= 1);
  const pubs = await armazem.ler("publicacoes");
  assert.equal(pubs.length, 2);
  assert.deepEqual([...(await armazem.idsAvisados())].sort(), ["900000001", "900000002"]);
  const e = await armazem.ler("estado");
  assert.equal(e.djen.ok, true);
  assert.equal(e.djen.novas, 2);
  assert.equal(e.ultimaDjenOk, iso(AGORA));
  assert.equal(e.execucaoEmCurso, undefined, "a trava deve ser solta");
  assert.ok(!JSON.stringify(await armazem.ler("registro")).includes(TOKEN));
});

test("segunda execução não repete as publicações já avisadas", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  await rotinas.rotinaDjen();
  const r2 = await rotinas.rotinaDjen({ forcar: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.novas, 0);
  assert.equal(enviosTelegram(f).length, 2);
  assert.equal(chromeFalso.notificacoes.length, 2);
  assert.equal((await armazem.ler("publicacoes")).length, 2);
  // Sem forçar, a janela das 7h já foi consultada: nem chama o DJEN.
  const antes = consultasDjen(f).length;
  const r3 = await rotinas.rotinaDjen();
  assert.equal(r3.pulou, true);
  assert.equal(consultasDjen(f).length, antes);
});

test("falha do DJEN: sem aviso na hora, nova tentativa a cada 30 min (1.1.1)", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase({ status: 403, texto: "Forbidden" }));
  const r1 = await rotinas.rotinaDjen();
  assert.equal(r1.ok, false);
  assert.match(r1.erro, /recusou/);
  assert.equal(enviosTelegram(f).length, 0, "nenhuma mensagem de falha");
  assert.equal(chromeFalso.notificacoes.filter((n) => n.id === "falha-djen").length, 0);
  const e = await armazem.ler("estado");
  assert.equal(e.djen.ok, false);
  assert.equal(e.ultimaDjenOk, undefined);
  assert.equal(e.djenSemContatoDesde, iso(AGORA));
  assert.deepEqual(e.djenDia, { dia: "2026-12-17", tentativas: 1, primeira: iso(AGORA), ultima: iso(AGORA), sucesso: "", erro: e.djen.erro, avisoEm: "" });
  // O aviso do fim do dia fica marcado para as 20h30.
  assert.equal(chromeFalso.alarmes.get("djen-aviso-dia").when, Date.parse("2026-12-17T20:30:00-03:00"));

  // 30 min depois, de novo falhando: tenta, e continua sem mensagem.
  fixarAgora("2026-12-17T10:30:00-03:00");
  const r2 = await rotinas.rotinaDjen();
  assert.equal(r2.ok, false);
  assert.equal(consultasDjen(f).length, 2);
  fixarAgora("2026-12-17T16:01:00-03:00");
  await rotinas.rotinaDjen();
  assert.equal(enviosTelegram(f).length, 0);
  assert.equal((await armazem.ler("estado")).djenDia.tentativas, 3);
  assert.ok(!JSON.stringify(await armazem.ler("registro")).includes(TOKEN));
});

test("quando volta a funcionar depois da falha, avisa as publicações e fecha o estado", async () => {
  await preparar();
  let chamada = 0;
  const f = instalarFetchFalso(regrasBase(() => (++chamada === 1 ? { status: 403, texto: "x" } : djenCom(1))));
  await rotinas.rotinaDjen();
  fixarAgora("2026-12-17T10:30:00-03:00");
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true);
  assert.equal(r.novas, 1);
  assert.equal((await armazem.ler("estado")).djen.ok, true);
  assert.equal(enviosTelegram(f).filter((c) => /Intima/.test(c.json.text)).length >= 1, true);
});

test("recuperação depois de navegador fechado: busca desde a última consulta bem-sucedida", async () => {
  await preparar();
  await armazem.gravar("estado", { ultimaDjenOk: iso("2026-12-07T19:05:00-03:00"), djen: { em: iso("2026-12-07T19:05:00-03:00"), ok: true, novas: 0 } });
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  const r = await rotinas.despachar("djen-startup");
  assert.equal(r.ok, true);
  assert.equal(r.novas, 2);
  assert.equal(r.lacuna, null);
  assert.match(consultasDjen(f)[0].url, /dataDisponibilizacaoInicio=2026-12-07/);
  assert.match(consultasDjen(f)[0].url, /dataDisponibilizacaoFim=2026-12-17/);
});

test("recuperação: pausa acima de 30 dias avisa o período que ficou fora", async () => {
  await preparar();
  await armazem.gravar("estado", { ultimaDjenOk: iso("2026-10-01T10:00:00-03:00") });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true);
  assert.deepEqual(r.lacuna, { de: "2026-10-01", ate: "2026-11-16" });
  assert.match(consultasDjen(f)[0].url, /dataDisponibilizacaoInicio=2026-11-17/);
  assert.ok(enviosTelegram(f).some((c) => /Período sem consulta/.test(c.json.text)));
});

test("onStartup agenda a consulta de recuperação em 1 minuto e completa os alarmes", async () => {
  await rotinas.agendarRecuperacao();
  assert.deepEqual(chromeFalso.alarmes.get("djen-startup"), { delayInMinutes: 1 });
  for (const nome of ["comandos", "djen", "datajud", "resumo"]) assert.ok(chromeFalso.alarmes.has(nome), nome);
});

test("instalarAlarmes cria os quatro alarmes com os períodos do contrato", async () => {
  await rotinas.instalarAlarmes();
  assert.equal(chromeFalso.alarmes.get("comandos").periodInMinutes, 0.5);
  assert.equal(chromeFalso.alarmes.get("djen").periodInMinutes, 30);
  assert.equal(chromeFalso.alarmes.get("datajud").periodInMinutes, 60);
  assert.equal(chromeFalso.alarmes.get("resumo").periodInMinutes, 30);
});

test("decisão da janela: 07h, 13h e 19h, e recuperação de 12 h", () => {
  const d = (ultimaDjenOk, agoraIso) => rotinas.deveConsultarDjen({ ultimaDjenOk: iso(ultimaDjenOk), djen: { ok: true } }, new Date(agoraIso)).rodar;
  assert.equal(d("2026-12-17T07:05:00-03:00", "2026-12-17T12:59:00-03:00"), false);
  assert.equal(d("2026-12-17T07:05:00-03:00", "2026-12-17T13:00:00-03:00"), true);
  assert.equal(d("2026-12-17T13:05:00-03:00", "2026-12-17T18:59:00-03:00"), false);
  assert.equal(d("2026-12-17T13:05:00-03:00", "2026-12-17T19:00:00-03:00"), true);
  assert.equal(d("2026-12-17T19:05:00-03:00", "2026-12-18T06:30:00-03:00"), false);
  assert.equal(d("2026-12-17T19:05:00-03:00", "2026-12-18T07:00:00-03:00"), true);
  assert.equal(d("2026-12-17T18:50:00-03:00", "2026-12-17T20:00:00-03:00"), true, "ainda não consultou a janela das 19h");
  assert.equal(rotinas.deveConsultarDjen({}, new Date(AGORA)).rodar, true);
  assert.equal(rotinas.deveConsultarDjen({ ultimaDjenOk: iso("2026-12-17T07:05:00-03:00"), djen: { ok: true, pendentes: 3 } }, new Date("2026-12-17T08:00:00-03:00")).rodar, true);
});

test("sem OAB ativa não consulta nem alerta", async () => {
  await preparar();
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: false }]);
  const f = instalarFetchFalso(regrasBase(djenCom(1)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.pulou, true);
  assert.equal(f.chamadas.length, 0);
});

test("sem Telegram: só notificação do navegador, e a publicação fica registrada", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "" });
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.novas, 2);
  assert.equal(enviosTelegram(f).length, 0);
  assert.equal(chromeFalso.notificacoes.length, 2);
});

test("Telegram recusa o envio: a publicação segue pendente, aparece uma vez no navegador e no painel, e o alerta diz o que houve", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase(djenCom(2)).map((r) => (/sendMessage/.test(String(r.url)) ? { url: r.url, resposta: { status: 400, json: { ok: false, description: "Bad Request: chat not found" } } } : r)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, false);
  assert.equal(r.novas, 0);
  assert.equal(r.pendentes, 2);
  assert.equal((await armazem.ler("publicacoes")).length, 0);
  // As duas publicações aparecem no navegador, com a ressalva, mesmo sem chegar ao Telegram.
  const pubsNav = () => chromeFalso.notificacoes.filter((n) => n.id.startsWith("pub-"));
  assert.equal(pubsNav().length, 2);
  assert.ok(pubsNav().every((n) => /Não chegou ao Telegram/.test(n.opcoes.message)));
  const e = await armazem.ler("estado");
  assert.equal(e.djen.ok, true, "o DJEN respondeu: a consulta não falhou");
  assert.match(e.djen.falhaEnvio, /não encontrou a sua conversa com o bot/);
  assert.ok(!/chat not found/.test(e.djen.falhaEnvio.split("(")[0]));
  assert.equal(e.djenPendentes.length, 2);
  // O alerta separa os casos: não fala em falha na consulta ao DJEN.
  const alerta = chromeFalso.notificacoes.find((n) => n.id === "falha-envio");
  assert.ok(alerta);
  assert.match(alerta.opcoes.title, /DJEN foi consultado/);
  assert.equal(chromeFalso.notificacoes.filter((n) => n.id === "falha-djen").length, 0);

  // Nova tentativa meia hora depois, o Telegram ainda recusando: nada se repete no navegador.
  fixarAgora("2026-12-17T10:30:00-03:00");
  const r2 = await rotinas.rotinaDjen();
  assert.equal(r2.pendentes, 2);
  assert.equal(pubsNav().length, 2);

  // O Telegram volta: as duas saem no Telegram, sem nova notificação do navegador, e o painel esvazia.
  instalarFetchFalso(regrasBase(djenCom(2)));
  fixarAgora("2026-12-17T11:00:00-03:00");
  const r3 = await rotinas.rotinaDjen();
  assert.equal(r3.ok, true);
  assert.equal(r3.novas, 2);
  assert.equal(pubsNav().length, 2);
  const e3 = await armazem.ler("estado");
  assert.equal(e3.djen.falhaEnvio, "");
  assert.deepEqual(e3.djenPendentes, []);
  assert.ok(f.chamadas.length > 0);
});

test("com notificações do navegador desligadas, só o Telegram avisa", async () => {
  await preparar({ notificacoesNavegador: false });
  instalarFetchFalso(regrasBase(djenCom(1)));
  await rotinas.rotinaDjen();
  assert.equal(chromeFalso.notificacoes.length, 0);
});

// ---------------------------------------------------------------------------
// Trava e keepalive
// ---------------------------------------------------------------------------

test("trava de 5 min: execução em curso impede a segunda; trava vencida é ignorada", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase(djenCom(1)));
  await armazem.gravar("estado", { execucaoEmCurso: { rotina: "djen", desde: iso("2026-12-17T09:57:00-03:00") } });
  const r1 = await rotinas.rotinaDjen();
  assert.equal(r1.pulou, true);
  assert.equal(r1.motivo, "ocupada");
  assert.equal(f.chamadas.length, 0);
  const manual = await rotinas.consultarAgora();
  assert.equal(manual.ocupada, true);

  await armazem.gravar("estado", { execucaoEmCurso: { rotina: "djen", desde: iso("2026-12-17T09:50:00-03:00") } });
  const r2 = await rotinas.rotinaDjen();
  assert.equal(r2.ok, true);
  assert.equal(r2.novas, 1);
  assert.equal((await armazem.ler("estado")).execucaoEmCurso, undefined);
});

test("keepalive: operação longa chama runtime.getPlatformInfo a cada intervalo", async () => {
  await preparar();
  rotinas.ajustes.keepaliveMs = 10;
  instalarFetchFalso(regrasBase(async () => { await new Promise((r) => setTimeout(r, 120)); return djenCom(1); }));
  await rotinas.rotinaDjen();
  assert.ok(chromeFalso.contadores.getPlatformInfo >= 3, "chamadas: " + chromeFalso.contadores.getPlatformInfo);
  const parou = chromeFalso.contadores.getPlatformInfo;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(chromeFalso.contadores.getPlatformInfo, parou, "o keepalive para ao fim da rotina");
});

// ---------------------------------------------------------------------------
// Pausa
// ---------------------------------------------------------------------------

test("pausado: nada é consultado nem enviado, mas os comandos seguem atendidos", async () => {
  await preparar({ pausado: true });
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  assert.equal((await rotinas.rotinaDjen()).motivo, "pausado");
  assert.equal((await rotinas.rotinaDjen({ forcar: true })).motivo, "pausado");
  assert.equal((await rotinas.rotinaDatajud()).motivo, "pausado");
  assert.equal((await rotinas.rotinaResumo({ forcar: true })).motivo, "pausado");
  assert.equal((await rotinas.consultarAgora()).pausado, true);
  assert.equal(f.chamadas.length, 0);
  assert.equal(chromeFalso.notificacoes.length, 0);
  // Comandos: lê o Telegram para atender /retomar.
  const rc = await rotinas.rotinaComandos();
  assert.equal(rc.ok, true);
  assert.ok(f.chamadas.some((c) => /getUpdates/.test(c.url)));
});

test("/pausar e /retomar pelo Telegram mudam a pausa e a rotina obedece", async () => {
  await preparar();
  const atualizacoes = (texto, id) => ({ status: 200, json: { ok: true, result: [{ update_id: id, message: { message_id: id, chat: { id: 111, type: "private" }, from: { first_name: "Ana" }, text: texto } }] } });
  let n = 0;
  const f = instalarFetchFalso([
    { url: /getUpdates/, resposta: () => (++n === 1 ? atualizacoes("/pausar", 10) : atualizacoes("/retomar", 11)) },
    { url: /sendMessage/, resposta: { status: 200, json: { ok: true, result: {} } } },
    { url: "comunicaapi.pje.jus.br", resposta: djenCom(1) }
  ]);
  await rotinas.rotinaComandos();
  assert.equal((await armazem.ler("config")).pausado, true);
  assert.equal((await rotinas.rotinaDjen()).motivo, "pausado");
  await rotinas.rotinaComandos();
  assert.equal((await armazem.ler("config")).pausado, false);
  assert.equal((await rotinas.rotinaDjen()).novas, 1);
  assert.ok(enviosTelegram(f).length >= 3);
});

// ---------------------------------------------------------------------------
// Resumo diário
// ---------------------------------------------------------------------------

test("resumo: antes da hora não envia; depois envia uma vez por dia", async () => {
  await preparar({ horaResumo: 9 });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  fixarAgora("2026-12-17T08:30:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).motivo, "antes da hora do resumo");
  assert.equal(enviosTelegram(f).length, 0);

  fixarAgora("2026-12-17T09:05:00-03:00");
  const r = await rotinas.rotinaResumo();
  assert.equal(r.ok, true);
  assert.equal(enviosTelegram(f).length, 1);
  assert.match(enviosTelegram(f)[0].json.text, /Resumo de 17\/12\/2026/);
  assert.equal((await armazem.ler("estado")).resumoEnviadoEm, "2026-12-17");
  assert.equal(chromeFalso.notificacoes.filter((n) => n.id === "resumo-diario").length, 1);

  fixarAgora("2026-12-17T09:35:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).motivo, "resumo de hoje já enviado");
  assert.equal(enviosTelegram(f).length, 1);

  // No dia seguinte, sai de novo.
  fixarAgora("2026-12-18T09:05:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).ok, true);
  assert.equal(enviosTelegram(f).length, 2);
});

test("resumo: navegador aberto depois da hora envia na primeira oportunidade, até as 23h59", async () => {
  await preparar({ horaResumo: 8 });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  fixarAgora("2026-12-17T23:50:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).ok, true);
  assert.equal(enviosTelegram(f).length, 1);
});

test("resumo: não sai resumo anterior à configuração nem no dia dela, se configurada depois da hora", async () => {
  await preparar({ horaResumo: 8, configuradoEm: iso("2026-12-17T14:00:00-03:00") });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  fixarAgora("2026-12-17T14:30:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).motivo, "configurado depois da hora do resumo");
  assert.equal(enviosTelegram(f).length, 0);
  // Configuração datada no futuro em relação ao relógio: o dia do resumo é anterior a ela.
  await armazem.atualizar("config", (c) => { c.configuradoEm = iso("2026-12-18T08:00:00-03:00"); });
  assert.equal((await rotinas.rotinaResumo()).motivo, "resumo anterior à configuração");
  // Configurada antes da hora do dia: o resumo desse dia sai.
  await armazem.atualizar("config", (c) => { c.configuradoEm = iso("2026-12-17T07:00:00-03:00"); });
  assert.equal((await rotinas.rotinaResumo()).ok, true);
  assert.equal(enviosTelegram(f).length, 1);
  // Dia seguinte à configuração: sai normalmente.
  fixarAgora("2026-12-18T08:05:00-03:00");
  assert.equal((await rotinas.rotinaResumo()).ok, true);
});

test("resumo traz as publicações de hoje e registra a falha do DJEN", async () => {
  await preparar({ horaResumo: 8 });
  const f = instalarFetchFalso(regrasBase(djenCom(2)));
  fixarAgora("2026-12-17T07:10:00-03:00");
  await rotinas.rotinaDjen();
  fixarAgora("2026-12-17T08:10:00-03:00");
  await rotinas.rotinaResumo();
  const textos = enviosTelegram(f).map((c) => c.json.text);
  assert.match(textos[textos.length - 1], /2 publicações novas avisadas/);

  await armazem.atualizar("estado", (e) => { e.djen = { em: iso("2026-12-18T07:00:00-03:00"), ok: false, novas: 0, erro: "x" }; delete e.resumoEnviadoEm; });
  fixarAgora("2026-12-18T08:10:00-03:00");
  await rotinas.rotinaResumo();
  const ultimos = enviosTelegram(f).map((c) => c.json.text);
  const t = ultimos[ultimos.length - 1];
  assert.match(t, /DJEN: sem resposta nas tentativas de hoje até agora \(última tentativa às 07h00\); o robô continua tentando e busca o período quando o DJEN voltar\./);
  assert.match(t, /Última consulta bem-sucedida em 17\/12\/2026 às 07h10\./);
  assert.doesNotMatch(t, /FALHOU|falhou/);
});

test("resumo sem Telegram sai como notificação curta do navegador", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "" });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  fixarAgora("2026-12-17T08:10:00-03:00");
  await rotinas.rotinaResumo();
  assert.equal(enviosTelegram(f).length, 0);
  const n = chromeFalso.notificacoes.find((x) => x.id === "resumo-diario");
  assert.ok(n);
  assert.match(n.opcoes.message, /Nenhuma publicação nova hoje/);
});

// ---------------------------------------------------------------------------
// DataJud
// ---------------------------------------------------------------------------

const P1 = "00043214020218260100";
const P2 = "00123452920198190001";
const processo = (digitos, extra) => Object.assign({
  digitos, apelido: "", ativo: true, tribunal: "", ultimaVista: "", ultimaDescricao: "",
  ultimaCarga: "", ultimaConsulta: "", situacao: ""
}, extra || {});

function regrasDatajud(resposta) {
  return regrasBase(djenCom(0), [{ url: /api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9]+\/_search/, resposta }]);
}

test("DataJud: ciclo diário com base na primeira consulta, sem avisar o passado, e uma vez por dia", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  await armazem.gravar("processos", [processo(P1, { apelido: "Caso A" }), processo(P2)]);
  const f = instalarFetchFalso(regrasDatajud({ status: 200, json: fixtureJson("datajud_amostra.json") }));
  const r = await rotinas.rotinaDatajud();
  assert.equal(r.ok, true);
  assert.equal(r.consultados, 2);
  const lista = await armazem.ler("processos");
  assert.ok(lista[0].ultimaVista);
  assert.ok(lista[0].ultimaDescricao);
  assert.equal(lista[0].situacao, "OK");
  assert.equal(lista[0].tribunal, "TJSP");
  assert.equal(enviosTelegram(f).length, 0, "primeira consulta só grava a base");
  const e = await armazem.ler("estado");
  assert.equal(e.datajud.cicloDia, "2026-12-17");
  assert.equal(e.datajud.cursor, null);
  assert.equal(e.datajud.consultados, 2);

  const antes = f.chamadas.length;
  fixarAgora("2026-12-17T14:00:00-03:00");
  const r2 = await rotinas.rotinaDatajud();
  assert.equal(r2.pulou, true);
  assert.equal(f.chamadas.length, antes);

  fixarAgora("2026-12-18T04:00:00-03:00");
  assert.equal((await rotinas.rotinaDatajud()).ok, true);
  assert.ok(f.chamadas.length > antes);
});

test("DataJud: movimento novo não é avisado (1.1.0); a base avança e a contagem fica para o /situacao", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  await armazem.gravar("processos", [processo(P1, { apelido: "Caso A", ultimaVista: "2020-01-01T00:00:00.000Z" })]);
  const f = instalarFetchFalso(regrasDatajud({ status: 200, json: fixtureJson("datajud_amostra.json") }));
  const r = await rotinas.rotinaDatajud();
  assert.equal(r.ok, true);
  assert.equal(enviosTelegram(f).length, 0);
  assert.ok(!chromeFalso.notificacoes.some((n) => n.id === "proc-" + P1));
  assert.equal((await armazem.ler("estado")).datajud.comNovidade, 1);
  assert.notEqual((await armazem.ler("processos"))[0].ultimaVista, "2020-01-01T00:00:00.000Z");
  // Nova rodada forçada: nada novo.
  await rotinas.rotinaDatajud({ forcar: true });
  assert.equal(enviosTelegram(f).length, 0);
  assert.equal((await armazem.ler("estado")).datajud.comNovidade, 0);
});

test("DataJud: orçamento de tempo para o disparo e continua do cursor no seguinte", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  await armazem.gravar("processos", [processo(P1), processo(P2)]);
  let chamadas = 0;
  instalarFetchFalso(regrasDatajud(() => {
    chamadas++;
    rotinas.ajustes.orcamentoDatajudMs = -1; // estoura o orçamento depois da primeira consulta
    return { status: 200, json: fixtureJson("datajud_amostra.json") };
  }));
  const r1 = await rotinas.rotinaDatajud();
  assert.equal(r1.parou, "tempo");
  assert.equal(chamadas, 1);
  let e = await armazem.ler("estado");
  assert.equal(e.datajud.cursor, P2);
  assert.notEqual(e.datajud.cicloDia, "2026-12-17", "o ciclo ainda não fechou");

  rotinas.ajustes.orcamentoDatajudMs = ajustesOriginais.orcamentoDatajudMs;
  fixarAgora("2026-12-17T11:00:00-03:00");
  const r2 = await rotinas.rotinaDatajud();
  assert.equal(r2.ok, true);
  assert.equal(chamadas, 2, "só o processo que faltava");
  e = await armazem.ler("estado");
  assert.equal(e.datajud.cursor, null);
  assert.equal(e.datajud.cicloDia, "2026-12-17");
  assert.equal(e.datajud.consultados, 2);
});

test("DataJud: falha não gera alerta e fica na situação do processo; falhas seguidas param o ciclo", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  // Números só para o teste de ciclo (a consulta não valida o dígito verificador).
  const quatro = [0, 1, 2, 3].map((i) => processo("0004321402021826010" + i));
  await armazem.gravar("processos", quatro);
  const f = instalarFetchFalso(regrasDatajud({ status: 504, texto: "Gateway Timeout" }));
  const r = await rotinas.rotinaDatajud();
  assert.equal(r.ok, false);
  assert.equal(r.falhas, 3);
  assert.equal(r.parou, "falhas");
  assert.equal(enviosTelegram(f).length, 0, "falha do DataJud não alerta");
  assert.equal(chromeFalso.notificacoes.length, 0);
  const lista = await armazem.ler("processos");
  assert.match(lista[0].situacao, /não respondeu/);
  assert.equal((await armazem.ler("estado")).datajud.cursor, quatro[3].digitos);
});

// ---------------------------------------------------------------------------
// Processos, mensagens do painel e notificação
// ---------------------------------------------------------------------------

test("adicionarProcesso valida o número, respeita o teto, grava a base e não avisa o passado", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  const f = instalarFetchFalso(regrasDatajud({ status: 200, json: fixtureJson("datajud_amostra.json") }));
  assert.equal((await rotinas.adicionarProcesso("1234567")).ok, false);
  assert.equal((await rotinas.adicionarProcesso("0004321-40.2021.8.26.0101")).ok, false, "dígito verificador");
  const ok = await rotinas.adicionarProcesso("0004321-40.2021.8.26.0100", "  Caso <b>A</b> ");
  assert.equal(ok.ok, true);
  assert.equal(ok.processo.apelido, "Caso b A /b");
  assert.ok(ok.processo.djenSemeadoEm, "DJEN consultado e semeado antes da resposta");
  assert.deepEqual(ok.djen, { ok: true, total: 0, ultima: null });
  assert.match(ok.mensagem, /Processo incluído\. Ainda sem publicação no DJEN/);
  // O DataJud vem depois, em segundo plano, e grava a base sem avisar.
  await ok.consultaDatajud;
  assert.ok((await armazem.ler("processos"))[0].ultimaVista);
  assert.equal(enviosTelegram(f).length, 0);
  assert.equal((await rotinas.adicionarProcesso(P1)).jaExistia, true);
  assert.equal((await armazem.ler("processos")).length, 1);

  await armazem.gravar("processos", Array.from({ length: 50 }, (_, i) => processo(String(i).padStart(20, "9"))));
  const cheio = await rotinas.adicionarProcesso("0012345-29.2019.8.19.0001");
  assert.equal(cheio.ok, false);
  assert.match(cheio.erro, /50/);
});

test("adicionarProcesso com o DataJud fora do ar grava como aguardando a primeira consulta", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  instalarFetchFalso(regrasDatajud({ status: 504, texto: "x" }));
  const r = await rotinas.adicionarProcesso(P1, "Caso");
  assert.equal(r.ok, true);
  await r.consultaDatajud;
  const p = (await armazem.ler("processos"))[0];
  assert.match(p.situacao, /^Aguardando primeira consulta/);
  assert.equal(p.ultimaVista, "");
  assert.equal(p.ativo, true);
});

test("removerProcesso", async () => {
  await armazem.gravar("processos", [processo(P1), processo(P2)]);
  assert.deepEqual(await rotinas.removerProcesso("0004321-40.2021.8.26.0100"), { ok: true, removido: true, mensagem: "Processo removido da lista." });
  assert.equal((await armazem.ler("processos")).length, 1);
  assert.equal((await rotinas.removerProcesso(P1)).removido, false);
});

test("tratarMensagem: estado não expõe token, chave nem código de conexão", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789", codigoConexao: "abc123" });
  const r = await rotinas.tratarMensagem({ tipo: "estado" });
  assert.equal(r.ok, true);
  assert.equal(r.configurado, true);
  assert.equal(r.config.temToken, true);
  const texto = JSON.stringify(r);
  assert.ok(!texto.includes(TOKEN));
  assert.ok(!texto.includes("ChaveSintetica"));
  assert.ok(!texto.includes("abc123"));
});

test("tratarMensagem despacha consultarAgora, adicionarProcesso, removerProcesso e rejeita o desconhecido", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  instalarFetchFalso(regrasDatajud({ status: 200, json: fixtureJson("datajud_amostra.json") }));
  const a = await rotinas.tratarMensagem({ tipo: "consultarAgora" });
  assert.equal(a.ok, true);
  const add = await rotinas.tratarMensagem({ tipo: "adicionarProcesso", cnj: "0004321-40.2021.8.26.0100", apelido: "A" });
  assert.equal(add.ok, true);
  const rem = await rotinas.tratarMensagem({ tipo: "removerProcesso", cnj: P1 });
  assert.equal(rem.removido, true);
  assert.equal((await rotinas.tratarMensagem({ tipo: "xyz" })).ok, false);
  assert.equal((await rotinas.tratarMensagem(null)).ok, false);
});

test("consultarAgora sem configuração devolve erro claro", async () => {
  const r = await rotinas.consultarAgora();
  assert.equal(r.ok, false);
  assert.match(r.erro, /configurado/);
});

test("clique na notificação abre a certidão da publicação; outras abrem o DJEN", async () => {
  await preparar();
  instalarFetchFalso(regrasBase(djenCom(1)));
  await rotinas.rotinaDjen();
  const pub = (await armazem.ler("publicacoes"))[0];
  const url = await notificar.abrirDaNotificacao("pub-" + pub.id);
  assert.equal(url, pub.linkCertidao);
  assert.equal(chromeFalso.abas.at(-1).url, pub.linkCertidao);
  assert.equal(await notificar.abrirDaNotificacao("falha-djen"), notificar.URL_DJEN);
});

test("despachar ignora alarme desconhecido e roteia os conhecidos", async () => {
  assert.equal((await rotinas.despachar("qualquer")).pulou, true);
  assert.equal((await rotinas.despachar("djen")).motivo, "não configurado");
  assert.equal((await rotinas.despachar("datajud")).motivo, "não configurado");
  assert.equal((await rotinas.despachar("resumo")).motivo, "não configurado");
  assert.equal((await rotinas.despachar("comandos")).motivo, "sem Telegram");
});

// ---------------------------------------------------------------------------
// Correções da revisão de Manifest V3 e de produto
// ---------------------------------------------------------------------------

/** DJEN falso que respeita a data inicial e a paginação (100 por página). itens: crus, da API. */
function djenComFiltro(itens) {
  return (url) => {
    const u = new URL(url);
    const ini = u.searchParams.get("dataDisponibilizacaoInicio");
    const pagina = Number(u.searchParams.get("pagina")) || 1;
    const porPagina = Number(u.searchParams.get("itensPorPagina")) || 100;
    const filtrados = itens.filter((it) => it.data_disponibilizacao >= ini);
    const lote = filtrados.slice((pagina - 1) * porPagina, pagina * porPagina);
    return { status: 200, json: { status: "success", message: "ok", count: filtrados.length, items: lote } };
  };
}

/** n publicações sintéticas, uma por dia para trás a partir de ateDia (ids 800000000 + i). */
function publicacoesEspalhadas(n, ateDia, porDia) {
  const modelo = fixtureJson("djen_amostra.json").items[0];
  const base = Date.parse(ateDia + "T12:00:00Z");
  return Array.from({ length: n }, (_, i) => {
    const dia = new Date(base - Math.floor(i / porDia) * 86400000).toISOString().slice(0, 10);
    return Object.assign({}, modelo, { id: 800000000 + i, hash: "hashSintetico" + String(i).padStart(19, "0"), data_disponibilizacao: dia, datadisponibilizacao: "" });
  });
}

test("alarmes simultâneos: comandos com getUpdates lento não bloqueia DJEN, resumo nem DataJud", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  await armazem.gravar("processos", [processo(P1)]);
  const getUpdatesLento = async () => { await new Promise((r) => setTimeout(r, 200)); return { status: 200, json: { ok: true, result: [] } }; };
  instalarFetchFalso([
    { url: /api\.telegram\.org\/bot[^/]+\/getUpdates/, resposta: getUpdatesLento },
    { url: /api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9]+\/_search/, resposta: { status: 200, json: fixtureJson("datajud_amostra.json") } }
  ].concat(regrasBase(djenCom(2))));
  fixarAgora("2026-12-17T13:00:30-03:00");
  await armazem.gravar("estado", { ultimaDjenOk: iso("2026-12-17T07:05:00-03:00"), djen: { em: iso("2026-12-17T07:05:00-03:00"), ok: true, novas: 0 } });
  const [cmd, dj, res, dat] = await Promise.all(["comandos", "djen", "resumo", "datajud"].map((n) => rotinas.despachar(n)));
  for (const [nome, r] of [["comandos", cmd], ["djen", dj], ["resumo", res], ["datajud", dat]]) {
    assert.notEqual(r.motivo, "ocupada", nome + " não pode ficar bloqueada por outra rotina");
  }
  assert.equal(dj.ok, true);
  assert.equal(dj.novas, 2);
  assert.equal(res.ok, true);
  assert.equal(dat.consultados, 1);
  assert.equal((await armazem.ler("estado")).execucaoEmCurso, undefined, "todas as travas soltas");
});

test("a mesma rotina continua exclusiva: dois disparos do DJEN ao mesmo tempo rodam uma vez", async () => {
  await preparar();
  const f = instalarFetchFalso(regrasBase(async () => { await new Promise((r) => setTimeout(r, 50)); return djenCom(2); }));
  const [a, b] = await Promise.all([rotinas.rotinaDjen({ forcar: true }), rotinas.consultarAgora()]);
  const rodou = [a, b].filter((r) => r.novas === 2).length;
  assert.equal(rodou, 1);
  assert.ok([a, b].some((r) => r.motivo === "ocupada" || r.ocupada === true));
  assert.equal(enviosTelegram(f).length, 2, "sem aviso em dobro");
});

test("trava renovada pelo keepalive: rotina que passa de 5 min não perde a trava", async () => {
  await preparar();
  rotinas.ajustes.keepaliveMs = 10;
  let desdeNoMeio = null;
  instalarFetchFalso(regrasBase(async () => {
    fixarAgora("2026-12-17T10:04:50-03:00");
    await new Promise((r) => setTimeout(r, 80));
    desdeNoMeio = chromeFalso.dados.estado.execucaoEmCurso.djen.desde;
    return djenCom(1);
  }));
  await rotinas.rotinaDjen();
  assert.equal(desdeNoMeio, iso("2026-12-17T10:04:50-03:00"));
  // Uma segunda consulta 5 min e 10 s depois do início ainda encontraria a trava válida.
});

test("instalarAlarmes defasa o primeiro disparo de cada alarme", async () => {
  await rotinas.instalarAlarmes();
  const atrasos = ["comandos", "djen", "resumo", "datajud"].map((n) => chromeFalso.alarmes.get(n).delayInMinutes);
  assert.equal(new Set(atrasos).size, 4);
});

test("teto de 60 envios com publicações de mais de 7 dias: as pendentes antigas são buscadas nas rodadas seguintes", async () => {
  await preparar();
  // Navegador fechado 25 dias: 130 publicações, 5 por dia, de 16/12 para trás (até 21/11).
  const itens = publicacoesEspalhadas(130, "2026-12-16", 5);
  const f = instalarFetchFalso(regrasBase(djenComFiltro(itens)));
  await armazem.gravar("estado", { ultimaDjenOk: iso("2026-11-21T10:00:00-03:00"), djen: { em: iso("2026-11-21T10:00:00-03:00"), ok: true, novas: 0 } });

  const r1 = await rotinas.rotinaDjen();
  assert.equal(r1.novas, 60);
  assert.equal(r1.pendentes, 70);
  const e1 = await armazem.ler("estado");
  assert.ok(e1.djenBasePendente && e1.djenBasePendente < "2026-12-10", "a base pendente é mais antiga que 7 dias: " + e1.djenBasePendente);

  fixarAgora("2026-12-17T10:30:00-03:00");
  const r2 = await rotinas.rotinaDjen();
  assert.match(consultasDjen(f).at(-1).url, new RegExp("dataDisponibilizacaoInicio=" + e1.djenBasePendente));
  assert.equal(r2.novas, 60);
  fixarAgora("2026-12-17T11:00:00-03:00");
  const r3 = await rotinas.rotinaDjen();
  assert.equal(r3.novas, 10);
  assert.equal(r3.pendentes, 0);
  assert.equal((await armazem.idsAvisados()).size, 130, "nenhuma publicação ficou para trás");
  assert.equal((await armazem.ler("estado")).djenBasePendente, null);
});

test("sem Telegram: lacuna acima de 30 dias vira notificação, fica no painel e no resumo até ser dispensada", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "" });
  await armazem.gravar("estado", { ultimaDjenOk: iso("2026-11-07T10:00:00-03:00") });
  instalarFetchFalso(regrasBase(djenCom(0)));
  const r = await rotinas.rotinaDjen();
  assert.deepEqual(r.lacuna, { de: "2026-11-07", ate: "2026-11-16" });
  const n = chromeFalso.notificacoes.find((x) => x.id === "lacuna-djen");
  assert.ok(n, "notificação da lacuna");
  assert.match(n.opcoes.message, /07\/11\/2026 a 16\/11\/2026/);
  const painel = await rotinas.tratarMensagem({ tipo: "estado" });
  assert.equal(painel.estado.ultimaLacuna.de, "2026-11-07");
  fixarAgora("2026-12-17T10:30:00-03:00");
  await rotinas.rotinaResumo();
  const resumo = chromeFalso.notificacoes.find((x) => x.id === "resumo-diario");
  assert.match(resumo.opcoes.message, /Período sem consulta/);
  assert.equal((await rotinas.tratarMensagem({ tipo: "dispensarLacuna" })).ok, true);
  assert.equal((await armazem.ler("estado")).ultimaLacuna, undefined);
});

test("sem Telegram e mais de 5 publicações na rodada: uma notificação só, e todas registradas", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "" });
  instalarFetchFalso(regrasBase(djenComFiltro(publicacoesEspalhadas(8, "2026-12-16", 4))));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.novas, 8);
  assert.equal(chromeFalso.notificacoes.length, 1);
  assert.equal(chromeFalso.notificacoes[0].id, "pubs-lote");
  assert.match(chromeFalso.notificacoes[0].opcoes.title, /8 publicações novas/);
  assert.equal((await armazem.ler("publicacoes")).length, 8);
});

test("os dois canais desligados: a publicação não é dada como avisada", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "", notificacoesNavegador: false });
  instalarFetchFalso(regrasBase(djenCom(2)));
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, false);
  assert.equal(r.novas, 0);
  assert.equal(r.pendentes, 2);
  assert.match(r.falhaEnvio, /desligados/);
  assert.equal((await armazem.ler("idsAvisados")).length, 0);
  assert.equal((await armazem.ler("estado")).djenPendentes.length, 2);
});

test("notificação do navegador bloqueada, sem Telegram: a publicação segue pendente e a situação explica", async () => {
  await preparar({ telegramAtivo: false, token: "", chatId: "" });
  chrome.notifications.getPermissionLevel = async () => "denied";
  try {
    instalarFetchFalso(regrasBase(djenCom(1)));
    const r = await rotinas.rotinaDjen();
    assert.equal(r.novas, 0);
    assert.equal(r.pendentes, 1);
    assert.match((await armazem.ler("estado")).djen.falhaEnvio, /bloqueadas/);
    assert.equal(chromeFalso.notificacoes.length, 0);
    assert.equal((await armazem.ler("idsAvisados")).length, 0);
  } finally {
    delete chrome.notifications.getPermissionLevel;
  }
});

test("adicionarProcesso: sem registro no DataJud e sem publicação no DJEN, notificação com Parar de acompanhar; consulta com keepalive", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" });
  rotinas.ajustes.keepaliveMs = 10;
  instalarFetchFalso(regrasDatajud(async () => { await new Promise((r) => setTimeout(r, 60)); return { status: 200, json: fixtureJson("datajud_vazio.json") }; }));
  const r = await rotinas.adicionarProcesso(P1, "Novo");
  assert.equal(r.ok, true);
  assert.match(r.mensagem, /Ainda sem publicação no DJEN/);
  const res = await r.consultaDatajud;
  assert.deepEqual(res.naoLocalizados, [P1]);
  const n = chromeFalso.notificacoes.find((x) => x.id === "ctx-proc-" + P1);
  assert.ok(n, "notificação de número possivelmente errado");
  assert.match(n.opcoes.title, /confira o número do processo/);
  assert.equal(n.opcoes.buttons.length, 1);
  assert.ok(chromeFalso.contadores.getPlatformInfo >= 2, "keepalive durante a consulta: " + chromeFalso.contadores.getPlatformInfo);
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.situacao, rotinas.SITUACAO_NAO_LOCALIZADO);
});

test("comandos ficam parados enquanto a página espera o /start de uma nova conexão com o mesmo bot", async () => {
  await preparar({ conexaoEmCursoAte: iso("2026-12-17T10:03:00-03:00") });
  const f = instalarFetchFalso(regrasBase(djenCom(0)));
  const r = await rotinas.rotinaComandos();
  assert.equal(r.pulou, true);
  assert.equal(f.chamadas.length, 0, "não lê o getUpdates");
  fixarAgora("2026-12-17T10:03:01-03:00");
  const r2 = await rotinas.rotinaComandos();
  assert.notEqual(r2.pulou, true);
});

test("telas gravam config e OABs pelo service worker, só o que mudou e por operação", async () => {
  await preparar({ updateOffset: 41 });
  const r = await rotinas.tratarMensagem({ tipo: "mudarConfig", definir: { pausado: true }, remover: ["rascunho"] });
  assert.equal(r.ok, true);
  assert.ok(!JSON.stringify(r).includes(TOKEN));
  const c = await armazem.ler("config");
  assert.equal(c.pausado, true);
  assert.equal(c.updateOffset, 41, "o offset gravado pelo service worker fica intacto");

  assert.equal((await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "adicionar", oab: "0123", uf: "rj" })).ok, true);
  assert.equal((await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "adicionar", oab: "123", uf: "RJ" })).ok, false, "repetida");
  assert.equal((await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "ativar", oab: "987654", uf: "SP", ativa: false })).ok, true);
  await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "adicionar", oab: "999", uf: "MG" });
  // O teto conta só as ativas, como no Telegram: com a 987654/SP desativada, a 888/BA ainda entra.
  assert.equal((await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "adicionar", oab: "888", uf: "BA" })).ok, true);
  const cheio = await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "adicionar", oab: "777", uf: "PE" });
  assert.equal(cheio.ok, false);
  assert.match(cheio.erro, /limite é de 3 inscrições ativas/);
  // Reativar a quarta também esbarra no teto das ativas.
  const reativar = await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "ativar", oab: "987654", uf: "SP", ativa: true });
  assert.equal(reativar.ok, false);
  assert.match(reativar.erro, /limite/);
  await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "remover", oab: "999", uf: "MG" });
  await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "remover", oab: "888", uf: "BA" });
  assert.deepEqual(await armazem.ler("oabs"), [{ oab: "987654", uf: "SP", ativa: false }, { oab: "123", uf: "RJ", ativa: true }]);
  assert.equal((await rotinas.tratarMensagem({ tipo: "mudarOab", operacao: "ativar", oab: "987654", uf: "SP", ativa: true })).ok, true, "abaixo do teto, reativa");
});

test("trava de outra instância do service worker (extensão recarregada no meio da escuta) não segura a rotina", async () => {
  await preparar();
  instalarFetchFalso(regrasBase(djenCom(0)));
  const recente = iso(AGORA);
  // Trava desta instância, recente: a rotina pula.
  await armazem.gravar("estado", { execucaoEmCurso: { comandos: { desde: recente, id: "x", inst: rotinas.INSTANCIA } } });
  assert.equal((await rotinas.rotinaComandos()).motivo, "ocupada");
  // Trava gravada por outra instância, igualmente recente: a instância nova não tem leitura em curso.
  await armazem.gravar("estado", { execucaoEmCurso: { comandos: { desde: recente, id: "x", inst: "instancia-morta" } } });
  const r = await rotinas.rotinaComandos();
  assert.notEqual(r.pulou, true);
  assert.equal((await armazem.ler("estado")).execucaoEmCurso, undefined, "a trava é solta no fim");
  // Formato antigo, sem inst: vale a regra dos 5 minutos.
  await armazem.gravar("estado", { execucaoEmCurso: { comandos: { desde: recente, id: "x" } } });
  assert.equal((await rotinas.rotinaComandos()).motivo, "ocupada");
});
