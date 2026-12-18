// fluxo.test.js: o robô de ponta a ponta, com o chrome e o fetch falsos.
//
// O service worker de verdade (background.js) é carregado e recebe os eventos pelos ouvintes que
// ele registrou: instalação, alarmes, clique na notificação e as mensagens que as telas mandam por
// chrome.runtime.sendMessage. O assistente da página de opções é refeito com as mesmas funções e
// as mesmas gravações de opcoes.js (telas-util.js: aplicarConexao, oabsDoRascunho e
// aplicarConclusao), porque a página precisa de DOM. Telegram, DJEN e DataJud são servidores
// falsos: nenhuma chamada sai da máquina.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson, fixtureTexto, VIVO, VIVO_OAB, VIVO_UF } from "./simulacoes.js";

const chromeFalso = instalarChromeFalso();
const TOKEN = "123456789:AAH_tokenSinteticoDoFluxo_0123456789ab";
const DONO = 111;
const ESTRANHO = 999;
const P1 = "00043214020218260100"; // TJSP, fixture do DataJud
const CNJ1 = "0004321-40.2021.8.26.0100";
const P2 = "00123452920198190001"; // TJRJ
const CNJ2 = "0012345-29.2019.8.19.0001";
const iso = (s) => new Date(s).toISOString();

// ---------------------------------------------------------------------------
// Servidores falsos
// ---------------------------------------------------------------------------

/** Telegram com fila de mensagens e semântica de offset do getUpdates. */
function telegramFalso() {
  const fila = [];
  const enviadas = [];
  const chamadas = [];
  let proximo = 700;
  function receber(chatId, texto, tipo, nome) {
    const id = proximo++;
    fila.push({
      update_id: id,
      message: { message_id: id, date: 0, chat: { id: chatId, type: tipo || "private" }, from: { id: chatId, first_name: nome || "Ana" }, text: texto }
    });
  }
  const regra = {
    url: /^https:\/\/api\.telegram\.org\/bot[^/]+\/\w+$/,
    resposta: (url, op) => {
      const metodo = /\/(\w+)$/.exec(url)[1];
      const corpo = JSON.parse(op.body || "{}");
      chamadas.push(metodo);
      if (!url.includes("/bot" + TOKEN + "/")) return { status: 401, json: { ok: false, error_code: 401, description: "Unauthorized" } };
      switch (metodo) {
        case "getMe": return { status: 200, json: { ok: true, result: { id: 42, is_bot: true, first_name: "Robô da Ana", username: "robo_da_ana_bot" } } };
        case "deleteWebhook": return { status: 200, json: { ok: true, result: true } };
        case "getUpdates": {
          const offset = Number(corpo.offset || 0);
          // Pedir a partir de um offset confirma (descarta) tudo o que veio antes, como no Telegram.
          while (fila.length && fila[0].update_id < offset) fila.shift();
          return { status: 200, json: { ok: true, result: fila.slice(0, corpo.limit || 100) } };
        }
        case "sendMessage":
          enviadas.push({ chatId: corpo.chat_id, texto: corpo.text, botoes: corpo.reply_markup ? corpo.reply_markup.inline_keyboard : null });
          return { status: 200, json: { ok: true, result: { message_id: enviadas.length } } };
        default: return { status: 404, json: { ok: false, description: "Not Found" } };
      }
    }
  };
  return { regra, receber, enviadas, chamadas, para: (chat) => enviadas.filter((e) => String(e.chatId) === String(chat)) };
}

const tg = telegramFalso();
const servidor = {
  djenItens: [],
  datajud: { status: 200, json: fixtureJson("datajud_amostra.json") }
};

/** DJEN falso: pela OAB, todos os itens; pelo número do processo (1.1.0), só os daquele processo. */
function respostaDjen(url) {
  const numero = new URL(url).searchParams.get("numeroProcesso");
  const itens = numero ? servidor.djenItens.filter((it) => it.numero_processo === numero) : servidor.djenItens;
  return { status: 200, json: { status: "success", message: "ok", count: itens.length, items: itens } };
}

