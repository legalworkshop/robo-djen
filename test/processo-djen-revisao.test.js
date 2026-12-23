// Revisão adversarial da 1.1.0 (desenho/relatos/processo-djen-revisao.md): aviso perdido na
// semeadura, semeadura atrasada pela rotina, origem sem o número no formato esperado, 429 além do
// prazo, tribunal sem índice no DataJud aceito, ordem da primeira consulta e lote sem alvo.
// Dados sintéticos.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, itemDjenSintetico, regraDjen } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as rotinas from "../extensao/lib/rotinas.js";
import * as processoDjen from "../extensao/lib/processoDjen.js";
import * as djen from "../extensao/lib/djen.js";
import * as H from "../extensao/lib/historico.js";
import * as m from "../extensao/lib/mensagens.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";
const AGORA = "2026-12-17T13:05:00-03:00";
const OAB = "987654/SP";
const P1 = "00043214020218260100";
const P2 = "00123452920198190001";
const ajustesOriginais = Object.assign({}, rotinas.ajustes);
const ajustesPdOriginais = Object.assign({}, processoDjen.ajustes);
let esperas = [];

/** Número CNJ sintético com dígito verificador válido (módulo 97). */
function gerarCnj(n7, ano, j, tr, origem) {
  const semDv = n7 + ano + j + tr + origem + "00";
  const dv = String(98 - Number(BigInt(semDv) % 97n)).padStart(2, "0");
  return n7 + dv + ano + j + tr + origem;
}
/** STF (J=1): sem índice público no DataJud. */
const STF = gerarCnj("0000777", "2024", "1", "00", "0000");

beforeEach(() => {
  chromeFalso.limpar();
  fixarAgora(AGORA);
  esperas = [];
  Object.assign(rotinas.ajustes, ajustesOriginais, { pausaEnvioMs: 0, escutaMaxMs: 0, pausaDjenMs: 0 });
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
    configurado: true, configuradoEm: "2026-12-01T12:00:00.000Z", pausado: false, horaResumo: 8, escutaContinua: false,
    datajudChave: "ChaveSinteticaDeTeste0123456789"
  }, extra || {}));
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
  await armazem.gravar("processos", processos || []);
  await armazem.gravar("estado", { ultimaDjenOk: "2026-12-17T10:00:00.000Z" });
}

const processo = (digitos, extra) => Object.assign({
  digitos, apelido: "", ativo: true, tribunal: "TJSP", ultimaVista: "", ultimaDescricao: "", ultimaCarga: "",
  ultimaConsulta: "", situacao: "OK", djenSemeadoEm: "2026-12-10T10:00:00.000Z"
}, extra || {});

const REGRA_DATAJUD = { url: /api-publica\.datajud\.cnj\.jus\.br/, resposta: { status: 200, json: { hits: { hits: [] } } } };
const REGRAS_TELEGRAM = [
  { url: /api\.telegram\.org\/bot[^/]+\/sendMessage/, resposta: { status: 200, json: { ok: true, result: { message_id: 1 } } } },
  { url: /api\.telegram\.org/, resposta: { status: 200, json: { ok: true, result: [] } } }
];

function servidor(porProcesso, porOab) {
  const f = instalarFetchFalso([regraDjen(porProcesso, porOab), REGRA_DATAJUD, ...REGRAS_TELEGRAM]);
  f.textos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url)).map((c) => c.json.text);
  return f;
}

// ---------------------------------------------------------------------------
// Aviso perdido na semeadura do cadastro
// ---------------------------------------------------------------------------

test("cadastro não engole a publicação com a OAB do advogado que a rotina ainda não avisou", async () => {
  await preparar([]);
  // Saiu depois da rodada das 7h; a das 13h ainda não rodou quando o advogado cadastra o processo.
  const comOab = itemDjenSintetico(990000001, "2026-12-17", { processo: P1, oab: OAB, tipo: "Intimação" });
  const semOab = itemDjenSintetico(990000002, "2026-12-16", { processo: P1, tipo: "Edital" });
  const f = servidor({ [P1]: [comOab, semOab] }, [comOab]);
  const r = await rotinas.adicionarProcesso(P1, "Caso X");
  assert.equal(r.ok, true, r.erro);
  await r.consultaDatajud;
  const vistos = await armazem.idsAvisados();
  assert.ok(vistos.has("990000002"), "a do passado, só pelo número, vira vista");
  assert.ok(!vistos.has("990000001"), "a da OAB do advogado fica para a rotina avisar");
  const rd = await rotinas.rotinaDjen();
  assert.equal(rd.novas, 1);
  assert.equal(f.textos().length, 1);
  assert.match(f.textos()[0], /Intimação/);
});

