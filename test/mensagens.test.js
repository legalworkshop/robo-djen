import { test } from "node:test";
import assert from "node:assert/strict";
import { fixarAgora, soltarAgora } from "./simulacoes.js";
import * as m from "../extensao/lib/mensagens.js";

function pub(extra) {
  return Object.assign({
    id: "900000001",
    dataDisponibilizacao: "2026-12-15",
    tribunal: "TJSP",
    processo: "0004321-40.2021.8.26.0100",
    processoDigitos: "00043214020218260100",
    tipo: "Intimação",
    orgao: "Foro de Cidade Exemplo - 1ª Vara Cível",
    classe: "PROCEDIMENTO COMUM CÍVEL",
    texto: "Fica a parte autora intimada para, no prazo de 15 dias, manifestar-se sobre a contestação.",
    linkCertidao: "https://comunicaapi.pje.jus.br/api/v1/comunicacao/hashSintetico/certidao"
  }, extra || {});
}

const contem = (t, trecho) => assert.ok(t.includes(trecho), "faltou: " + trecho + "\nem: " + t);
const naoContem = (t, trecho) => assert.ok(!t.includes(trecho), "sobrou: " + trecho);
const semTravessao = (t, rotulo) => assert.ok(!/[\u2014\u2013]/.test(t), "travessão em " + rotulo);

test("msgPublicacao traz tipo, tribunal, processo, órgão, classe, data e aviso de fonte oficial", () => {
  const t = m.msgPublicacao(pub());
  contem(t, "<b>Intimação no TJSP</b>");
  contem(t, "<code>0004321-40.2021.8.26.0100</code>");
  contem(t, "Foro de Cidade Exemplo - 1ª Vara Cível");
  contem(t, "15/12/2026");
  contem(t, "manifestar-se sobre a contestação");
  contem(t, "primeiro dia útil seguinte");
  naoContem(t, "ferramenta gratuita");
  semTravessao(t, "msgPublicacao");
});

test("msgPublicacao escapa HTML e limita o trecho", () => {
  // Texto da publicação em HTML vira texto plano (tag some); o que sobra de & e < é escapado.
  const t = m.msgPublicacao(pub({ texto: "A & B <script>x</script> valor < 10", orgao: "Vara <1>" }));
  naoContem(t, "<script>");
  naoContem(t, "&lt;script&gt;");
  contem(t, "A &amp; B valor &lt; 10");
  contem(t, "Vara &lt;1&gt;");
  const longo = m.msgPublicacao(pub({ texto: "palavra ".repeat(5000) }));
  assert.ok(longo.length < 1800, "longo demais: " + longo.length);
  contem(longo, "…");
});

test("msgPublicacao não quebra com publicação incompleta", () => {
  contem(m.msgPublicacao({ processoDigitos: "00043214020218260100" }), "<b>Publicação</b>");
  assert.equal(typeof m.msgPublicacao(null), "string");
});

test("msgPublicacaoBotoes: certidão e consulta; sem certidão, só a consulta", () => {
  const b = m.msgPublicacaoBotoes(pub());
  assert.equal(b[0][0].text, "Certidão (PDF)");
  assert.equal(b[0][1].url, "https://comunica.pje.jus.br/");
  assert.equal(m.msgPublicacaoBotoes(pub({ linkCertidao: "" }))[0].length, 1);
});

test("msgPublicacao de processo acompanhado: linha com o apelido e nota quando a OAB não é destinatária", () => {
  const acompanhado = { digitos: "00043214020218260100", apelido: "Caso <Silva>" };
  const t = m.msgPublicacao(pub({ acompanhado, daMinhaOab: false }));
  contem(t, "Processo acompanhado: <b>Caso &lt;Silva&gt;</b>");
  contem(t, "A sua OAB não está entre os destinatários; o robô achou a publicação pelo número do processo.");
  contem(t, "<code>0004321-40.2021.8.26.0100</code>");
  semTravessao(t, "acompanhado");
  // Pela OAB e acompanhado: a linha do processo sai, a nota não.
  const ambos = m.msgPublicacao(pub({ acompanhado, daMinhaOab: true }));
  contem(ambos, "Processo acompanhado:");
  naoContem(ambos, "não está entre os destinatários");
  // Sem apelido, o nome é o número.
  contem(m.msgPublicacao(pub({ acompanhado: { digitos: "00043214020218260100", apelido: "" }, daMinhaOab: false })), "Processo acompanhado: <b>0004321-40.2021.8.26.0100</b>");
  // Só pela OAB, nada muda.
  naoContem(m.msgPublicacao(pub()), "Processo acompanhado");
  // Notificação do navegador: a origem vem primeiro.
  const n = m.notificacaoPublicacao(pub({ acompanhado, daMinhaOab: false }));
  contem(n.corpo, "Processo acompanhado: Caso <Silva>");
  contem(n.corpo, "Processo 0004321-40.2021.8.26.0100");
});

