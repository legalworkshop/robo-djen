// Falha do DataJud: classificação, repescagem no mesmo dia, aviso só depois de 3 dias sem
// resposta, e processo que o DataJud não tem (cadastro e rotina).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson, itemDjenSintetico, regraDjen } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import * as datajud from "../extensao/lib/datajud.js";
import * as m from "../extensao/lib/mensagens.js";
import * as ctxMenu from "../extensao/lib/contexto.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";
const CHAVE = "ChaveSinteticaDeTeste0123456789";
const P1 = "00043214020218260100";
const CNJ1 = "0004321-40.2021.8.26.0100";
const ajustesOriginais = Object.assign({}, rotinas.ajustes);
const iso = (s) => new Date(s).toISOString();

beforeEach(() => {
  chromeFalso.limpar();
  fixarAgora("2026-12-16T10:00:00-03:00");
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, escutaMaxMs: 0 });
});
afterEach(() => { soltarFetchFalso(); soltarAgora(); });

async function preparar() {
  await armazem.gravar("config", {
    token: TOKEN, chatId: 111, telegramAtivo: true, notificacoesNavegador: true, datajudChave: CHAVE,
    configurado: true, configuradoEm: iso("2026-12-01T09:00:00-03:00"), pausado: false, horaResumo: 8, escutaContinua: false
  });
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
}

const processo = (extra) => Object.assign({
  digitos: P1, apelido: "Caso A", ativo: true, tribunal: "TJSP", ultimaVista: "", ultimaDescricao: "",
  ultimaCarga: "", ultimaConsulta: "", situacao: "OK"
}, extra || {});

/** DataJud com a resposta dada (objeto ou função) e Telegram e DJEN que aceitam tudo. */
function servidor(datajudResposta) {
  const f = instalarFetchFalso([
    { url: /api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9-]+\/_search/, resposta: datajudResposta },
    { url: "datajud-wiki.cnj.jus.br", resposta: { status: 503, texto: "fora" } },
    { url: "comunicaapi.pje.jus.br", resposta: { status: 200, json: { status: "success", count: 0, items: [] } } },
    { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } },
    { url: /api\.telegram\.org\/bot[^/]+\/getUpdates/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  f.datajud = () => f.chamadas.filter((c) => /api-publica\.datajud/.test(c.url)).length;
  f.textos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url)).map((c) => c.json.text);
  return f;
}

// ---------------------------------------------------------------------------
// Classificação na consulta
// ---------------------------------------------------------------------------

test("consultar: tempo esgotado, 429, 504 e rede são passageiros; 400 e chave recusada não; zero resultados é resposta válida", async () => {
  const casos = [
    [{ pendente: true }, true, { timeoutMs: 20 }],
    [{ status: 429, texto: "es_rejected_execution_exception" }, true],
    [{ status: 504, texto: "Gateway Time-out" }, true],
    [{ erro: "Failed to fetch" }, true],
    [{ status: 200, texto: "<html>proxy</html>" }, true],
    [{ status: 400, texto: "bad request" }, false],
    [{ status: 401, texto: "unauthorized" }, false]
  ];
  for (const [resposta, transitorio, extra] of casos) {
    servidor(resposta);
    const r = await datajud.consultar(P1, Object.assign({ chave: CHAVE }, extra || {}));
    assert.equal(r.ok, false, JSON.stringify(resposta));
    assert.equal(r.transitorio, transitorio, JSON.stringify(resposta));
    soltarFetchFalso();
  }
  servidor({ status: 200, json: fixtureJson("datajud_vazio.json") });
  const vazio = await datajud.consultar(P1, { chave: CHAVE });
  assert.equal(vazio.ok, true);
  assert.equal(vazio.registros.length, 0);
});

