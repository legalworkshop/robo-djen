// Processo acompanhado pelo DJEN, pelo número (1.1.0, desenho/contrato-processo-djen.md): aviso
// único com a OAB, origem na mensagem, semeadura, migração da 1.0.0, lote no limite da API, cache
// por processo com teto, DataJud silencioso e resumo por origem. Dados sintéticos.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson, itemDjenSintetico, regraDjen, respostaDjenSintetica } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import * as processoDjen from "../extensao/lib/processoDjen.js";
import * as djen from "../extensao/lib/djen.js";
import * as H from "../extensao/lib/historico.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";
const AGORA = "2026-12-17T13:05:00-03:00";
const OAB = "987654/SP";
const P1 = "00043214020218260100";
const P2 = "00123452920198190001";
const ajustesOriginais = Object.assign({}, rotinas.ajustes);
const ajustesPdOriginais = Object.assign({}, processoDjen.ajustes);
let esperas = [];

beforeEach(() => {
  chromeFalso.limpar();
  fixarAgora(AGORA);
  esperas = [];
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, escutaMaxMs: 0 });
  Object.assign(processoDjen.ajustes, ajustesPdOriginais, { dormir: async (ms) => { esperas.push(ms); } });
});
afterEach(() => {
  soltarFetchFalso();
  soltarAgora();
  Object.assign(rotinas.ajustes, ajustesOriginais);
  Object.assign(processoDjen.ajustes, ajustesPdOriginais);
});

async function preparar(processos, extra) {
  await armazem.gravar("config", Object.assign({
    token: TOKEN, chatId: 111, telegramAtivo: true, notificacoesNavegador: true,
    configurado: true, configuradoEm: "2026-12-01T12:00:00.000Z", pausado: false, horaResumo: 8, escutaContinua: false
  }, extra || {}));
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
  await armazem.gravar("processos", processos || []);
  // A janela das 13h ainda não foi consultada.
  await armazem.gravar("estado", { ultimaDjenOk: "2026-12-17T10:00:00.000Z" });
}

const processo = (digitos, extra) => Object.assign({
  digitos, apelido: "", ativo: true, tribunal: "TJSP", ultimaVista: "", ultimaDescricao: "", ultimaCarga: "",
  ultimaConsulta: "", situacao: "OK", djenSemeadoEm: "2026-12-10T10:00:00.000Z"
}, extra || {});

function servidor(porProcesso, porOab, contador) {
  const f = instalarFetchFalso([
    regraDjen(porProcesso, porOab, contador),
    { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } },
    { url: /api\.telegram\.org\/bot[^/]+\/getUpdates/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  f.textos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url)).map((c) => c.json.text);
  f.porProcesso = () => f.chamadas.filter((c) => /numeroProcesso=/.test(c.url)).map((c) => new URL(c.url).searchParams.get("numeroProcesso"));
  return f;
}

// ---------------------------------------------------------------------------
// Aviso único e origem
// ---------------------------------------------------------------------------