test("msgResumoDiario: dia sem publicação, singular, plural e falha", () => {
  fixarAgora("2026-12-16T11:30:00.000Z");
  try {
    const base = { em: "2026-12-16T10:12:00.000Z", ok: true };
    const t = m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), datajud: { em: "2026-12-16T06:10:00.000Z", ok: true, consultados: 12, comNovidade: 0 } });
    contem(t, "Resumo de 16/12/2026");
    contem(t, "consulta feita às 07h12, nenhuma publicação nova");
    // O DataJud saiu do resumo na 1.1.0.
    naoContem(t, "DataJud");
    naoContem(t, "andamento");
    contem(t, "é uma ferramenta gratuita da The Legal Workshop");
    semTravessao(t, "resumo");
    contem(m.msgResumoDiario({ djen: Object.assign({ novas: 1 }, base) }), "1 publicação nova avisada");
    contem(m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), publicacoesHoje: 2 }), "2 publicações novas avisadas.");
    // Por origem: pela OAB e em processos acompanhados.
    const porOrigem = m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), publicacoesHoje: 3, publicacoesHojeOab: 2, publicacoesHojeProcesso: 1, processosAcompanhados: 4 });
    contem(porOrigem, "3 publicações novas avisadas (2 pela OAB, 1 em processos acompanhados).");
    // Sem processo acompanhado, a origem não aparece.
    contem(m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), publicacoesHoje: 2, publicacoesHojeOab: 2, publicacoesHojeProcesso: 0, processosAcompanhados: 0 }), "2 publicações novas avisadas.");
    // 1.1.1: sem consulta bem-sucedida hoje, o resumo diz que o robô continua tentando, sem alarme.
    const falha = m.msgResumoDiario({ djen: { em: base.em, ok: false, erro: "HTTP 503" } });
    contem(falha, "DJEN: sem resposta nas tentativas de hoje até agora (última tentativa às 07h12); o robô continua tentando e busca o período quando o DJEN voltar.");
    naoContem(falha, "FALHOU");
    naoContem(falha, "falhou");
    naoContem(falha, "nenhuma publicação nova");
    const velha = m.msgResumoDiario({ djen: { em: "2026-12-14T10:12:00.000Z", ok: true, novas: 0 } });
    contem(velha, "em 14/12/2026");
    contem(velha, "Hoje ainda não houve consulta");
    const nenhuma = m.msgResumoDiario({});
    contem(nenhuma, "ainda não fez nenhuma consulta");
    naoContem(nenhuma, "DataJud");
  } finally {
    soltarAgora();
  }
});

test("msgFalhaDjenDia: tentativas, hora, motivo resumido e o que fazer; erro desconhecido escapado", () => {
  const t = m.msgFalhaDjenDia({ tentativas: 14, primeira: "2026-12-19T10:03:00.000Z", ultima: "2026-12-19T23:33:00.000Z", erro: "OAB 1/SP: O DJEN está instável ou fora do ar neste momento (resposta 503)." });
  contem(t, "<b>O robô não conseguiu falar com o DJEN hoje</b>");
  contem(t, "Foram 14 tentativas desde as 07h03, a última às 20h33, sem sucesso em nenhuma.");
  contem(t, "Motivo: o DJEN ficou instável ou fora do ar.");
  contem(t, "confira as publicações de hoje direto no DJEN: https://comunica.pje.jus.br/");
  contem(t, "serão buscadas assim que o DJEN voltar a responder");
  naoContem(t, "VPN");
  const outro = m.msgFalhaDjenDia({ tentativas: 1, primeira: "2026-12-19T10:03:00.000Z", erro: "algo <estranho> & novo" });
  contem(outro, "Foi 1 tentativa desde as 07h03, sem sucesso.");
  contem(outro, "Motivo: algo &lt;estranho&gt; &amp; novo");
  assert.equal(typeof m.msgFalhaDjenDia({}), "string");
});