test("semeadura que falhou no cadastro: a rotina semeia depois e avisa o que saiu desde o dia do cadastro", async () => {
  await preparar([]);
  // DJEN fora no cadastro (400 não repete).
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 400 } }, REGRA_DATAJUD, ...REGRAS_TELEGRAM]);
  const r = await rotinas.adicionarProcesso(P1, "");
  assert.equal(r.ok, true);
  assert.equal(r.djen.ok, false);
  await r.consultaDatajud;
  const p = (await armazem.ler("processos"))[0];
  assert.equal(p.djenSemeadoEm, "");
  assert.ok(p.djenIncluidoEm, "data do cadastro gravada");
  soltarFetchFalso();

  // A rodada das 19h: o DJEN voltou. A publicação de antes do cadastro vira vista; a do dia do
  // cadastro em diante é avisada.
  fixarAgora("2026-12-17T19:05:00-03:00");
  const antes = itemDjenSintetico(990000011, "2026-12-10", { processo: P1, tipo: "Edital" });
  const depois = itemDjenSintetico(990000012, "2026-12-17", { processo: P1, tipo: "Despacho" });
  const f = servidor({ [P1]: [antes, depois] }, []);
  const rd = await rotinas.rotinaDjen();
  assert.equal(rd.ok, true, rd.erro);
  assert.equal(rd.processos.semeados, 1);
  assert.equal(rd.novas, 1);
  assert.match(f.textos()[0], /Despacho/);
  assert.match(f.textos()[0], /Processo acompanhado/);
  const vistos = await armazem.idsAvisados();
  assert.ok(vistos.has("990000011") && vistos.has("990000012"));
  // Na rodada seguinte, nada se repete.
  await rotinas.rotinaDjen({ forcar: true });
  assert.equal(f.textos().length, 1);
});

test("migração da 1.0.0 (sem data de cadastro): a semeadura da rotina continua sem aviso", async () => {
  const p = processo(P1);
  delete p.djenSemeadoEm;
  await preparar([p]);
  const f = servidor({ [P1]: [itemDjenSintetico(990000021, "2026-12-17", { processo: P1 })] }, []);
  const rd = await rotinas.rotinaDjen();
  assert.equal(rd.novas, 0);
  assert.equal(f.textos().length, 0);
});

// ---------------------------------------------------------------------------
// Origem pelo processo consultado
// ---------------------------------------------------------------------------

test("origem: publicação achada pelo número vale como do processo mesmo quando o DJEN não traz o número", async () => {
  await preparar([processo(P1, { apelido: "Caso Sem Número" })]);
  const it = itemDjenSintetico(990000031, "2026-12-16", { processo: P1, tipo: "Edital" });
  it.numero_processo = "";
  it.numeroprocessocommascara = "";
  const f = servidor({ [P1]: [it] }, []);
  const rd = await rotinas.rotinaDjen();
  assert.equal(rd.novas, 1);
  assert.match(f.textos()[0], /Processo acompanhado: <b>Caso Sem Número<\/b>/);
  assert.equal((await armazem.ler("publicacoes"))[0].origem, "processo");
});

// ---------------------------------------------------------------------------
// 429 cuja espera não cabe no prazo
// ---------------------------------------------------------------------------

test("429 com Retry-After além do prazo: não repete na hora e devolve limitado", async () => {
  let chamadas = 0;
  instalarFetchFalso([{ url: "comunicaapi", resposta: () => { chamadas++; return { status: 429, cabecalhos: { "Retry-After": "20" } }; } }]);
  const r = await djen.buscarPorProcesso(P1, "", "", { prazoMs: Date.now() + 30000, timeoutMs: 15000, dormir: async (ms) => { esperas.push(ms); } });
  assert.equal(r.ok, false);
  assert.equal(r.limitado, true);
  assert.equal(chamadas, 1, "nenhuma chamada repetida sem esperar");
  assert.deepEqual(esperas, []);
});

// ---------------------------------------------------------------------------
// Tribunal sem índice no DataJud
// ---------------------------------------------------------------------------