test("aviso único: a publicação achada pela OAB e pelo número sai uma vez; a achada só pelo número traz a origem", async () => {
  await preparar([processo(P1, { apelido: "Caso Silva" })]);
  const comOab = itemDjenSintetico(910000001, "2026-12-16", { processo: P1, oab: OAB, tipo: "Intimação" });
  const semOab = itemDjenSintetico(910000002, "2026-12-16", { processo: P1, tipo: "Edital" });
  const f = servidor({ [P1]: [comOab, semOab] }, [comOab]);
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.novas, 2);
  assert.deepEqual(f.porProcesso(), [P1]);
  const textos = f.textos();
  assert.equal(textos.length, 2, "uma mensagem por publicação, sem repetir");
  const tOab = textos.find((t) => t.includes("Intimação"));
  const tProc = textos.find((t) => t.includes("Edital"));
  assert.match(tOab, /Processo acompanhado: <b>Caso Silva<\/b>/);
  assert.doesNotMatch(tOab, /não está entre os destinatários/);
  assert.match(tProc, /Processo acompanhado: <b>Caso Silva<\/b>/);
  assert.match(tProc, /A sua OAB não está entre os destinatários; o robô achou a publicação pelo número do processo\./);
  const n = chromeFalso.notificacoes.find((x) => x.id === "pub-910000002");
  assert.match(n.opcoes.message, /^Processo acompanhado: Caso Silva/);
  const pubs = await armazem.ler("publicacoes");
  assert.deepEqual(pubs.map((p) => [p.id, p.origem]).sort(), [["910000001", "oab"], ["910000002", "processo"]]);
  assert.deepEqual([...(await armazem.idsAvisados())].sort(), ["910000001", "910000002"]);
  // A rodada seguinte não repete nenhuma das duas.
  await rotinas.rotinaDjen({ forcar: true });
  assert.equal(f.textos().length, 2);
  // O cache do processo guardou as duas, para o histórico.
  const cache = await processoDjen.doProcesso(P1);
  assert.deepEqual(cache.itens.map((i) => i.id), ["910000002", "910000001"]);
  assert.equal(cache.itens[0].avisadoEm, new Date(AGORA).toISOString());
});

test("publicação pela OAB de processo não acompanhado não ganha a linha de processo acompanhado", async () => {
  await preparar([processo(P1)]);
  const outra = itemDjenSintetico(910000010, "2026-12-16", { processo: P2, oab: OAB });
  const f = servidor({ [P1]: [] }, [outra]);
  await rotinas.rotinaDjen();
  assert.equal(f.textos().length, 1);
  assert.doesNotMatch(f.textos()[0], /Processo acompanhado/);
  assert.equal((await armazem.ler("publicacoes"))[0].origem, "oab");
});

test("só processos, sem OAB: a rotina consulta pelo número e avisa", async () => {
  await preparar([processo(P1)]);
  await armazem.gravar("oabs", []);
  const nova = itemDjenSintetico(910000020, "2026-12-16", { processo: P1 });
  const f = servidor({ [P1]: [nova] }, []);
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.novas, 1);
  assert.equal(f.chamadas.filter((c) => /numeroOab=/.test(c.url)).length, 0);
  assert.match(f.textos()[0], /Processo acompanhado: <b>0004321-40\.2021\.8\.26\.0100<\/b>/);
});

// ---------------------------------------------------------------------------
// Semeadura e migração
// ---------------------------------------------------------------------------

test("migração da 1.0.0: o primeiro ciclo semeia todos os processos sem aviso; o seguinte avisa só a nova", async () => {
  const antigos = [P1, P2].map((d) => processo(d, { djenSemeadoEm: undefined }));
  for (const p of antigos) delete p.djenSemeadoEm;
  await preparar(antigos);
  const passado = {
    [P1]: [itemDjenSintetico(920000001, "2026-12-15", { processo: P1 }), itemDjenSintetico(920000002, "2026-03-02", { processo: P1 })],
    [P2]: [itemDjenSintetico(920000003, "2026-12-01", { processo: P2 })]
  };
  const f = servidor(passado, []);
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.novas, 0, "migração não despeja o passado");
  assert.equal(r.processos.semeados, 2);
  assert.equal(f.textos().length, 0);
  const procs = await armazem.ler("processos");
  assert.ok(procs.every((p) => p.djenSemeadoEm));
  assert.equal(procs.find((p) => p.digitos === P1).djenTotal, 2);
  // Só as recentes (31 dias) entram nos vistos; a de março nunca cairia na janela de busca.
  assert.deepEqual([...(await armazem.idsAvisados())].sort(), ["920000001", "920000003"]);

  passado[P2].push(itemDjenSintetico(920000004, "2026-12-17", { processo: P2, tipo: "Despacho" }));
  fixarAgora("2026-12-17T19:05:00-03:00");
  const r2 = await rotinas.rotinaDjen();
  assert.equal(r2.novas, 1);
  assert.equal(f.textos().length, 1);
  assert.match(f.textos()[0], /Despacho/);
});