test("403: a mensagem explica a conexão do Brasil, a VPN e que costuma passar sozinho", () => {
  const erro = "OAB 987654/SP: O DJEN recusou a consulta (resposta 403).";
  assert.equal(m.tipoFalhaDjen(erro), "bloqueio");
  const t = m.msgFalhaDjenDia({ tentativas: 22, primeira: "2026-12-19T13:03:00.000Z", ultima: "2026-12-19T23:33:00.000Z", erro });
  contem(t, "Motivo: o DJEN recusou a conexão deste computador (resposta 403).");
  contem(t, "O DJEN só aceita conexão vinda do Brasil e às vezes bloqueia um endereço de internet por um tempo.");
  contem(t, "Se você usa VPN ou rede corporativa com saída no exterior, desligar a VPN ou trocar de rede resolve.");
  contem(t, "Se não usa, o bloqueio costuma passar sozinho.");
  const n = m.notificacaoFalhaDjenDia({ tentativas: 22, primeira: "2026-12-19T13:03:00.000Z", erro });
  assert.equal(n.titulo, "Robô DJEN: sem contato com o DJEN hoje");
  contem(n.corpo, "22 tentativas desde as 10h03, sem sucesso.");
  contem(n.corpo, "VPN");
  assert.ok(n.corpo.length <= 300);
  // Os outros motivos.
  assert.equal(m.tipoFalhaDjen("O DJEN limitou o número de consultas (muitas em pouco tempo)."), "limitando");
  assert.equal(m.motivoFalhaDjen(m.erroDjenLimitando(3)), "o DJEN está limitando o número de consultas, e 3 processos acompanhados ficaram sem conferência.");
  assert.equal(m.motivoFalhaDjen(m.erroDjenLimitando(1)), "o DJEN está limitando o número de consultas, e 1 processo acompanhado ficou sem conferência.");
  assert.equal(m.tipoFalhaDjen("O DJEN não respondeu a tempo (fora do ar ou muito lento)."), "instavel");
  // /situacao com 403: última tentativa, último sucesso e a explicação.
  fixarAgora("2026-12-21T11:00:00.000Z");
  try {
    const st = m.msgStatus({ djen: { em: "2026-12-21T10:33:00.000Z", ok: false, erro }, ultimaDjenOk: "2026-12-19T10:03:00.000Z" });
    contem(st, "DJEN: sem resposta na última tentativa, às 07h33. Motivo: o DJEN recusou a conexão deste computador (resposta 403).");
    contem(st, "Última consulta bem-sucedida em 19/12/2026 às 07h03.");
    contem(st, "O robô tenta de novo a cada meia hora");
    contem(st, "só aceita conexão vinda do Brasil");
    naoContem(st, "FALHOU");
  } finally {
    soltarAgora();
  }
});

test("msgBoasVindas, msgAjuda e msgStatus", () => {
  contem(m.msgBoasVindas(), "Olá, o seu Robô DJEN está conectado!");
  contem(m.msgBoasVindas("Dra. Ana <X>"), "Olá Dra. Ana &lt;X&gt;,");
  contem(m.msgBoasVindas(), "Domicílio Judicial Eletrônico");
  contem(m.msgBoasVindas(), "navegador aberto");
  const aj = m.msgAjuda();
  for (const c of ["/menu", "/acompanhar", "/processos", "/oabs", "/agora", "/situacao", "/pausar", "/retomar", "/cancelar"]) contem(aj, c);
  contem(aj, "cerca de um segundo");
  contem(aj, "até meio minuto");
  assert.ok(!aj.includes("&lt;número CNJ&gt;"), "a ajuda não exige formato canônico");
  fixarAgora("2026-12-16T11:30:00.000Z");
  try {
    const st = m.msgStatus({ pausado: true, oabs: ["123456/SP"], processos: 4, horaResumo: 8 });
    contem(st, "PAUSADOS");
    contem(st, "Processos acompanhados: 4");
    contem(st, "às 8h");
    contem(st, "Versão: " + m.VERSAO);
    contem(m.msgStatus({}), "Avisos: ativos");
  } finally {
    soltarAgora();
  }
});

