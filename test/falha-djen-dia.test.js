// Aviso de falha do DJEN (1.1.1): nada na hora, um aviso por dia só se o dia inteiro falhar,
// silêncio noturno, 403 explicado, resumo sem alarme, retomada com o período conferido e a
// recuperação do período depois de dias de 403, inclusive pelos processos acompanhados.
// Caso de origem: o DJEN respondeu 403 de 19/12 10h a 22/12, e a 1.1.0 avisou a cada 6 h,
// inclusive de madrugada. Dados sintéticos.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, itemDjenSintetico, regraDjen } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import * as processoDjen from "../extensao/lib/processoDjen.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";
const P1 = "00043214020218260100";
const ajustesOriginais = Object.assign({}, rotinas.ajustes);
const ajustesPdOriginais = Object.assign({}, processoDjen.ajustes);

beforeEach(() => {
  chromeFalso.limpar();
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, escutaMaxMs: 0, pausaDjenMs: 0 });
  Object.assign(processoDjen.ajustes, ajustesPdOriginais, { dormir: async () => {} });
});
afterEach(() => {
  soltarFetchFalso();
  soltarAgora();
  Object.assign(rotinas.ajustes, ajustesOriginais);
  Object.assign(processoDjen.ajustes, ajustesPdOriginais);
});

const iso = (s) => new Date(s).toISOString();

async function preparar(extra, processos) {
  await armazem.gravar("config", Object.assign({
    token: TOKEN, chatId: 111, telegramAtivo: true, notificacoesNavegador: true,
    configurado: true, configuradoEm: iso("2026-12-01T09:00:00-03:00"), pausado: false, horaResumo: 8, escutaContinua: false
  }, extra || {}));
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
  await armazem.gravar("processos", processos || []);
}

const processo = (digitos) => ({
  digitos, apelido: "Caso Sintético", ativo: true, tribunal: "TJSP", ultimaVista: "", ultimaDescricao: "", ultimaCarga: "",
  ultimaConsulta: "", situacao: "OK", djenSemeadoEm: "2026-12-10T10:00:00.000Z"
});

const TELEGRAM = [
  { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } },
  { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
];

/** DJEN que responde 403 enquanto bloqueado.valor for true; depois, pelos itens dados. */
function servidor(bloqueado, porProcesso, porOab) {
  const regra = regraDjen(porProcesso || {}, porOab || []);
  const f = instalarFetchFalso([
    { url: "comunicaapi.pje.jus.br/api/v1/comunicacao?", resposta: (url) => (bloqueado.valor ? { status: 403, texto: "Forbidden" } : regra.resposta(url)) },
    ...TELEGRAM
  ]);
  f.textos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url)).map((c) => c.json.text);
  f.avisosDia = () => f.textos().filter((t) => /não conseguiu falar com o DJEN hoje/.test(t));
  f.consultas = () => f.chamadas.filter((c) => /comunicacao\?/.test(c.url)).map((c) => new URL(c.url));
  return f;
}

/** Roda a rotina do DJEN em cada horário dado ("AAAA-MM-DDTHH:MM"), no fuso de São Paulo. */
async function rodadas(horarios) {
  for (const h of horarios) {
    fixarAgora(h + ":00-03:00");
    await rotinas.rotinaDjen();
  }
}