test("tribunal sem índice no DataJud: o cadastro aceita, avisa pelo DJEN e nunca consulta o DataJud", async () => {
  await preparar([]);
  const pub = itemDjenSintetico(990000041, "2026-12-01", { processo: STF, tribunal: "STF", tipo: "Intimação" });
  const f = servidor({ [STF]: [pub] }, []);
  const r = await rotinas.adicionarProcesso(STF, "Caso STF");
  assert.equal(r.ok, true, r.erro);
  assert.match(r.mensagem, /O DataJud não cobre este tribunal, então este processo fica sem linha do tempo\./);
  assert.doesNotMatch(r.mensagem, /linha do tempo do DataJud chega depois/);
  const res = await r.consultaDatajud;
  assert.deepEqual(res.naoLocalizados, []);
  let p = (await armazem.ler("processos"))[0];
  assert.equal(p.situacao, rotinas.SITUACAO_SEM_DATAJUD);
  assert.equal(p.tribunal, "STF", "a sigla vem da publicação do DJEN");
  assert.ok(p.djenSemeadoEm);
  // Ciclo e repescagem do DataJud passam por ele sem consultar nem contar falha.
  const rj = await rotinas.rotinaDatajud({ forcar: true });
  assert.equal(rj.ok, true);
  assert.equal(f.chamadas.filter((c) => /datajud/.test(c.url)).length, 0);
  p = (await armazem.ler("processos"))[0];
  assert.ok(!p.semRespostaDesde);
  assert.equal(p.situacao, rotinas.SITUACAO_SEM_DATAJUD);
  // Telas: sem linha do tempo, com a frase curta.
  const lt = await H.linhaDoTempo(STF);
  assert.equal(lt.semDatajud, true);
  assert.match(m.msgTelaProcesso(p), /O DataJud não cobre este tribunal/);
  assert.doesNotMatch(m.msgTelaProcesso(p), /O DataJud atrasa/);
  assert.match(m.msgLinhaDoTempoVazia("x", "", true), /O DataJud não cobre este tribunal/);
  // E a publicação nova sai normalmente.
  const nova = itemDjenSintetico(990000042, "2026-12-17", { processo: STF, tribunal: "STF", tipo: "Despacho" });
  servidor({ [STF]: [nova, pub] }, []);
  const rd = await rotinas.rotinaDjen();
  assert.equal(rd.novas, 1);
});

// ---------------------------------------------------------------------------
// Primeira consulta de vários: DJEN de todos antes do DataJud
// ---------------------------------------------------------------------------

test("primeira consulta de vários processos: semeia todos no DJEN antes de começar o DataJud", async () => {
  const novos = [P1, P2].map((d) => processo(d, { djenSemeadoEm: "", situacao: rotinas.SITUACAO_AGUARDANDO }));
  await preparar(novos);
  const f = servidor({ [P1]: [], [P2]: [] }, []);
  const res = await rotinas.consultarPrimeiraVez([P1, P2]);
  assert.equal(res.semeados, 2);
  const ordem = f.chamadas.map((c) => (/numeroProcesso=/.test(c.url) ? "djen" : /datajud/.test(c.url) ? "datajud" : "")).filter(Boolean);
  assert.deepEqual(ordem.slice(0, 2), ["djen", "djen"], ordem.join(","));
  assert.ok(ordem.includes("datajud"));
});

// ---------------------------------------------------------------------------
// Lote sem alvo
// ---------------------------------------------------------------------------

test("lote que ficou para a rodada seguinte sem OAB nem processo ativo: limpa e deixa de pedir rodada", async () => {
  await preparar([]);
  await armazem.gravar("oabs", []);
  await armazem.mesclarEstado({ djen: { ok: true, em: "2026-12-17T16:00:00.000Z" }, djenProcessosFaltam: [P1], djenProcessosIni: "2026-12-10" });
  const r = await rotinas.rotinaDjen();
  assert.equal(r.pulou, true);
  const e = await armazem.ler("estado");
  assert.deepEqual(e.djenProcessosFaltam, []);
  assert.equal(rotinas.deveConsultarDjen(e).motivo !== "processos por consultar", true);
});

// ---------------------------------------------------------------------------
// Limite persistente do DJEN nas consultas por número
// ---------------------------------------------------------------------------