test("mensagens de cadastro: com publicação no DJEN, sem publicação e com o DJEN fora", () => {
  const ultima = { dataDisponibilizacao: "2026-06-24", tipo: "Intimação", orgao: "1ª Vara Cível" };
  const com = m.msgCmdProcessoAdicionado({ cnj: "0004321-40.2021.8.26.0100", apelido: "Caso", ativos: 1, max: 50, djen: { ok: true, total: 13, ultima } });
  contem(com, "No DJEN há 13 publicações dele; a última em 24/06/2026 (Intimação, 1ª Vara Cível).");
  contem(com, "Elas ficaram marcadas como vistas");
  contem(com, "não gera aviso");
  semTravessao(com, "adicionado");
  const um = m.msgCmdProcessoAdicionado({ cnj: "x", ativos: 1, max: 50, djen: { ok: true, total: 1, ultima } });
  contem(um, "No DJEN há 1 publicação dele");
  contem(um, "Ela ficou marcada como vista");
  contem(m.msgCmdProcessoAdicionado({ cnj: "x", ativos: 1, max: 50, djen: { ok: true, total: 0, ultima: null } }), "Ainda sem publicação no DJEN.");
  contem(m.msgCmdProcessoAdicionado({ cnj: "x", ativos: 1, max: 50, djen: { ok: false } }), "O DJEN não respondeu agora.");
  // Painel e configurações: o mesmo conteúdo em texto simples.
  const tela = m.textoCadastroDjen({ ok: true, total: 2, ultima }, false);
  contem(tela, "Processo incluído. No DJEN há 2 publicações dele; a última em 24/06/2026 (Intimação, 1ª Vara Cível).");
  naoContem(tela, "<");
  contem(m.textoCadastroDjen({ ok: true, total: 0 }, true), "Processo voltou à lista de acompanhados. Ainda sem publicação no DJEN.");
  // Número possivelmente errado: só quando o DataJud e o DJEN não têm o processo.
  const nao = m.msgCmdProcessoNaoLocalizado({ cnj: "0004321-40.2021.8.26.0100", apelido: "" });
  contem(nao, "e o DJEN não tem publicação dele");
  contem(nao, "Parar de acompanhar");
});

test("tela Publicações do processo no Telegram: 5 mais recentes, total, vazio e ressalva", () => {
  const itens = Array.from({ length: 6 }, (_, i) => ({ id: String(i), data: "2026-12-0" + (6 - i), tribunal: "TJSP", tipo: "Intimação", orgao: "1ª Vara" }));
  const t = m.msgTelaPublicacoesProcesso({ cnj: "0004321-40.2021.8.26.0100", apelido: "Caso", itens, total: 13, maximo: 5 });
  contem(t, "As 5 mais recentes no DJEN, de 13.");
  contem(t, "<b>1.</b> 06/12/2026 · TJSP · Intimação · 1ª Vara");
  contem(t, "<b>5.</b> 02/12/2026");
  naoContem(t, "<b>6.</b>");
  contem(m.msgTelaPublicacoesProcesso({ cnj: "x", itens: [], total: 0 }), "O DJEN não tem publicação deste processo.");
  const erro = m.msgTelaPublicacoesProcesso({ cnj: "x", itens: itens.slice(0, 2), total: null, erro: "O DJEN não respondeu (HTTP 503)." });
  contem(erro, "Da mais recente para a mais antiga.");
  contem(erro, "confira direto no DJEN");
  semTravessao(t, "tela publicações");
});

test("notificação do navegador: título curto e corpo com o processo", () => {
  const n = m.notificacaoPublicacao(pub());
  assert.equal(n.titulo, "Nova intimação: TJSP");
  contem(n.corpo, "Processo 0004321-40.2021.8.26.0100");
  const o = m.notificacaoPublicacao(pub({ tipo: "Edital" }));
  assert.equal(o.titulo, "Nova publicação: TJSP");
  contem(o.corpo, "Edital");
  assert.ok(m.notificacaoPublicacao({}).titulo.length > 0);
  const f = m.notificacaoFalhaDjenDia({ tentativas: 3, primeira: "2026-12-17T10:03:00.000Z", erro: "HTTP 503" });
  contem(f.titulo, "sem contato com o DJEN hoje");
  contem(f.corpo, "3 tentativas desde as 07h03");
  contem(f.corpo, "direto no DJEN");
  semTravessao(f.corpo, "notificacaoFalhaDjenDia");
});

