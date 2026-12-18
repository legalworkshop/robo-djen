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

test("msgMovimentos rotula como andamento, nomeia o movimento e mostra a defasagem", () => {
  const novos = [
    { dataHora: "2026-08-06T16:23:13.000Z", codigo: 123, nome: "Remessa", complementos: ["outros motivos"], grau: "G1" },
    { dataHora: "2026-09-28T09:00:00.000Z", codigo: 11010, nome: "Mero expediente", complementos: [] }
  ];
  const t = m.msgMovimentos("00043214020218260100", "Caso Exemplo", novos, { classe: "Cível", orgao: "01 VARA", ultimaCarga: "2026-10-09T21:37:22Z" });
  contem(t, "Caso Exemplo");
  contem(t, "<code>0004321-40.2021.8.26.0100</code>");
  contem(t, "Remessa (código 123) (1º grau)");
  contem(t, "06/08/2026");
  contem(t, "não uma intimação nem um prazo");
  contem(t, "09/10/2026");
  contem(t, "semanas ou meses");
  semTravessao(t, "msgMovimentos");
  const muitos = [];
  for (let i = 0; i < 14; i++) muitos.push({ dataHora: "2026-09-10T10:00:00Z", codigo: 100 + i, nome: "Mov " + i, complementos: [] });
  const t2 = m.msgMovimentos("0004321-40.2021.8.26.0100", "", muitos, {});
  contem(t2, "Mov 9 (código 109)");
  naoContem(t2, "Mov 10 (código 110)");
  contem(t2, "e mais 4 andamentos");
});

test("msgResumoDiario: dia sem publicação, singular, plural e falha", () => {
  fixarAgora("2026-12-16T11:30:00.000Z");
  try {
    const base = { em: "2026-12-16T10:12:00.000Z", ok: true };
    const t = m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), datajud: { em: "2026-12-16T06:10:00.000Z", ok: true, consultados: 12, comNovidade: 0 } });
    contem(t, "Resumo de 16/12/2026");
    contem(t, "consulta feita às 07h12, nenhuma publicação nova");
    contem(t, "12 processos conferidos, sem andamento novo");
    contem(t, "é uma ferramenta gratuita da The Legal Workshop");
    semTravessao(t, "resumo");
    contem(m.msgResumoDiario({ djen: Object.assign({ novas: 1 }, base) }), "1 publicação nova avisada");
    contem(m.msgResumoDiario({ djen: Object.assign({ novas: 0 }, base), publicacoesHoje: 2 }), "2 publicações novas avisadas");
    const falha = m.msgResumoDiario({ djen: { em: base.em, ok: false, erro: "HTTP 503" } });
    contem(falha, "a consulta FALHOU às 07h12");
    naoContem(falha, "nenhuma publicação nova");
    const velha = m.msgResumoDiario({ djen: { em: "2026-12-14T10:12:00.000Z", ok: true, novas: 0 } });
    contem(velha, "em 14/12/2026");
    contem(velha, "Hoje ainda não houve consulta");
    const nenhuma = m.msgResumoDiario({});
    contem(nenhuma, "ainda não fez nenhuma consulta");
    contem(nenhuma, "ainda sem consulta de andamentos");
  } finally {
    soltarAgora();
  }
});

test("msgFalhaDjen escapa o erro e manda conferir direto", () => {
  const t = m.msgFalhaDjen("HTTP 429 <rate> & limite");
  contem(t, "HTTP 429 &lt;rate&gt; &amp; limite");
  contem(t, "não presuma que não há publicações");
  assert.equal(typeof m.msgFalhaDjen(""), "string");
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

test("mensagens de comando: processo aguardando primeira consulta diz o que acontece", () => {
  const t = m.msgCmdProcessoAguardando({ cnj: "0004321-40.2021.8.26.0100", apelido: "Caso", ativos: 1, max: 50 });
  contem(t, "aguardando a primeira consulta");
  contem(t, "ponto de partida");
  semTravessao(t, "aguardando");
});

test("notificação do navegador: título curto e corpo com o processo", () => {
  const n = m.notificacaoPublicacao(pub());
  assert.equal(n.titulo, "Nova intimação: TJSP");
  contem(n.corpo, "Processo 0004321-40.2021.8.26.0100");
  const o = m.notificacaoPublicacao(pub({ tipo: "Edital" }));
  assert.equal(o.titulo, "Nova publicação: TJSP");
  contem(o.corpo, "Edital");
  assert.ok(m.notificacaoPublicacao({}).titulo.length > 0);
  const f = m.notificacaoFalha("HTTP 503");
  contem(f.titulo, "falha");
  contem(f.corpo, "HTTP 503");
  contem(f.corpo, "confira direto no DJEN");
  semTravessao(f.corpo, "notificacaoFalha");
});

test("nenhuma mensagem promete evitar perda de prazo nem usa travessão ou emoji", () => {
  fixarAgora("2026-12-16T11:30:00.000Z");
  try {
    const todas = [
      m.msgPublicacao(pub()), m.msgBoasVindas(), m.msgAjuda(), m.msgStatus({}), m.msgResumoDiario({}),
      m.msgFalhaDjen("x"), m.msgMovimentos("0004321-40.2021.8.26.0100", "", [], {}),
      m.msgCmdPausado(), m.msgCmdRetomado({ desde: "2026-12-10" }), m.msgCmdCnjInvalido(),
      m.msgEstranho(), m.msgNaoConectado(), m.msgCmdProcessoAguardando({ cnj: "x", ativos: 1, max: 50 }),
      m.msgCmdProcessoAdicionado({ cnj: "x", ativos: 1, max: 50 }), m.msgCmdAgoraResumo({ ok: false, dias: 7, erro: "e" })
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