test("camposSemResposta conta dias distintos; camposComResposta zera; semRespostaProlongada só a partir de 3 dias", () => {
  const d1 = datajud.camposSemResposta({}, iso("2026-12-16T10:00:00-03:00"));
  assert.equal(d1.diasSemResposta, 1);
  assert.equal(d1.tentativasHoje, 1);
  const d1b = datajud.camposSemResposta(d1, iso("2026-12-16T13:00:00-03:00"));
  assert.equal(d1b.diasSemResposta, 1, "mesmo dia não conta de novo");
  assert.equal(d1b.tentativasHoje, 2);
  assert.equal(d1b.semRespostaDesde, d1.semRespostaDesde);
  const d2 = datajud.camposSemResposta(d1b, iso("2026-12-17T10:00:00-03:00"));
  const d3 = datajud.camposSemResposta(d2, iso("2026-12-18T10:00:00-03:00"));
  assert.equal(d2.diasSemResposta, 2);
  assert.equal(d3.diasSemResposta, 3);
  assert.equal(d3.tentativasHoje, 1);
  assert.deepEqual(datajud.semRespostaProlongada([Object.assign({ digitos: P1, apelido: "Caso A" }, d2)]), []);
  assert.deepEqual(datajud.semRespostaProlongada([Object.assign({ digitos: P1, apelido: "Caso A" }, d3)]),
    [{ digitos: P1, apelido: "Caso A", desde: "2026-12-16" }]);
  assert.deepEqual(datajud.semRespostaProlongada([Object.assign({ digitos: P1, ativo: false }, d3)]), [], "inativo fica de fora");
  const ok = datajud.camposComResposta(d3, iso("2026-12-18T13:00:00-03:00"));
  assert.equal(ok.semRespostaDesde, "");
  assert.equal(ok.diasSemResposta, 0);
});

// ---------------------------------------------------------------------------
// Rotina: repescagem no mesmo dia
// ---------------------------------------------------------------------------

test("rotina: falha passageira tenta de novo 3 h depois, no mesmo dia, e a resposta desconta a falha", async () => {
  await preparar();
  await armazem.gravar("processos", [processo()]);
  let resposta = { status: 504, texto: "Gateway Time-out" };
  const f = servidor(() => resposta);
  const r1 = await rotinas.rotinaDatajud();
  assert.equal(r1.falhas, 1);
  let p = (await armazem.ler("processos"))[0];
  assert.equal(p.diasSemResposta, 1);
  assert.match(p.situacao, /serviço do CNJ, não respondeu na última tentativa \(código 504\); o robô tenta de novo sozinho/);
  assert.equal(f.textos().length, 0, "falha do DataJud não vira mensagem");

  fixarAgora("2026-12-16T12:00:00-03:00");
  assert.equal((await rotinas.rotinaDatajud()).pulou, true, "antes de 3 h não repete");
  assert.equal(f.datajud(), 1);

  resposta = { status: 200, json: fixtureJson("datajud_amostra.json") };
  fixarAgora("2026-12-16T13:00:00-03:00");
  const r2 = await rotinas.rotinaDatajud();
  assert.equal(r2.repescagem, true);
  assert.equal(r2.responderam, 1);
  assert.equal(f.datajud(), 2);
  p = (await armazem.ler("processos"))[0];
  assert.equal(p.situacao, "OK");
  assert.equal(p.semRespostaDesde, "");
  assert.equal(p.diasSemResposta, 0);
  const e = (await armazem.ler("estado")).datajud;
  assert.equal(e.falhas, 0);
  assert.equal(e.ok, true);
  assert.equal(e.consultados, 1);

  fixarAgora("2026-12-16T17:00:00-03:00");
  assert.equal((await rotinas.rotinaDatajud()).pulou, true, "quem respondeu não entra na repescagem");
});