test("nenhuma mensagem promete evitar perda de prazo nem usa travessão ou emoji", () => {
  fixarAgora("2026-12-16T11:30:00.000Z");
  try {
    const todas = [
      m.msgPublicacao(pub()), m.msgBoasVindas(), m.msgAjuda(), m.msgStatus({}), m.msgResumoDiario({}),
      m.msgFalhaDjenDia({ tentativas: 3, primeira: "2026-12-16T10:00:00.000Z", erro: "resposta 403" }),
      m.msgResumoDiario({ djen: { em: "2026-12-16T10:00:00.000Z", ok: false, erro: "resposta 403" }, ultimaDjenOk: "2026-12-14T10:00:00.000Z", djenRetomada: { de: "2026-12-10", ate: "2026-12-12" } }),
      m.msgStatus({ djen: { em: "2026-12-16T10:00:00.000Z", ok: false, erro: "resposta 403" } }),
      m.msgCmdPausado(), m.msgCmdRetomado({ desde: "2026-12-10" }), m.msgCmdCnjInvalido(),
      m.msgEstranho(), m.msgNaoConectado(), m.msgCmdProcessoNaoLocalizado({ cnj: "x" }),
      m.msgCmdProcessoAdicionado({ cnj: "x", ativos: 1, max: 50 }), m.msgCmdAgoraResumo({ ok: false, dias: 7, erro: "e" }),
      m.msgPublicacao(pub({ acompanhado: { digitos: "00043214020218260100", apelido: "Caso" }, daMinhaOab: false })),
      m.msgTelaPublicacoesProcesso({ cnj: "x", itens: [], erro: "e" }), m.textoCadastroDjen({ ok: true, total: 0 }),
      m.msgTelaProcesso({ digitos: "00043214020218260100", djenUltima: { data: "2026-12-10", tipo: "Intimação" } }),
      m.msgTelaProcessosVazia(), m.msgColadosNaoLocalizados(["0004321-40.2021.8.26.0100"])
    ].join("\n");
    assert.ok(!/não perca (o )?prazo|nunca perca|garant/i.test(todas), "promessa indevida");
    semTravessao(todas, "todas");
    assert.ok(!/\p{Extended_Pictographic}/u.test(todas), "emoji");
  } finally {
    soltarAgora();
  }
});

test("nota de contagem: regra geral só para intimação; ata, lista e edital remetem ao DJEN", () => {
  const intimacao = m.msgPublicacao(pub());
  assert.match(intimacao, /Em regra, considera-se publicada no primeiro dia útil seguinte/);
  for (const tipo of ["ATA DE DISTRIBUIÇÃO", "Lista de distribuição", "Edital"]) {
    const t = m.msgPublicacao(pub({ tipo }));
    assert.ok(!/prazo começa/.test(t), tipo);
    assert.match(t, /Confira no DJEN o efeito desta publicação/, tipo);
  }
});

test("recusa do Telegram vira instrução em português", () => {
  assert.match(m.explicarErroTelegram("Forbidden: bot was blocked by the user"), /bloqueado na sua conversa/);
  assert.match(m.explicarErroTelegram("Unauthorized"), /token do bot/);
  assert.match(m.explicarErroTelegram("Bad Request: chat not found"), /não encontrou a sua conversa/);
  assert.match(m.explicarErroTelegram("Too Many Requests: retry after 30"), /esperar/);
  assert.match(m.explicarErroTelegram("algo novo"), /reconecte o bot/);
  for (const d of ["Forbidden: bot was blocked by the user", "Unauthorized", "Bad Request: chat not found"]) {
    assert.ok(!m.explicarErroTelegram(d).includes(d), "sem o texto cru em inglês: " + d);
  }
});

test("resumo diário mostra o período sem consulta e o aviso que não saiu", () => {
  fixarAgora("2026-12-17T10:00:00-03:00");
  try {
    const t = m.msgResumoDiario({
      djen: { em: "2026-12-17T12:00:00.000Z", ok: true, novas: 0, falhaEnvio: "O Telegram recusou o aviso." },
      ultimaLacuna: { de: "2026-11-01", ate: "2026-11-16" }
    });
    assert.match(t, /Período sem consulta, a conferir direto no DJEN: de 01\/11\/2026 a 16\/11\/2026/);
    assert.match(t, /não puderam ser avisadas/);
    assert.ok(!/FALHOU/.test(t));
  } finally {
    soltarAgora();
  }
});