test("migração: publicação nova que a OAB acha na mesma rodada da semeadura é avisada, não engolida", async () => {
  const p = processo(P1);
  delete p.djenSemeadoEm;
  await preparar([p]);
  const nova = itemDjenSintetico(920000010, "2026-12-17", { processo: P1, oab: OAB });
  const velha = itemDjenSintetico(920000011, "2026-12-11", { processo: P1 });
  const f = servidor({ [P1]: [nova, velha] }, [nova]);
  const r = await rotinas.rotinaDjen();
  assert.equal(r.novas, 1);
  assert.equal(f.textos().length, 1);
  assert.match(f.textos()[0], /Processo acompanhado/);
  assert.ok((await armazem.idsAvisados()).has("920000011"), "a do passado, só pelo número, vira vista");
});

test("semear: conta pelo count da API, guarda até 30 e faz a segunda consulta quando há mais de 100 recentes", async () => {
  await preparar([processo(P1, { djenSemeadoEm: "" })]);
  const muitas = Array.from({ length: 130 }, (_, i) => itemDjenSintetico(930000000 + i, "2026-12-" + String(1 + (i % 16)).padStart(2, "0"), { processo: P1 }));
  const contador = {};
  servidor({ [P1]: muitas }, [], contador);
  const s = await processoDjen.semear(P1);
  assert.equal(s.ok, true);
  assert.equal(s.total, 130);
  assert.equal(s.chamadas, 2, "a primeira página veio cheia de recentes: segunda consulta com datas");
  assert.equal(contador.processo, 3, "segunda consulta com 2 páginas");
  assert.equal((await armazem.idsAvisados()).size, 130);
  const cache = (await armazem.ler("processosDjen"))[P1];
  assert.equal(cache.itens.length, armazem.LIMITES.processosDjen.itens);
  assert.equal(cache.itens.length, 30);
  assert.equal(cache.total, 130);
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.djenTotal, 130);
  assert.equal(p.djenUltima.data, "2026-12-16");
});

test("semear com o DJEN fora: não marca nada e não grava djenSemeadoEm (a rotina tenta de novo)", async () => {
  await preparar([processo(P1, { djenSemeadoEm: "" })]);
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 400 } }]);
  const s = await processoDjen.semear(P1);
  assert.equal(s.ok, false);
  assert.match(s.erro, /recusou/);
  assert.equal((await armazem.ler("processos"))[0].djenSemeadoEm, "");
  assert.equal((await armazem.idsAvisados()).size, 0);
});

// ---------------------------------------------------------------------------
// Limite da API e lotes
// ---------------------------------------------------------------------------

/** 50 processos sintéticos válidos de tribunal coberto (TJSP). */
function cinquenta() {
  const lista = [];
  for (let n = 0; lista.length < 50; n++) {
    const base = String(100000 + n).padStart(7, "0") + "00" + "2024" + "8" + "26" + "0100";
    // Dígito verificador pelo módulo 97 (o mesmo do util.cnjValido).
    const semDv = base.slice(0, 7) + base.slice(9) + "00";
    const dv = String(98 - Number(BigInt(semDv) % 97n)).padStart(2, "0");
    lista.push(base.slice(0, 7) + dv + base.slice(9));
  }
  return lista;
}