test("rotina: no máximo 4 tentativas por dia; no dia seguinte o ciclo recomeça", async () => {
  await preparar();
  await armazem.gravar("processos", [processo()]);
  const f = servidor({ status: 429, texto: "es_rejected_execution_exception" });
  for (const h of ["10", "13", "16", "19"]) {
    fixarAgora("2026-12-16T" + h + ":00:00-03:00");
    const r = await rotinas.rotinaDatajud();
    assert.notEqual(r.pulou, true, h + "h");
  }
  assert.equal(f.datajud(), 4);
  fixarAgora("2026-12-16T22:30:00-03:00");
  assert.equal((await rotinas.rotinaDatajud()).pulou, true);
  assert.equal(f.datajud(), 4);
  fixarAgora("2026-12-17T04:00:00-03:00");
  await rotinas.rotinaDatajud();
  assert.equal(f.datajud(), 5);
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.diasSemResposta, 2);
  assert.equal(p.tentativasHoje, 1);
});

test("rotina: processo com base que some do DataJud não é falha e mantém a base", async () => {
  await preparar();
  await armazem.gravar("processos", [processo({ ultimaVista: "2026-09-28T10:00:00.000Z", ultimaDescricao: "Conclusos", diasSemResposta: 1, semRespostaDesde: iso("2026-12-15T10:00:00-03:00"), ultimoDiaSemResposta: "2026-12-15" })]);
  servidor({ status: 200, json: fixtureJson("datajud_vazio.json") });
  const r = await rotinas.rotinaDatajud();
  assert.equal(r.ok, true);
  assert.equal(r.falhas, 0);
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.situacao, rotinas.SITUACAO_SUMIU);
  assert.equal(p.ultimaVista, "2026-09-28T10:00:00.000Z");
  assert.equal(p.semRespostaDesde, "", "o DataJud respondeu");
});

// ---------------------------------------------------------------------------
// Resumo diário
// ---------------------------------------------------------------------------

test("resumo: o DataJud saiu do resumo (1.1.0); 3 dias sem resposta ficam só no /situacao, pelo número e apelido", async () => {
  await preparar();
  await armazem.gravar("processos", [processo({ ultimaVista: "2026-09-28T10:00:00.000Z", ultimaDescricao: "Conclusos" })]);
  const f = servidor({ status: 504, texto: "Gateway Time-out" });
  const resumoDe = async (dia) => {
    fixarAgora(dia + "T04:00:00-03:00");
    await rotinas.rotinaDatajud();
    fixarAgora(dia + "T08:05:00-03:00");
    await rotinas.rotinaResumo();
    const textos = f.textos().filter((t) => /^<b>Resumo de/.test(t));
    return textos[textos.length - 1];
  };
  for (const dia of ["2026-12-16", "2026-12-17", "2026-12-18"]) {
    const t = await resumoDe(dia);
    assert.ok(t);
    assert.doesNotMatch(t, /DataJud|andamento|falhas|não respondeu|sem resposta/i, t);
  }
  const semResposta = datajud.semRespostaProlongada(await armazem.ler("processos"));
  assert.equal(semResposta.length, 1);
  assert.match(m.msgStatus({ datajudSemResposta: semResposta }), /O DataJud, serviço do CNJ, não respondeu sobre o processo <code>0004321-40\.2021\.8\.26\.0100<\/code> \(Caso A\) desde 16\/12; o robô continua tentando\./);
});

test("resumo: estado antigo (0.3.0) com ok false e erro genérico não fala do DataJud nem de falhas", () => {
  fixarAgora("2026-12-18T08:00:00-03:00");
  const t = m.msgResumoDiario({
    djen: { em: iso("2026-12-18T07:00:00-03:00"), ok: true, novas: 0 },
    datajud: { em: iso("2026-12-18T04:00:00-03:00"), ok: false, consultados: 0, comNovidade: 0, falhas: 1, erro: "1 processo(s) sem resposta do DataJud" }
  });
  assert.doesNotMatch(t, /falhas|teve falha|sem resposta|DataJud/i);
  assert.match(m.msgStatus({ datajud: { em: iso("2026-12-18T04:00:00-03:00"), consultados: 3 } }), /DataJud \(linha do tempo, sem aviso\): última consulta em 18\/12\/2026, 3 processos conferidos\./);
});