test("limite persistente: depois de 5 rodadas do lote sem progresso vira falha do DJEN, sem aviso na hora; o dia inteiro assim dá um aviso só, no fim do dia (1.1.1)", async () => {
  await preparar([processo(P1), processo(P2)]);
  // Última consulta boa na véspera: o dia de hoje começa sem sucesso.
  await armazem.gravar("estado", { ultimaDjenOk: "2026-12-16T22:05:00.000Z" });
  let limitando = true;
  const f = instalarFetchFalso([
    { url: "comunicaapi.pje.jus.br/api/v1/comunicacao?", resposta: (url) => {
      const u = new URL(url);
      if (u.searchParams.get("numeroProcesso") && limitando) return { status: 429, cabecalhos: { "Retry-After": "1" } };
      return regraDjen({ [P1]: [], [P2]: [] }, []).resposta(url);
    } },
    ...REGRAS_TELEGRAM
  ]);
  const avisos = () => f.chamadas.filter((c) => /sendMessage/.test(c.url) && /não conseguiu falar com o DJEN hoje/.test(c.json.text));
  // Rodada cheia: a OAB responde, os processos não; o lote fica para depois, sem aviso.
  let r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.processos.faltam, 2);
  assert.equal((await armazem.ler("estado")).djenLoteSemProgresso, 1);
  // Continuações 2 a 4: ainda sem aviso, cada uma reagenda o lote em 1 minuto.
  for (let i = 2; i <= 4; i++) {
    chromeFalso.alarmes.delete("djen-lote");
    fixarAgora("2026-12-17T13:0" + (5 + i) + ":00-03:00");
    r = await rotinas.despachar("djen-lote");
    assert.equal(r.continuacao, true);
    assert.equal(r.ok, true, r.erro);
    assert.ok(chromeFalso.alarmes.has("djen-lote"));
  }
  // Quinta: falha do DJEN, sem aviso imediato e sem o alarme de 1 minuto.
  chromeFalso.alarmes.delete("djen-lote");
  fixarAgora("2026-12-17T13:10:00-03:00");
  r = await rotinas.despachar("djen-lote");
  assert.equal(r.ok, false);
  assert.match(r.erro, /O DJEN está limitando as consultas pelo número do processo, e 2 processos acompanhados ficaram sem conferência nas últimas rodadas\. O robô continua tentando\./);
  assert.equal(avisos().length, 0, "sem aviso na hora");
  assert.equal(f.chamadas.filter((c) => /sendMessage/.test(c.url)).length, 0, "nenhuma mensagem de falha");
  assert.ok(!chromeFalso.alarmes.has("djen-lote"), "volta ao alarme de 30 min");
  assert.ok(chromeFalso.alarmes.has("djen-aviso-dia"), "o aviso do fim do dia fica marcado");
  let e = await armazem.ler("estado");
  assert.equal(e.djen.ok, false);
  assert.equal(e.djenDia.sucesso, "", "a rodada com processos para depois não conta como dia bem-sucedido");
  assert.equal(rotinas.deveConsultarDjen(e).rodar, true);
  // A tarde inteira limitando: nenhum aviso até 20h30.
  for (const hora of ["13:40", "16:00", "19:00", "20:00"]) {
    fixarAgora("2026-12-17T" + hora + ":00-03:00");
    r = await rotinas.rotinaDjen();
    assert.equal(r.ok, false);
  }
  assert.equal(avisos().length, 0);
  // 20h30, ainda limitando: um aviso, com o motivo resumido.
  fixarAgora("2026-12-17T20:30:00-03:00");
  await rotinas.rotinaDjen();
  assert.equal(avisos().length, 1);
  assert.match(avisos()[0].json.text, /Foram 6 tentativas desde as 13h05, a última às 20h30, sem sucesso em nenhuma\./);
  assert.match(avisos()[0].json.text, /Motivo: o DJEN está limitando o número de consultas, e 2 processos acompanhados ficaram sem conferência\./);
  // O alarme das 20h30 e a rodada seguinte não repetem.
  assert.equal((await rotinas.despachar("djen-aviso-dia")).avisou, false);
  fixarAgora("2026-12-17T20:59:00-03:00");
  await rotinas.rotinaDjen();
  assert.equal(avisos().length, 1);
  // O DJEN volta no dia seguinte: a rodada consulta os processos e zera a contagem.
  limitando = false;
  fixarAgora("2026-12-18T07:10:00-03:00");
  r = await rotinas.rotinaDjen();
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.processos.consultados, 2);
  e = await armazem.ler("estado");
  assert.equal(e.djenLoteSemProgresso, 0);
  assert.deepEqual(e.djenProcessosFaltam, []);
  assert.equal(avisos().length, 1);
});

// ---------------------------------------------------------------------------
// Cota do chrome.storage.local
// ---------------------------------------------------------------------------

/** Faz o storage.local falso recusar gravações que passem de cota bytes (soma do JSON das chaves). */
function limitarCota(cota, sempreRecusar) {
  const local = globalThis.chrome.storage.local;
  const original = local.set;
  local.set = async (obj) => {
    const atual = await local.get(null);
    const depois = Object.assign({}, atual, obj);
    const total = Object.entries(depois).reduce((t, [k, v]) => t + k.length + Buffer.byteLength(JSON.stringify(v)), 0);
    if ((sempreRecusar && sempreRecusar(obj)) || total > cota) throw new Error("QUOTA_BYTES quota exceeded");
    return original.call(local, obj);
  };
  return () => { local.set = original; };
}