test("50 processos: cabem numa rodada, espaçados, e a espera longa entra quando o limite está acabando", async () => {
  const digitos = cinquenta();
  await preparar(digitos.map((d) => processo(d)));
  let restante = 20;
  let chamadas = 0;
  let vistas = 0;
  instalarFetchFalso([
    { url: "comunicaapi.pje.jus.br/api/v1/comunicacao?", resposta: () => {
      chamadas++;
      // A janela da API se renova durante a espera longa (medido: menos de 30 s).
      if (esperas.slice(vistas).includes(900)) restante = 20;
      vistas = esperas.length;
      restante -= 1;
      if (restante < 0) return { status: 429, cabecalhos: { "Retry-After": "1" } };
      return respostaDjenSintetica([], { "X-RateLimit-Limit": "20", "X-RateLimit-Remaining": String(restante) });
    } },
    { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  rotinas.ajustes.pausaDjenMs = 7;
  rotinas.ajustes.esperaLimiteDjenMs = 900;
  const r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.processos.consultados, 50);
  assert.equal(r.processos.faltam, 0);
  assert.equal(chamadas, 51, "uma pela OAB e uma por processo");
  // Pausa curta entre processos; a longa quando sobram 3 ou menos chamadas na janela.
  assert.equal(esperas.length, 49);
  assert.ok(esperas.includes(7) && esperas.includes(900));
  const longas = esperas.filter((ms) => ms === 900).length;
  assert.ok(longas >= 2 && longas <= 4, "espera longa a cada janela: " + longas);
  // Orçamento: com as pausas reais (0,3 s e 12 s) e 0,3 s por chamada, a rodada fica bem abaixo do
  // prazo de 4,5 min do service worker.
  const realMs = 49 * 300 + longas * 12000 + 51 * 300;
  assert.ok(realMs < rotinas.ajustes.prazoDjenMs - rotinas.MARGEM_PROCESSO_MS, "orçamento: " + realMs);
});

test("429 com Retry-After: espera o que o DJEN pede e segue; se o limite persiste, o resto vai para o lote seguinte", async () => {
  const digitos = cinquenta().slice(0, 6);
  await preparar(digitos.map((d) => processo(d)));
  let n = 0;
  instalarFetchFalso([
    { url: "comunicaapi.pje.jus.br/api/v1/comunicacao?", resposta: (url) => {
      const num = new URL(url).searchParams.get("numeroProcesso");
      if (!num) return respostaDjenSintetica([]);
      n++;
      // 2º processo: um 429 e depois responde; a partir do 4º, só 429.
      if (num === digitos[1] && n === 2) return { status: 429, cabecalhos: { "Retry-After": "7" } };
      if (digitos.indexOf(num) >= 3) return { status: 429, cabecalhos: { "Retry-After": "2" } };
      return respostaDjenSintetica([itemDjenSintetico(940000000 + n, "2026-12-16", { processo: num })]);
    } },
    { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } }
  ]);
  rotinas.ajustes.pausaDjenMs = 0;
  const r = await rotinas.rotinaDjen();
  assert.ok(esperas.includes(7000), "obedece o Retry-After de 7 s: " + esperas);
  assert.ok(esperas.includes(2000), "e o de 2 s: " + esperas);
  assert.equal(r.processos.consultados, 3);
  assert.equal(r.processos.faltam, 3);
  assert.equal(r.novas, 3, "o que veio antes do limite é avisado");
  const e = await armazem.ler("estado");
  assert.deepEqual(e.djenProcessosFaltam, digitos.slice(3));
  assert.ok(e.djenProcessosIni);
  assert.ok(chromeFalso.alarmes.has("djen-lote"), "alarme do lote seguinte em 1 minuto");
  assert.equal(chromeFalso.alarmes.get("djen-lote").delayInMinutes, 1);

  // Lote seguinte: o alarme djen-lote continua só os processos que faltaram, sem refazer a OAB.
  soltarFetchFalso();
  const f2 = servidor(Object.fromEntries(digitos.map((d, i) => [d, [itemDjenSintetico(950000000 + i, "2026-12-16", { processo: d })]])), []);
  fixarAgora("2026-12-17T13:07:00-03:00");
  const r2 = await rotinas.despachar("djen-lote");
  assert.equal(r2.continuacao, true);
  assert.equal(f2.chamadas.filter((c) => /numeroOab=/.test(c.url)).length, 0);
  assert.deepEqual(f2.porProcesso(), digitos.slice(3));
  assert.equal(r2.novas, 3);
  const e2 = await armazem.ler("estado");
  assert.deepEqual(e2.djenProcessosFaltam, []);
  assert.equal(e2.ultimaDjenOk, e.ultimaDjenOk, "a continuação não move a fronteira da janela");
});

test("restanteDoLimite lê o cabeçalho sem diferenciar maiúsculas; buscarPorProcesso exige 20 dígitos e manda o número", async () => {
  assert.equal(djen.restanteDoLimite({ "x-ratelimit-remaining": "4" }), 4);
  assert.equal(djen.restanteDoLimite({}), null);
  const f = instalarFetchFalso([regraDjen({ [P1]: [itemDjenSintetico(1, "2026-12-01", { processo: P1 })] }, [])]);
  const r = await djen.buscarPorProcesso("0004321-40.2021.8.26.0100");
  assert.equal(r.ok, true);
  assert.equal(r.total, 1);
  assert.match(f.chamadas[0].url, /numeroProcesso=00043214020218260100&pagina=1&itensPorPagina=100$/);
  const invalido = await djen.buscarPorProcesso("123");
  assert.equal(invalido.ok, false);
});

// ---------------------------------------------------------------------------
// Cache por processo
// ---------------------------------------------------------------------------

test("cache por processo: teto de 30 por processo, texto limitado, processo que sai do acompanhamento sai do cache", async () => {
  await preparar([processo(P1), processo(P2)]);
  const pubs = Array.from({ length: 40 }, (_, i) => djen.normalizar(itemDjenSintetico(960000000 + i, "2026-11-" + String(1 + (i % 28)).padStart(2, "0"), { processo: P1, texto: "x".repeat(5000) })));
  await processoDjen.guardar(P1, pubs, { total: 40 });
  await processoDjen.guardar(P2, [djen.normalizar(itemDjenSintetico(970000001, "2026-12-01", { processo: P2 }))]);
  let mapa = await armazem.ler("processosDjen");
  assert.equal(mapa[P1].itens.length, 30);
  assert.equal(mapa[P1].total, 40);
  assert.ok(mapa[P1].itens.every((it) => it.texto.length <= armazem.LIMITES.processosDjen.texto));
  assert.ok(mapa[P1].itens.every((it) => it.textoCortado));
  // Mais recente primeiro.
  assert.ok(mapa[P1].itens[0].data >= mapa[P1].itens[29].data);
  // P2 deixa de ser acompanhado: some na próxima gravação.
  await armazem.gravar("processos", [processo(P1)]);
  await processoDjen.guardar(P1, []);
  mapa = await armazem.ler("processosDjen");
  assert.deepEqual(Object.keys(mapa), [P1]);
});

test("cache por processo: teto em bytes corta primeiro os textos mais antigos, e o processo atual por último", () => {
  const mapa = {};
  for (const d of [P1, P2]) {
    mapa[d] = { consultadoEm: "2026-12-17T10:00:00.000Z", total: 30, itens: Array.from({ length: 30 }, (_, i) => ({ id: d + i, data: "2026-12-" + String(1 + (i % 28)).padStart(2, "0"), texto: "y".repeat(3000), trecho: "t" })) };
  }
  const limite = armazem.LIMITES.processosDjen.bytes;
  armazem.LIMITES.processosDjen.bytes = 120000;
  try {
    const r = processoDjen.aparar(mapa, P1);
    assert.ok(JSON.stringify(r).length <= 120000);
    const comTexto = (d) => r[d].itens.filter((it) => it.texto).length;
    assert.ok(comTexto(P1) >= comTexto(P2), "o processo atual perde por último");
  } finally {
    armazem.LIMITES.processosDjen.bytes = limite;
  }
});

// ---------------------------------------------------------------------------
// DataJud silencioso e resumo por origem
// ---------------------------------------------------------------------------

test("DataJud silencioso: andamento novo não gera mensagem nem notificação; a linha do tempo guardada é atualizada", async () => {
  await preparar([processo(P1, { apelido: "Caso A", ultimaVista: "2020-01-01T00:00:00.000Z" })], { datajudChave: "ChaveSinteticaDeTeste0123456789" });
  const f = instalarFetchFalso([
    { url: /api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9]+\/_search/, resposta: { status: 200, json: fixtureJson("datajud_amostra.json") } },
    { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
  ]);
  const r = await rotinas.rotinaDatajud();
  assert.equal(r.ok, true);
  assert.equal(f.chamadas.filter((c) => /sendMessage/.test(c.url)).length, 0);
  assert.equal(chromeFalso.notificacoes.length, 0);
  assert.equal((await armazem.ler("estado")).datajud.comNovidade, 1, "a contagem fica para o /situacao");
  const p = (await armazem.ler("processos"))[0];
  assert.notEqual(p.ultimaVista, "2020-01-01T00:00:00.000Z");
  const lt = await H.linhaDoTempo(P1);
  assert.equal(lt.guardado, true);
  assert.ok(lt.movimentos.length > 0);
});

test("resumo diário: publicações do dia por origem, sem DataJud", async () => {
  await preparar([processo(P1)]);
  await armazem.gravar("estado", { ultimaDjenOk: new Date(AGORA).toISOString(), djen: { em: new Date(AGORA).toISOString(), ok: true, novas: 3 }, datajud: { em: new Date(AGORA).toISOString(), ok: false, consultados: 0, comNovidade: 2 } });
  const hojeIso = new Date(AGORA).toISOString();
  await armazem.gravar("publicacoes", [
    { id: "1", avisadoEm: hojeIso, origem: "oab" }, { id: "2", avisadoEm: hojeIso, origem: "processo" },
    { id: "3", avisadoEm: hojeIso }, { id: "4", avisadoEm: "2026-12-16T12:00:00.000Z", origem: "processo" }
  ]);
  const f = servidor({}, []);
  fixarAgora("2026-12-17T18:05:00-03:00");
  await rotinas.rotinaResumo();
  const t = f.textos().find((x) => /^<b>Resumo de/.test(x));
  assert.match(t, /3 publicações novas avisadas \(2 pela OAB, 1 em processos acompanhados\)\./);
  assert.doesNotMatch(t, /DataJud|andamento/);
  const conta = await rotinas.contagemDeHoje();
  assert.deepEqual(conta, { total: 3, oab: 2, processo: 1 });
});

test("histórico: filtro de origem separa minha OAB e processos acompanhados; a mistura junta as duas", async () => {
  await preparar([processo(P1, { apelido: "Caso" })]);
  const pelaOab = itemDjenSintetico(980000001, "2026-12-16", { processo: P2, oab: OAB });
  const peloNumero = itemDjenSintetico(980000002, "2026-12-15", { processo: P1 });
  servidor({ [P1]: [peloNumero] }, [pelaOab]);
  await processoDjen.guardar(P1, [djen.normalizar(peloNumero)], { total: 1 });
  const so = await H.paginaPublicacoes({ pagina: 0, tamanho: 10, filtro: { origem: "processos" } });
  assert.equal(so.porProcesso, true);
  assert.deepEqual(so.itens.map((i) => i.id), ["980000002"]);
  assert.equal(so.itens[0].apelido, "Caso");
  assert.equal(so.itens[0].daMinhaOab, false);
  const oab = await H.paginaPublicacoes({ pagina: 0, tamanho: 10, filtro: { origem: "oab" } });
  assert.ok(oab.itens.every((i) => i.id !== "980000002"));
  assert.ok(oab.itens.some((i) => i.id === "980000001"));
  const todas = await H.paginaPublicacoes({ pagina: 0, tamanho: 10, filtro: {} });
  assert.deepEqual(todas.itens.slice(0, 2).map((i) => i.id), ["980000001", "980000002"]);
  const filtros = await H.filtrosDisponiveis();
  assert.equal(filtros.temProcessos, true);
  // O item do processo abre pelo id (botões do Telegram).
  assert.equal((await H.itemPorId("980000002")).id, "980000002");
});