test("/situacao: mais de 5 processos sem resposta cita 5 e conta os demais; o resumo não cita nenhum", () => {
  fixarAgora("2026-12-18T08:00:00-03:00");
  const lista = Array.from({ length: 7 }, (_, i) => ({ digitos: P1, apelido: "C" + i, desde: "2026-12-15" }));
  const st = m.msgStatus({ datajudSemResposta: lista });
  assert.equal((st.match(/não respondeu sobre o processo/g) || []).length, 5);
  assert.match(st, /O mesmo vale para mais 2 processos\./);
  assert.doesNotMatch(m.msgResumoDiario({ datajudSemResposta: lista }), /não respondeu sobre o processo/);
  for (const linha of st.split("\n")) assert.doesNotMatch(linha, /\u2014|\u2013/);
});

// ---------------------------------------------------------------------------
// Cadastro
// ---------------------------------------------------------------------------

test("cadastro pelo painel com DataJud lento: a resposta sai pelo DJEN; o DataJud fica aguardando e conta o 1º dia, sem aviso", async () => {
  await preparar();
  servidor({ status: 504, texto: "x" });
  const r = await rotinas.adicionarProcesso(P1, "Caso");
  assert.equal(r.ok, true);
  assert.match(r.mensagem, /Processo incluído\. Ainda sem publicação no DJEN/);
  assert.match(r.mensagem, /linha do tempo do DataJud chega depois/);
  const res = await r.consultaDatajud;
  assert.deepEqual(res.naoLocalizados, []);
  const p = (await armazem.ler("processos"))[0];
  assert.ok(p.djenSemeadoEm);
  assert.match(p.situacao, /^Aguardando primeira consulta/);
  assert.equal(p.diasSemResposta, 1);
  assert.equal(chromeFalso.notificacoes.length, 0, "DataJud lento não vira notificação");
});

test("menu de contexto: sem registro no DataJud e sem publicação no DJEN, segunda notificação com o botão Parar de acompanhar", async () => {
  await preparar();
  servidor({ status: 200, json: fixtureJson("datajud_vazio.json") });
  const r = await ctxMenu.tratarCliqueContexto({ menuItemId: ctxMenu.ID_MENU, selectionText: CNJ1 });
  assert.equal(r.resultado, "incluido");
  const res = await r.consulta;
  assert.deepEqual(res.naoLocalizados, [P1]);
  const n = chromeFalso.notificacoes.at(-1);
  assert.match(n.opcoes.title, /confira o número do processo/);
  assert.match(n.opcoes.message, /Nem o DataJud nem o DJEN têm registro dele/);
  assert.ok(n.opcoes.buttons && n.opcoes.buttons.length === 1, "botão Parar de acompanhar");
  assert.equal(n.id, "ctx-proc-" + P1, "o botão remove pelo mesmo id da inclusão");
});

test("menu de contexto: sem registro no DataJud mas com publicação no DJEN, nenhum aviso de número errado", async () => {
  await preparar();
  instalarFetchFalso([
    { url: /api-publica\.datajud/, resposta: { status: 200, json: fixtureJson("datajud_vazio.json") } },
    regraDjen({ [P1]: [itemDjenSintetico(700000001, "2026-12-10", { processo: P1 })] }, []),
    { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  const r = await ctxMenu.tratarCliqueContexto({ menuItemId: ctxMenu.ID_MENU, selectionText: CNJ1 });
  const res = await r.consulta;
  assert.deepEqual(res.naoLocalizados, []);
  assert.equal(res.semeados, 1);
  assert.ok(!chromeFalso.notificacoes.some((n) => /confira o número/i.test(n.opcoes.title)));
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.djenTotal, 1);
  assert.equal(p.situacao, rotinas.SITUACAO_NAO_LOCALIZADO || p.situacao);
});