test("orçamento de armazenamento: os tetos, no pior caso, somam até 6 MB dos 10 MB da cota", async () => {
  const L = armazem.LIMITES;
  const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
  // Publicação avisada no pior caso: resumo no teto, com acento, e campos longos.
  await armazem.registrarPublicacao({
    id: "999999999", dataDisponibilizacao: "2026-12-17", tribunal: "TJMSP", processo: "0000000-00.0000.0.00.0000",
    tipo: "Intimação ".repeat(6), orgao: "Órgão ".repeat(40), classe: "Ação ".repeat(30), texto: "ação ".repeat(400),
    linkCertidao: djen.URL_BASE + "/" + "h".repeat(40) + "/certidao", oabs: ["123456/SP", "654321/RJ", "111111/MG"]
  }, new Date().toISOString(), "processo");
  const pub = (await armazem.ler("publicacoes"))[0];
  const registro = { quando: new Date().toISOString(), rotina: "djen", resultado: "falha", detalhe: "é".repeat(L.detalheRegistro) };
  const total = L.historico.bytes + L.andamentos.bytes + L.processosDjen.bytes
    + L.publicacoes * (bytes(pub) + 1)
    + L.registro * (bytes(registro) + 1)
    + L.idsAvisados * (bytes("9999999999") + 1)
    + 200 * 1024; // config, estado, oabs, 50 processos, conversa
  assert.ok(total <= 6 * 1024 * 1024, "pior caso: " + (total / 1024 / 1024).toFixed(2) + " MB");
  assert.ok(armazem.COTA_BYTES - total >= 4 * 1024 * 1024 - 1, "folga de pelo menos 4 MB");
});

test("cota estourada ao gravar o aviso: apaga o cache descartável e grava o id", async () => {
  await preparar([]);
  await armazem.gravar("historico", { porOab: {}, itens: [{ id: "x", texto: "y".repeat(200000) }] });
  const atual = Object.entries(await globalThis.chrome.storage.local.get(null)).reduce((t, [k, v]) => t + k.length + Buffer.byteLength(JSON.stringify(v)), 0);
  const soltar = limitarCota(atual + 50);
  try {
    const reg = await armazem.registrarPublicacao(djen.normalizar(itemDjenSintetico(990000051, "2026-12-17", { processo: P1 })), new Date().toISOString(), "oab");
    assert.equal(reg.ok, true);
    assert.ok((await armazem.ler("idsAvisados")).includes("990000051"));
    assert.equal((await globalThis.chrome.storage.local.get("historico")).historico, undefined, "o cache do histórico saiu");
    assert.ok((await armazem.ler("registro")).some((x) => /cache historico foi apagado/.test(x.detalhe)));
  } finally {
    soltar();
  }
});

test("cota estourada mesmo sem os caches: o aviso enviado não se repete e a rodada para de avisar", async () => {
  await preparar([]);
  const a = itemDjenSintetico(990000061, "2026-12-16", { processo: P1, oab: OAB, tipo: "Intimação" });
  const b = itemDjenSintetico(990000062, "2026-12-17", { processo: P2, oab: OAB, tipo: "Despacho" });
  const f = servidor({}, [a, b]);
  const soltar = limitarCota(Infinity, (obj) => "idsAvisados" in obj);
  try {
    const r = await rotinas.rotinaDjen();
    const avisos = () => f.textos().filter((t) => /Intimação|Despacho/.test(t) && !/não avisadas/.test(t));
    assert.equal(avisos().length, 1, "parou depois da primeira");
    assert.equal(r.pendentes, 1);
    assert.equal(r.falhaEnvio, m.ERRO_SEM_ESPACO);
    assert.ok(f.textos().some((t) => /Publicações encontradas, mas não avisadas/.test(t) && /sem espaço/.test(t)));
    // Rodada seguinte: a primeira não sai de novo (o id ficou na memória); a segunda sai.
    fixarAgora("2026-12-17T13:40:00-03:00");
    await rotinas.rotinaDjen();
    const textos = avisos();
    assert.equal(textos.filter((t) => /Intimação/.test(t)).length, 1, "sem reaviso");
    assert.equal(textos.filter((t) => /Despacho/.test(t)).length, 1);
  } finally {
    soltar();
    armazem._limparMemoria();
  }
});