/** Espera a consulta em segundo plano (DataJud depois do cadastro) chegar à condição, até 3 s. */
async function esperarAte(condicao) {
  for (let i = 0; i < 300; i++) {
    if (await condicao()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
}

let fetchFalso;
let telegram;
let djen;
let mensagens;
let armazem;
let rotinas;
let T;

before(async () => {
  fetchFalso = instalarFetchFalso([
    tg.regra,
    { url: "https://comunicaapi.pje.jus.br/api/v1/comunicacao?", metodo: "GET", resposta: respostaDjen },
    { url: "https://datajud-wiki.cnj.jus.br/api-publica/acesso", resposta: { status: 200, texto: fixtureTexto("datajud_chave_wiki.html") } },
    { url: /^https:\/\/api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9-]+\/_search$/, metodo: "POST", resposta: () => servidor.datajud }
  ]);
  fixarAgora("2026-12-17T09:50:00-03:00");
  telegram = await import("../extensao/lib/telegram.js");
  djen = await import("../extensao/lib/djen.js");
  mensagens = await import("../extensao/lib/mensagens.js");
  armazem = await import("../extensao/lib/armazem.js");
  rotinas = await import("../extensao/lib/rotinas.js");
  T = await import("../extensao/telas-util.js");
  rotinas.ajustes.pausaEnvioMs = 0;
  rotinas.ajustes.escutaMaxMs = 0; // sem escuta ativa: cada disparo de "comandos" lê uma vez (o laço tem teste próprio)
  telegram.ajustes.esperar = async () => {};
  await import("../extensao/background.js");
});

after(() => { soltarFetchFalso(); soltarAgora(); });

// ---------------------------------------------------------------------------
// Atalhos
// ---------------------------------------------------------------------------

/** Dispara um alarme pelo ouvinte que o background.js registrou e espera a rotina terminar. */
async function disparar(nome) {
  assert.ok(chromeFalso.alarmes.has(nome) || nome === "djen-startup", "alarme não instalado: " + nome);
  const ouvinte = chromeFalso.ouvintes.alarme[0];
  return ouvinte({ name: nome, scheduledTime: Date.now() });
}

/** Mensagem de uma tela ao service worker. */
const pedir = (msg) => chrome.runtime.sendMessage(msg);

/** Rascunho do assistente, gravado como opcoes.js grava (salvarRascunho). */
let rascunho = {};
async function salvarRascunho(parcial) {
  rascunho = Object.assign({}, rascunho, parcial);
  await armazem.atualizar("config", (c) => { c.rascunho = Object.assign({}, c.rascunho, parcial); return c; });
}
const mudarConfig = (fn) => armazem.atualizar("config", (c) => { fn(c); return c; });

const chamadasA = (re) => fetchFalso.chamadas.filter((c) => re.test(c.url)).length;

// ---------------------------------------------------------------------------
// O fluxo
// ---------------------------------------------------------------------------

test("fluxo: instalação abre o assistente e instala os quatro alarmes", async () => {
  await chromeFalso.ouvintes.aoInstalar[0]({ reason: "install" });
  assert.equal(chromeFalso.contadores.openOptionsPage, 1);
  const periodos = Object.fromEntries([...chromeFalso.alarmes.entries()].map(([n, a]) => [n, a.periodInMinutes]));
  assert.deepEqual(periodos, { comandos: 0.5, djen: 30, datajud: 60, resumo: 30 });
  // Antes de configurar, nenhuma rotina faz nada nem chama a rede.
  for (const nome of ["comandos", "djen", "datajud", "resumo"]) {
    const r = await disparar(nome);
    assert.equal(r.pulou, true, nome);
  }
  assert.equal(fetchFalso.chamadas.length, 0);
  const painel = await pedir({ tipo: "estado" });
  assert.equal(painel.configurado, false);
});

test("fluxo: assistente concluído com OAB testada e Telegram conectado por código de uso único", async () => {
  fixarAgora("2026-12-17T10:00:00-03:00");
  // Passo 1: aceite.
  await salvarRascunho({ aceite: true, aceiteEm: iso("2026-12-17T10:00:00-03:00"), passo: 2 });

  // Passo 2: testar a OAB direto da página (últimos 30 dias) e adicionar.
  const v = T.validarOab("987.654", "sp");
  assert.equal(v.ok, true);
  const hoje = T.dataSp(new Date("2026-12-17T10:00:00-03:00"));
  const teste = await djen.buscarPorOab(v.oab, v.uf, T.somarDias(hoje, -30), hoje);
  assert.equal(teste.ok, true);
  assert.match(fetchFalso.chamadas.at(-1).url, /numeroOab=987654&ufOab=SP&dataDisponibilizacaoInicio=2026-11-17&dataDisponibilizacaoFim=2026-12-17/);
  assert.match(T.resumoTeste(teste.itens.length, teste.parcial, v.oab, v.uf), /não há publicações/);
  const lista = T.adicionarOabNaLista(rascunho.oabs || [], v.oab, v.uf);
  await salvarRascunho({ oabs: lista.lista, totalTeste: teste.itens.length, passo: 3 });

  // Passo 3: token, Verificar (getMe e deleteWebhook) e link com o código.
  const f = T.validarFormatoToken("  " + TOKEN + "  ");
  assert.equal(f.ok, true);
  const me = await telegram.getMe(f.token);
  assert.equal(me.ok, true);
  assert.equal((await telegram.deleteWebhook(f.token)).ok, true);
  const bot = { token: f.token, nome: me.result.first_name, usuario: me.result.username, codigo: T.novoCodigo(), offset: 0 };
  await salvarRascunho({ bot, conectado: false, semTelegram: false });
  assert.equal(T.linkBot(bot.usuario, bot.codigo), "https://t.me/robo_da_ana_bot?start=" + bot.codigo);

  // /start sem código e /start com o código dentro de um grupo não conectam.
  tg.receber(DONO, "/start");
  tg.receber(-100555, "/start " + bot.codigo, "group");
  let lido = await telegram.lerAtualizacoes(bot.token, bot.offset);
  let r = T.interpretarAtualizacoes(lido.updates, bot.codigo);
  assert.equal(r.achou, null);
  assert.equal(r.semCodigo, true);
  bot.offset = r.maior + 1;
  await salvarRascunho({ bot });
  assert.equal((await armazem.ler("config")).chatId, undefined);

  // O /start com o código, em conversa privada, conecta.
  tg.receber(DONO, "/start " + bot.codigo, "private", "Ana");
  lido = await telegram.lerAtualizacoes(bot.token, bot.offset);
  r = T.interpretarAtualizacoes(lido.updates, bot.codigo);
  assert.deepEqual(r.achou, { chatId: DONO, nome: "Ana" });
  bot.offset = r.maior + 1;
  await salvarRascunho({ bot });
  await mudarConfig((c) => { T.aplicarConexao(c, bot, r.achou); });
  await salvarRascunho({ conectado: true, semTelegram: false, passo: 4 });

  // Passo 4: preferências (resumo às 18h, notificações ligadas).
  const prefs = T.normalizarPrefs({ horaResumo: "18", notificacoesNavegador: true }, true);
  assert.equal(prefs.ok, true);
  await salvarRascunho({ horaResumo: prefs.horaResumo, notificacoesNavegador: prefs.notificacoesNavegador, passo: 5 });

  // Passo 5: Concluir, como em opcoes.js.
  const quando = iso("2026-12-17T10:01:00-03:00");
  fixarAgora(quando);
  await armazem.gravar("oabs", T.oabsDoRascunho(rascunho));
  await mudarConfig((c) => { T.aplicarConclusao(c, rascunho, prefs, quando); });
  chromeFalso.alarmes.clear();
  const alarmes = await pedir({ tipo: "instalarAlarmes" });
  assert.equal(alarmes.ok, true);
  assert.equal(chromeFalso.alarmes.size, 4);
  const c = await armazem.ler("config");
  assert.equal((await telegram.enviar(mensagens.msgBoasVindas(c.nomeUsuario), { token: c.token, chatId: c.chatId })).ok, true);
  assert.equal((await telegram.enviar(mensagens.msgAjuda(), { token: c.token, chatId: c.chatId })).ok, true);
  const primeira = await pedir({ tipo: "consultarAgora" });
  assert.equal(primeira.ok, true);
  assert.equal(primeira.novas, 0);

  // O que ficou gravado.
  const config = await armazem.ler("config");
  assert.equal(config.configurado, true);
  assert.equal(config.configuradoEm, quando);
  assert.equal(config.telegramAtivo, true);
  assert.equal(config.token, TOKEN);
  assert.equal(config.chatId, DONO);
  assert.equal(config.usuarioBot, "robo_da_ana_bot");
  assert.equal(config.horaResumo, 18);
  assert.equal(config.notificacoesNavegador, true);
  assert.equal(config.pausado, false);
  assert.equal(config.codigoConexao, null);
  assert.equal(config.rascunho, undefined, "o rascunho (com o token) sai ao concluir");
  assert.equal(config.updateOffset, bot.offset);
  assert.deepEqual(await armazem.ler("oabs"), [{ oab: "987654", uf: "SP", ativa: true }]);
  assert.ok((await armazem.ler("estado")).ultimaDjenOk);
  assert.equal(tg.para(DONO).length, 2);
  assert.match(tg.para(DONO)[0].texto, /Ana/);
  assert.equal(tg.para(-100555).length, 0, "o grupo não recebe nada");

  // O painel vê o robô configurado e a config pública não expõe o token.
  const painel = await pedir({ tipo: "estado" });
  assert.equal(painel.configurado, true);
  assert.equal(painel.config.temToken, true);
  assert.ok(!JSON.stringify(painel).includes(TOKEN));
});

test("fluxo: o alarme do DJEN avisa duas publicações, uma mensagem e uma notificação cada; a segunda execução não repete", async () => {
  // 10h30: a janela das 07h já foi consultada na conclusão.
  fixarAgora("2026-12-17T10:30:00-03:00");
  const antesDjen = chamadasA(/comunicacao\?/);
  assert.equal((await disparar("djen")).pulou, true);
  assert.equal(chamadasA(/comunicacao\?/), antesDjen);

  // 13h05: janela nova, e o DJEN tem duas publicações.
  servidor.djenItens = fixtureJson("djen_amostra.json").items.slice(0, 2);
  fixarAgora("2026-12-17T13:05:00-03:00");
  const antesMsgs = tg.para(DONO).length;
  const r = await disparar("djen");
  assert.equal(r.ok, true);
  assert.equal(r.novas, 2);
  const novas = tg.para(DONO).slice(antesMsgs);
  assert.equal(novas.length, 2);
  assert.ok(novas.some((m) => /Intima/.test(m.texto) && m.texto.includes(CNJ1)));
  assert.ok(novas.some((m) => m.texto.includes(CNJ2)));
  for (const m of novas) {
    const rotulos = m.botoes.flat().map((b) => b.text);
    assert.ok(rotulos.includes("Consultar no DJEN"));
  }
  assert.equal(chromeFalso.notificacoes.length, 2);
  assert.deepEqual(chromeFalso.notificacoes.map((n) => n.id).sort(), ["pub-900000001", "pub-900000002"]);
  assert.ok(chromeFalso.notificacoes.some((n) => n.opcoes.title === "Nova intimação: TJSP"));

  // Segunda execução: o alarme seguinte não consulta, e a consulta forçada do painel não repete.
  fixarAgora("2026-12-17T13:35:00-03:00");
  assert.equal((await disparar("djen")).pulou, true);
  const forcada = await pedir({ tipo: "consultarAgora" });
  assert.equal(forcada.ok, true);
  assert.equal(forcada.novas, 0);
  assert.equal(tg.para(DONO).length, antesMsgs + 2);
  assert.equal(chromeFalso.notificacoes.length, 2);
  assert.equal((await armazem.ler("publicacoes")).length, 2);

  // O painel mostra a situação e as publicações; o clique na notificação abre a certidão.
  const painel = await pedir({ tipo: "estado" });
  assert.equal(painel.publicacoes.length, 2);
  assert.equal(painel.publicacoesHoje, 2);
  assert.match(T.situacaoDjen(painel.estado, new Date("2026-12-17T13:36:00-03:00")).texto, /Última consulta ao DJEN hoje às 13h35/);
  await chromeFalso.ouvintes.notificacaoClicada[0]("pub-900000001");
  assert.match(chromeFalso.abas.at(-1).url, /^https:\/\/comunicaapi\.pje\.jus\.br\/api\/v1\/comunicacao\/hashSintetico0+1\/certidao$/);
});

test("fluxo: /add pelo Telegram semeia o DJEN pelo número, responde na hora e grava o DataJud depois, sem avisar o passado", async () => {
  fixarAgora("2026-12-17T13:40:00-03:00");
  servidor.datajud = { status: 200, json: fixtureJson("datajud_amostra.json") };
  const antes = tg.para(DONO).length;
  const avisadosAntes = (await armazem.ler("publicacoes")).length;
  tg.receber(DONO, "/add " + CNJ1 + " Caso A");
  const r = await disparar("comandos");
  assert.equal(r.ok, true);
  assert.equal(r.processadas, 1);
  // Consulta ao DJEN pelo número do processo.
  assert.ok(fetchFalso.chamadas.some((c) => /comunicacao\?numeroProcesso=00043214020218260100/.test(c.url)));
  const respostas = tg.para(DONO).slice(antes).map((m) => m.texto);
  assert.equal(respostas.length, 1);
  assert.match(respostas[0], /Processo adicionado/);
  assert.match(respostas[0], /Caso A/);
  assert.match(respostas[0], /No DJEN há 1 publicação dele; a última em 15\/12\/2026/);
  const p0 = (await armazem.ler("processos")).find((x) => x.digitos === P1);
  assert.ok(p0.djenSemeadoEm);
  assert.equal((await armazem.ler("publicacoes")).length, avisadosAntes, "nada do passado é avisado");
  // O DataJud chega depois, em segundo plano, sem mensagem.
  assert.ok(await esperarAte(async () => ((await armazem.ler("processos")).find((x) => x.digitos === P1) || {}).situacao === "OK"));
  const p = (await armazem.ler("processos")).find((x) => x.digitos === P1);
  assert.equal(p.apelido, "Caso A");
  assert.equal(p.tribunal, "TJSP");
  assert.equal(new Date(p.ultimaVista).toISOString(), "2026-10-20T03:01:45.000Z");
  assert.equal(tg.para(DONO).length, antes + 1);
  // Sem chave guardada, a chave veio da wiki do CNJ e ficou na configuração.
  assert.equal(chamadasA(/datajud-wiki/), 1);
  assert.ok((await armazem.ler("config")).datajudChave);
  // O comando não se repete no minuto seguinte.
  fixarAgora("2026-12-17T13:41:00-03:00");
  assert.equal((await disparar("comandos")).processadas, 0);
  assert.equal(tg.para(DONO).length, antes + 1);
});

test("fluxo: processo incluído pelo painel com o DataJud fora responde pelo DJEN e fica aguardando o DataJud", async () => {
  servidor.datajud = { status: 504, texto: "Gateway Time-out" };
  const r = await pedir({ tipo: "adicionarProcesso", cnj: CNJ2, apelido: "Caso B" });
  assert.equal(r.ok, true);
  assert.equal(r.consultaDatajud, undefined, "a promessa não vai para a tela");
  assert.match(r.mensagem, /Processo incluído\. No DJEN há 1 publicação dele/);
  assert.ok(await esperarAte(async () => ((await armazem.ler("processos")).find((x) => x.digitos === P2) || {}).diasSemResposta === 1));
  const p = (await armazem.ler("processos")).find((x) => x.digitos === P2);
  assert.match(p.situacao, /^aguardando primeira consulta: o DataJud, serviço do CNJ, não respondeu na última tentativa \(código 504\)/i);
  assert.ok(p.semRespostaDesde);
  assert.equal(p.ultimaVista, "");
  assert.match(T.descreverProcesso(p).detalhe, /Última publicação no DJEN: 14\/12\/2026 \(Lista de distribuição\)/);
  assert.match(T.descreverProcesso(p).detalhe, /DataJud: aguardando a primeira consulta/);
});

test("fluxo: a rotina do DataJud não avisa andamento (1.1.0): grava a base e a linha do tempo, em silêncio", async () => {
  const comNovo = fixtureJson("datajud_amostra.json");
  comNovo.hits.hits[0]._source.movimentos.push({
    codigo: 85, dataHora: "2026-12-16T15:00:00.000Z", nome: "Petição",
    orgaoJulgador: { codigo: "9999", nome: "01 VARA CIVEL EXEMPLO" }, complementosTabelados: []
  });
  comNovo.hits.hits[0]._source.dataHoraUltimaAtualizacao = "2026-12-16T21:00:00.000Z";
  servidor.datajud = { status: 200, json: comNovo };
  fixarAgora("2026-12-17T14:00:00-03:00");
  const antes = tg.para(DONO).length;
  const notifAntes = chromeFalso.notificacoes.length;
  const r = await disparar("datajud");
  assert.equal(r.ok, true);
  assert.equal(r.consultados, 2);
  assert.equal(tg.para(DONO).length, antes, "nenhuma mensagem no Telegram");
  assert.equal(chromeFalso.notificacoes.length, notifAntes, "nenhuma notificação");
  const procs = await armazem.ler("processos");
  const a = procs.find((x) => x.digitos === P1);
  const b = procs.find((x) => x.digitos === P2);
  assert.equal(a.ultimaVista, "2026-12-16T15:00:00.000Z");
  assert.equal(b.situacao, "OK");
  assert.equal(b.ultimaVista, "2026-12-16T15:00:00.000Z");
  // A linha do tempo guardada acompanha a rotina (histórico e botão Linha do tempo do Telegram).
  const lt = (await armazem.ler("andamentos"))[P1];
  assert.ok(lt && lt.encontrado);
  assert.match(lt.movimentos[0].descricao, /Petição/);
  const e = (await armazem.ler("estado")).datajud;
  assert.equal(e.cicloDia, "2026-12-17");
  assert.equal(e.comNovidade, 1);
  // Mesmo dia: o ciclo não roda de novo.
  fixarAgora("2026-12-17T15:00:00-03:00");
  assert.equal((await disparar("datajud")).pulou, true);
});

test("fluxo: o resumo diário sai uma vez, na hora escolhida, com as publicações do dia por origem e sem o DataJud", async () => {
  fixarAgora("2026-12-17T17:30:00-03:00");
  assert.equal((await disparar("resumo")).pulou, true);
  fixarAgora("2026-12-17T18:05:00-03:00");
  const antes = tg.para(DONO).length;
  const r = await disparar("resumo");
  assert.equal(r.ok, true);
  const resumo = tg.para(DONO).slice(antes);
  assert.equal(resumo.length, 1);
  assert.match(resumo[0].texto, /Resumo de 17\/12\/2026/);
  assert.match(resumo[0].texto, /2 publicações novas avisadas \(2 pela OAB, 0 em processos acompanhados\)/);
  assert.doesNotMatch(resumo[0].texto, /DataJud|andamento/);
  assert.ok(chromeFalso.notificacoes.some((n) => n.id === "resumo-diario"));
  fixarAgora("2026-12-17T18:35:00-03:00");
  assert.equal((await disparar("resumo")).pulou, true);
  assert.equal(tg.para(DONO).length, antes + 1);
});

test("fluxo: chat estranho recebe uma resposta curta e não comanda nem toma o robô", async () => {
  fixarAgora("2026-12-17T19:00:00-03:00");
  const codigoAntigo = "codigoqualquer01";
  tg.receber(ESTRANHO, "/status", "private", "Intruso");
  tg.receber(ESTRANHO, "/start " + codigoAntigo, "private", "Intruso");
  tg.receber(ESTRANHO, "/pausar", "private", "Intruso");
  const antesDono = tg.para(DONO).length;
  await disparar("comandos");
  const paraEstranho = tg.para(ESTRANHO);
  assert.equal(paraEstranho.length, 1, "uma única resposta");
  assert.match(paraEstranho[0].texto, /uso pessoal/);
  const config = await armazem.ler("config");
  assert.equal(config.chatId, DONO);
  assert.equal(config.pausado, false);
  assert.equal(tg.para(DONO).length, antesDono);
  // Uma hora depois, nova tentativa: continua ignorado, sem nova resposta.
  fixarAgora("2026-12-17T20:00:00-03:00");
  tg.receber(ESTRANHO, "/oabs", "private", "Intruso");
  await disparar("comandos");
  assert.equal(tg.para(ESTRANHO).length, 1);
  // O dono continua atendido.
  tg.receber(DONO, "/oabs");
  await disparar("comandos");
  // A tela Minhas OABs traz um botão por OAB.
  const ultima = tg.para(DONO).at(-1);
  assert.match(ultima.texto, /Minhas OABs/);
  assert.ok(ultima.botoes.flat().some((b) => b.text === "987654/SP" && b.callback_data === "o:ver:987654:SP"));
});

test("fluxo: nada do que foi gravado ou registrado contém o token", async () => {
  const registro = JSON.stringify(await armazem.ler("registro"));
  assert.ok(!registro.includes(TOKEN));
  const csv = await armazem.exportarCsvPublicacoes();
  assert.ok(!csv.includes(TOKEN));
  assert.equal(csv.split("\r\n").filter(Boolean).length, 3);
  assert.equal((await armazem.ler("estado")).execucaoEmCurso, undefined, "nenhuma trava presa");
});

test("fluxo: conexão pelo comandos.js recusa /start sem código, código errado e grupo", async () => {
  // Caminho alternativo da conexão (comandos.prepararConexao e processarAtualizacoes), com um
  // armazenamento novo: o bot ainda sem chat dono.
  chromeFalso.limpar();
  const comandos = await import("../extensao/lib/comandos.js");
  await armazem.gravar("config", { token: TOKEN, usuarioBot: "robo_da_ana_bot", telegramAtivo: true });
  const { codigo, link } = await comandos.prepararConexao();
  assert.equal(link, "https://t.me/robo_da_ana_bot?start=" + codigo);
  tg.receber(DONO, "/start", "private", "Ana");
  tg.receber(DONO, "/start errado" + codigo.slice(6), "private", "Ana");
  tg.receber(-100777, "/start " + codigo, "group", "Grupo");
  const antes = tg.para(DONO).length;
  let r = await comandos.processarAtualizacoes();
  assert.equal(r.conectou, false);
  let config = await armazem.ler("config");
  assert.equal(config.chatId, undefined);
  assert.equal(config.codigoConexao, codigo, "o código continua valendo");
  assert.equal(tg.para(DONO).length, antes + 1, "uma única resposta de não conectado");
  assert.match(tg.para(DONO).at(-1).texto, /ainda não está conectado/);

  tg.receber(DONO, "/start " + codigo, "private", "Ana");
  r = await comandos.processarAtualizacoes();
  assert.equal(r.conectou, true);
  config = await armazem.ler("config");
  assert.equal(config.chatId, DONO);
  assert.equal(config.codigoConexao, "", "código de uso único consumido");
  // O mesmo código não serve para outro chat.
  tg.receber(ESTRANHO, "/start " + codigo, "private", "Intruso");
  await comandos.processarAtualizacoes();
  assert.equal((await armazem.ler("config")).chatId, DONO);
});

// ---------------------------------------------------------------------------
// Vivo (VIVO=1): DJEN e DataJud de verdade, sem Telegram, com o armazenamento em memória
// ---------------------------------------------------------------------------

test("VIVO: fluxo real, DJEN da OAB de VIVO_OAB e DataJud de um processo que apareceu nele", { skip: !(VIVO && VIVO_OAB) && "defina VIVO=1 e VIVO_OAB" }, async () => {
  soltarFetchFalso();
  soltarAgora();
  // Rede de segurança: o Telegram de verdade nunca é chamado.
  const fetchReal = globalThis.fetch;
  globalThis.fetch = (url, op) => {
    if (/api\.telegram\.org/.test(String(url))) throw new Error("teste vivo tentou chamar o Telegram");
    return fetchReal(url, op);
  };
  try {
    chromeFalso.limpar();
    const util = await import("../extensao/lib/util.js");
    const datajud = await import("../extensao/lib/datajud.js");
    const fim = util.hoje();
    const r = await djen.buscarPorOab(VIVO_OAB, VIVO_UF, util.somarDias(fim, -30), fim);
    assert.ok(r.ok, "DJEN: " + r.erro);
    const processo = r.itens.map((p) => p.processoDigitos).find((d) => d && datajud.alias(d));
    assert.ok(processo, "nenhuma publicação dos últimos 30 dias com processo coberto pelo DataJud");
    const c = await datajud.consultar(processo);
    // O DataJud costuma ficar sobrecarregado (429, 504): a falha dele vem com o motivo.
    assert.ok(c.ok, "DataJud (melhor esforço) falhou: " + c.erro);
    assert.ok(Array.isArray(c.registros));
    if (c.registros.length) assert.ok(datajud.movimentos(c.registros).length >= 0);
    assert.ok((await armazem.ler("config")).datajudChave, "a chave da wiki ficou guardada");
  } finally {
    globalThis.fetch = fetchReal;
  }
});