/** Horários de 30 em 30 min, de ini a fim ("HH:MM"), no dia dado. */
function meiaEmMeiaHora(dia, ini, fim) {
  const lista = [];
  const [hi, mi] = ini.split(":").map(Number);
  const [hf, mf] = fim.split(":").map(Number);
  for (let t = hi * 60 + mi; t <= hf * 60 + mf; t += 30) {
    lista.push(dia + "T" + String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"));
  }
  return lista;
}

const notifFalha = () => chromeFalso.notificacoes.filter((n) => n.id === "falha-djen");

test("dia inteiro sem resposta: nada durante o dia, um aviso só às 20h30, com tentativas, hora, motivo 403 e o que fazer", async () => {
  await preparar();
  const bloqueado = { valor: true };
  const f = servidor(bloqueado);
  await rodadas(meiaEmMeiaHora("2026-12-20", "07:00", "20:00"));
  assert.equal(f.textos().length, 0, "nenhuma mensagem durante o dia");
  assert.equal(notifFalha().length, 0);
  assert.equal((await armazem.ler("estado")).djenDia.tentativas, 27);

  await rodadas(["2026-12-20T20:30"]);
  assert.equal(f.avisosDia().length, 1);
  const t = f.avisosDia()[0];
  assert.match(t, /^<b>O robô não conseguiu falar com o DJEN hoje<\/b>/);
  assert.match(t, /Foram 28 tentativas desde as 07h00, a última às 20h30, sem sucesso em nenhuma\./);
  assert.match(t, /Motivo: o DJEN recusou a conexão deste computador \(resposta 403\)\./);
  assert.match(t, /O DJEN só aceita conexão vinda do Brasil e às vezes bloqueia um endereço de internet por um tempo\./);
  assert.match(t, /desligar a VPN ou trocar de rede resolve\. Se não usa, o bloqueio costuma passar sozinho\./);
  assert.match(t, /as publicações deste período serão buscadas assim que o DJEN voltar a responder/);
  assert.match(t, /confira as publicações de hoje direto no DJEN: https:\/\/comunica\.pje\.jus\.br\//);
  assert.equal(notifFalha().length, 1);
  assert.equal(notifFalha()[0].opcoes.title, "Robô DJEN: sem contato com o DJEN hoje");

  // O alarme das 20h30 e as rodadas seguintes (inclusive a das 20h59) não repetem.
  fixarAgora("2026-12-20T20:31:00-03:00");
  assert.equal((await rotinas.despachar("djen-aviso-dia")).avisou, false);
  await rodadas(["2026-12-20T20:59", "2026-12-20T23:00", "2026-12-21T01:33", "2026-12-21T05:03", "2026-12-21T06:33"]);
  assert.equal(f.avisosDia().length, 1);
  assert.equal(f.textos().length, 1, "nada de madrugada");
  assert.equal(notifFalha().length, 1);
});

test("o alarme das 20h30 avisa sozinho, quando a rodada não cai depois do horário", async () => {
  await preparar();
  const f = servidor({ valor: true });
  await rodadas(["2026-12-20T10:00", "2026-12-20T13:00", "2026-12-20T19:00"]);
  assert.equal(chromeFalso.alarmes.get("djen-aviso-dia").when, Date.parse("2026-12-20T20:30:00-03:00"));
  fixarAgora("2026-12-20T20:30:05-03:00");
  assert.equal((await rotinas.despachar("djen-aviso-dia")).avisou, true);
  assert.equal(f.avisosDia().length, 1);
  assert.match(f.avisosDia()[0], /Foram 3 tentativas desde as 10h00, a última às 19h00/);
});

test("um sucesso no dia basta: falha à tarde e à noite não gera aviso", async () => {
  await preparar();
  const bloqueado = { valor: false };
  const f = servidor(bloqueado);
  await rodadas(["2026-12-20T07:00"]);
  assert.equal((await armazem.ler("estado")).djen.ok, true);
  bloqueado.valor = true;
  await rodadas(meiaEmMeiaHora("2026-12-20", "13:00", "20:30"));
  fixarAgora("2026-12-20T20:31:00-03:00");
  assert.equal((await rotinas.despachar("djen-aviso-dia")).avisou, false);
  await rodadas(["2026-12-20T20:45"]);
  assert.equal(f.textos().length, 0);
  assert.equal(notifFalha().length, 0);
  const e = await armazem.ler("estado");
  assert.equal(e.djenDia.sucesso, iso("2026-12-20T07:00:00-03:00"));
});

test("silêncio noturno: navegador aberto às 21h10 depois de um dia de falhas não avisa; o dia seguinte começa zerado", async () => {
  await preparar();
  const f = servidor({ valor: true });
  await rodadas(["2026-12-20T10:00", "2026-12-20T10:30"]);
  // Navegador fechado das 10h30 às 21h10.
  await rodadas(["2026-12-20T21:10", "2026-12-20T23:00"]);
  fixarAgora("2026-12-20T21:15:00-03:00");
  assert.equal((await rotinas.despachar("djen-aviso-dia")).avisou, false);
  assert.equal(f.textos().length, 0);
  // Madrugada e manhã seguinte: o dia de ontem não vira aviso atrasado.
  await rodadas(["2026-12-21T01:33", "2026-12-21T06:33", "2026-12-21T07:00", "2026-12-21T09:00"]);
  assert.equal(f.textos().length, 0);
  assert.equal(notifFalha().length, 0);
  const d = (await armazem.ler("estado")).djenDia;
  assert.equal(d.dia, "2026-12-21");
  assert.equal(d.tentativas, 4);
  // As constantes do silêncio.
  assert.equal(rotinas.emSilencio(new Date("2026-12-21T20:59:00-03:00")), false);
  assert.equal(rotinas.emSilencio(new Date("2026-12-21T21:00:00-03:00")), true);
  assert.equal(rotinas.emSilencio(new Date("2026-12-22T06:59:00-03:00")), true);
  assert.equal(rotinas.emSilencio(new Date("2026-12-22T07:00:00-03:00")), false);
});

test("falha de envio: no máximo um aviso por dia, nunca de madrugada", async () => {
  await preparar();
  const itens = [itemDjenSintetico(910000001, "2026-12-20", { oab: "987654/SP" })];
  instalarFetchFalso([
    regraDjen({}, itens),
    { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 400, json: { ok: false, description: "Bad Request: chat not found" } } },
    { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  const avisosEnvio = () => chromeFalso.notificacoes.filter((n) => n.id === "falha-envio").length;
  // Começa às 22h: silêncio, nada.
  await rodadas(["2026-12-20T22:00", "2026-12-21T02:00", "2026-12-21T06:59"]);
  assert.equal(avisosEnvio(), 0);
  assert.equal((await armazem.ler("estado")).djen.pendentes, 1);
  // 07h: o aviso sai uma vez; as rodadas do dia não repetem.
  await rodadas(["2026-12-21T07:00", "2026-12-21T07:30", "2026-12-21T13:00", "2026-12-21T20:30"]);
  assert.equal(avisosEnvio(), 1);
  // Dia seguinte: no máximo mais um.
  await rodadas(["2026-12-22T07:00", "2026-12-22T07:30"]);
  assert.equal(avisosEnvio(), 2);
  // O DJEN respondeu: falha de envio não vira aviso de dia sem contato.
  assert.equal(notifFalha().length, 0);
});

test("três dias de 403: um aviso por dia sem sucesso, e a volta recupera o período pela OAB e pelo número do processo", async () => {
  // Dados do caso: última consulta boa em 19/12 às 07h03; 403 das 10h de 19/12 até 22/12.
  await preparar({}, [processo(P1)]);
  await armazem.gravar("estado", {
    ultimaDjenOk: iso("2026-12-19T07:03:00-03:00"),
    djen: { em: iso("2026-12-19T07:03:00-03:00"), ok: true, novas: 0, erro: "", pendentes: 0, falhaEnvio: "" }
  });
  const pelaOab = [
    itemDjenSintetico(920000001, "2026-12-19", { oab: "987654/SP", processo: "00000011220208260001" }),
    itemDjenSintetico(920000002, "2026-12-22", { oab: "987654/SP", processo: "00000011220208260001" })
  ];
  // Só pelo número: a OAB do advogado não está entre as destinatárias.
  const peloNumero = { [P1]: [itemDjenSintetico(920000003, "2026-12-21", { processo: P1 })] };
  const bloqueado = { valor: true };
  const f = servidor(bloqueado, peloNumero, pelaOab);

  const horarios = ["2026-12-19T10:00", "2026-12-19T13:00", "2026-12-19T19:00", "2026-12-19T20:30", "2026-12-19T23:00"];
  for (const dia of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    horarios.push(dia + "T01:33", dia + "T07:00", dia + "T13:00", dia + "T19:00", dia + "T20:30", dia + "T23:00");
  }
  await rodadas(horarios);
  // 19/12 teve sucesso às 07h03: sem aviso. 20, 21 e 22/12: um por dia, nenhum de madrugada.
  assert.equal(f.avisosDia().length, 3);
  assert.equal(f.textos().length, 3);
  assert.equal(notifFalha().length, 3);
  const e1 = await armazem.ler("estado");
  assert.equal(e1.ultimaDjenOk, iso("2026-12-19T07:03:00-03:00"), "a última consulta boa não anda durante o 403");
  // A janela das 07h já tinha sido consultada: a primeira tentativa que falha é a das 13h.
  assert.equal(e1.djenSemContatoDesde, iso("2026-12-19T13:00:00-03:00"));

  // 23/12: o DJEN volta.
  bloqueado.valor = false;
  const antes = f.consultas().length;
  fixarAgora("2026-12-23T07:00:00-03:00");
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.novas, 3);
  assert.equal(r.lacuna, null);
  const novas = f.consultas().slice(antes);
  const oab = novas.find((u) => u.searchParams.get("numeroOab"));
  const proc = novas.find((u) => u.searchParams.get("numeroProcesso") === P1);
  assert.ok(oab && proc, "consultou pela OAB e pelo número");
  for (const u of [oab, proc]) {
    assert.ok(u.searchParams.get("dataDisponibilizacaoInicio") <= "2026-12-19", u.toString());
    assert.equal(u.searchParams.get("dataDisponibilizacaoFim"), "2026-12-23");
  }
  const pubs = await armazem.ler("publicacoes");
  assert.deepEqual(pubs.map((p) => String(p.id)).sort(), ["920000001", "920000002", "920000003"]);
  assert.equal(pubs.find((p) => String(p.id) === "920000003").origem, "processo");
  const e2 = await armazem.ler("estado");
  assert.equal(e2.djenSemContatoDesde, null);
  assert.equal(e2.djenRetomada.de, "2026-12-19");
  assert.equal(e2.djenRetomada.ate, "2026-12-23");

  // Resumo de 23/12: o normal e a retomada, uma vez.
  fixarAgora("2026-12-23T08:05:00-03:00");
  await rotinas.rotinaResumo();
  const resumo = f.textos()[f.textos().length - 1];
  assert.match(resumo, /^<b>Resumo de 23\/12\/2026<\/b>/);
  assert.match(resumo, /DJEN: consulta feita às 07h00, 3 publicações novas avisadas/);
  assert.match(resumo, /DJEN: consulta retomada; período de 19\/12 a 23\/12 conferido\./);
  assert.doesNotMatch(resumo, /FALHOU|falhou|sem resposta/);
  assert.equal((await armazem.ler("estado")).djenRetomada, null);
  // Resumo seguinte: sem a retomada.
  fixarAgora("2026-12-24T07:00:00-03:00");
  await rotinas.rotinaDjen();
  fixarAgora("2026-12-24T08:05:00-03:00");
  await rotinas.rotinaResumo();
  assert.doesNotMatch(f.textos()[f.textos().length - 1], /retomada/);
});

test("retomada só depois de dia inteiro sem contato: falha à noite e volta de manhã não entra no resumo", () => {
  const h = rotinas.houveDiaSemContato;
  // Sucesso às 07h, falha às 22h, volta às 07h do dia seguinte.
  assert.equal(h(iso("2026-12-20T07:00:00-03:00"), iso("2026-12-20T22:00:00-03:00"), "2026-12-21"), false);
  // Último sucesso no dia anterior ao da primeira falha: o dia da falha ficou sem sucesso.
  assert.equal(h(iso("2026-12-19T19:00:00-03:00"), iso("2026-12-20T07:00:00-03:00"), "2026-12-21"), true);
  // Um dia inteiro no meio.
  assert.equal(h(iso("2026-12-19T07:03:00-03:00"), iso("2026-12-19T10:00:00-03:00"), "2026-12-23"), true);
  // Mesmo dia.
  assert.equal(h(iso("2026-12-20T07:00:00-03:00"), iso("2026-12-20T10:00:00-03:00"), "2026-12-20"), false);
});

test("resumo e painel com falha no dia, mas com um sucesso antes: a linha é a normal", async () => {
  await preparar();
  const bloqueado = { valor: false };
  const f = servidor(bloqueado);
  await rodadas(["2026-12-20T07:00"]);
  bloqueado.valor = true;
  await rodadas(["2026-12-20T07:40"]);
  // Resumo às 8h: vale a consulta das 07h00.
  fixarAgora("2026-12-20T08:00:00-03:00");
  await rotinas.rotinaResumo();
  const t = f.textos()[f.textos().length - 1];
  assert.match(t, /DJEN: consulta feita às 07h00, nenhuma publicação nova\./);
  assert.doesNotMatch(t, /sem resposta|FALHOU/);
  const n = chromeFalso.notificacoes.find((x) => x.id === "resumo-diario");
  assert.match(n.opcoes.message, /Última consulta ao DJEN às 07h00\./);
});

test("DataJud sem resposta o dia todo: nada no Telegram nem no resumo", async () => {
  await preparar({ datajudChave: "ChaveSinteticaDeTeste0123456789" }, [Object.assign(processo(P1), { ultimaVista: "2026-11-01T10:00:00Z", ultimaDescricao: "Juntada" })]);
  const f = instalarFetchFalso([
    regraDjen({ [P1]: [] }, []),
    { url: /api-publica\.datajud\.cnj\.jus\.br/, resposta: { status: 503, texto: "indisponível" } },
    ...TELEGRAM
  ]);
  const textos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url)).map((c) => c.json.text);
  for (const h of ["2026-12-20T04:00", "2026-12-20T07:00", "2026-12-20T10:00", "2026-12-20T13:00", "2026-12-20T20:30"]) {
    fixarAgora(h + ":00-03:00");
    await rotinas.rotinaDatajud({ forcar: true });
    await rotinas.rotinaDjen();
  }
  fixarAgora("2026-12-20T20:31:00-03:00");
  await rotinas.despachar("djen-aviso-dia");
  assert.equal(textos().length, 0);
  fixarAgora("2026-12-21T08:05:00-03:00");
  await rotinas.rotinaResumo();
  const resumo = textos()[textos().length - 1];
  assert.doesNotMatch(resumo, /DataJud|andamento|falhou|falha na|sem resposta/i);
});
