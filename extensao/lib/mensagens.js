/**
 * mensagens.js: textos que o robô envia ao advogado.
 *
 * Duas famílias:
 *  1. Textos HTML do Telegram (parse_mode HTML: só <b>, <i>, <code>, <a href>). Todas as funções
 *     são puras: recebem dados, devolvem texto e não chamam API. Tudo que vem de fora (texto de
 *     publicação, nome de órgão, mensagem de erro) passa por escaparHtml.
 *  2. Textos curtos, em texto simples, da notificação do navegador: { titulo, corpo }.
 *
 * Formato do objeto "estado" aceito por msgResumoDiario e msgStatus (todos os campos opcionais):
 *   estado.djen     = { em: ISO, ok: true, novas: 0, erro: "" }
 *   estado.datajud  = { em: ISO, ok: true, consultados: 10, comNovidade: 2, falhas: 0, erro: "" }
 *     (só no /situacao: desde a 1.1.0 o DataJud fica fora do resumo e não avisa nada)
 *   estado.datajudSemResposta = [{ digitos, apelido, desde: "AAAA-MM-DD" }] processos sem resposta do
 *     DataJud há 3 dias ou mais (datajud.semRespostaProlongada); só no /situacao
 *   estado.publicacoesHoje = número de publicações avisadas hoje (se faltar, usa djen.novas)
 *   estado.publicacoesHojeOab, estado.publicacoesHojeProcesso = a mesma contagem por origem (pela
 *     OAB; só pelo número de um processo acompanhado); estado.processosAcompanhados = quantos há
 *   estado.pausado, estado.versao, estado.oabs (["123456/SP"]), estado.processos (número),
 *   estado.horaResumo
 *
 * Regras de texto: português do Brasil, sem emoji, sem travessão, e nunca prometer que o robô
 * evita perda de prazo: ele é aviso auxiliar, e a fonte oficial é o DJEN.
 */

import {
  hoje, dataBr, horaBr, dataDoInstante, escaparHtml, resumirTexto, cnjFormatar, cnjSoDigitos,
  grauTexto, descreverMovimento, textoPlano
} from "./util.js";

export const REPO_URL = "https://github.com/legalworkshop/robo-djen";
export const DJEN_URL = "https://comunica.pje.jus.br/";
export const VERSAO = "1.1.1";

/** Rodapé curto (boas-vindas, ajuda e resumo). Publicação individual não leva rodapé. */
function rodape() {
  return 'O <a href="' + REPO_URL + '">Robô DJEN</a> é uma ferramenta gratuita da The Legal Workshop.';
}

/** Aviso padrão de que o robô não substitui a fonte oficial. */
function avisoFonte() {
  return "O robô é um aviso auxiliar e pode falhar. A fonte oficial é o DJEN: " + DJEN_URL;
}

/**
 * Nome do processo acompanhado para os avisos: o apelido ou, sem ele, o número formatado.
 * @param {{digitos?: string, apelido?: string}} acompanhado
 */
export function nomeAcompanhado(acompanhado) {
  const a = acompanhado || {};
  const ap = String(a.apelido || "").trim();
  return ap ? resumirTexto(ap, 60) : cnjFormatar(a.digitos);
}

/**
 * Mensagem de uma publicação do DJEN.
 * @param {Object} pub publicação normalizada (tipo, tribunal, processo, orgao, classe,
 *   dataDisponibilizacao, texto). Opcionais, gravados pela rotina: acompanhado ({ digitos, apelido }
 *   do processo acompanhado a que ela pertence) e daMinhaOab (a OAB do advogado está entre as
 *   destinatárias). Em processo acompanhado sai a linha "Processo acompanhado: <apelido ou número>";
 *   achada só pelo número, sai também a nota de que a OAB não está entre as destinatárias.
 */
export function msgPublicacao(pub) {
  const p = pub || {};
  const esc = escaparHtml;
  const tipo = p.tipo ? String(p.tipo) : "Publicação";
  const titulo = "<b>" + esc(tipo) + (p.tribunal ? " no " + esc(p.tribunal) : "") + "</b>";
  const linhas = [titulo, ""];
  if (p.acompanhado && p.acompanhado.digitos) {
    linhas.push("Processo acompanhado: <b>" + esc(nomeAcompanhado(p.acompanhado)) + "</b>");
    if (p.daMinhaOab === false) {
      linhas.push("<i>A sua OAB não está entre os destinatários; o robô achou a publicação pelo número do processo.</i>");
    }
  }
  const numero = p.processo || (p.processoDigitos ? cnjFormatar(p.processoDigitos) : "");
  if (numero) linhas.push("Processo: <code>" + esc(numero) + "</code>");
  if (p.orgao) linhas.push("Órgão: " + esc(p.orgao));
  if (p.classe) linhas.push("Classe: " + esc(p.classe));
  if (p.dataDisponibilizacao) linhas.push("Disponibilizada em: " + dataBr(p.dataDisponibilizacao));
  // Texto em HTML (STJ) ou guardado cru por versão antiga: limpa antes de resumir e escapar.
  const resumo = resumirTexto(textoPlano(p.texto), 700);
  if (resumo) {
    linhas.push("");
    linhas.push("<b>Trecho do texto</b>");
    linhas.push(esc(resumo));
  }
  linhas.push("");
  linhas.push("<i>" + notaContagem(p.tipo) + "</i>");
  return linhas.join("\n");
}

/**
 * Nota sobre a contagem, ao pé da publicação. Só a intimação recebe a regra de contagem (Lei
 * 11.419/2006, art. 4º, §§ 3º e 4º; CPC, art. 224), e em tom de regra geral: havendo também
 * intimação pelo portal do tribunal, a regra aplicável depende da norma vigente. Lista ou ata de
 * distribuição não abre prazo, e o prazo do edital corre do fim da dilação (CPC, art. 231, IV).
 */
export function notaContagem(tipo) {
  if (/intima/i.test(String(tipo || ""))) {
    return "Em regra, considera-se publicada no primeiro dia útil seguinte ao da disponibilização, " +
      "e o prazo começa no primeiro dia útil seguinte ao da publicação (Lei 11.419/2006, art. 4º, " +
      "§§ 3º e 4º; CPC, art. 224). Confira a contagem e o texto integral no DJEN, que é a fonte oficial.";
  }
  return "Confira no DJEN o efeito desta publicação e o texto integral. O DJEN é a fonte oficial.";
}

/**
 * Botões que acompanham msgPublicacao (formato de telegram.enviar: opcoes.botoes).
 * @return {Array<Array<{text: string, url: string}>>}
 */
export function msgPublicacaoBotoes(pub) {
  const p = pub || {};
  const linha = [];
  if (p.linkCertidao) linha.push({ text: "Certidão (PDF)", url: String(p.linkCertidao) });
  linha.push({ text: "Consultar no DJEN", url: DJEN_URL });
  return [linha];
}

/** Resumo diário, enviado uma vez por dia, inclusive quando não há novidade. */
export function msgResumoDiario(estado) {
  const e = estado || {};
  const h = hoje();
  const linhas = ["<b>Resumo de " + dataBr(h) + "</b>", ""];
  linhas.push(linhaDjen(e, h, "resumo"));
  const ret = e.djenRetomada;
  if (ret && ret.de && ret.ate) {
    linhas.push("DJEN: consulta retomada; período de " + dataBr(ret.de).slice(0, 5) + " a " + dataBr(ret.ate).slice(0, 5) + " conferido.");
  }
  if (e.ultimaLacuna && e.ultimaLacuna.de) {
    linhas.push("Período sem consulta, a conferir direto no DJEN: de " + dataBr(e.ultimaLacuna.de) + " a " +
      dataBr(e.ultimaLacuna.ate) + ".");
  }
  linhas.push("");
  linhas.push(avisoFonte());
  linhas.push("");
  linhas.push(rodape());
  return linhas.join("\n");
}

/**
 * Origem das publicações novas de hoje, entre parênteses e com espaço antes: " (2 pela OAB, 1 em
 * processos acompanhados)". Vazio quando não há processo acompanhado nem publicação achada por ele,
 * ou quando não há contagem por origem. Serve ao Telegram e à notificação (só números e texto fixo).
 */
export function origemDasNovas(estado) {
  const e = estado || {};
  const porOab = Number(e.publicacoesHojeOab);
  const porProcesso = Number(e.publicacoesHojeProcesso);
  if (!Number.isFinite(porOab) || !Number.isFinite(porProcesso)) return "";
  if (porOab + porProcesso === 0) return "";
  if (!(Number(e.processosAcompanhados) > 0) && porProcesso === 0) return "";
  return " (" + porOab + " pela OAB, " + porProcesso + " em processos acompanhados)";
}

/** "às 07h12" no mesmo dia, "em 16/12/2026 às 07h12" em outro. */
function quandoDjen(iso, h) {
  const dia = dataDoInstante(iso);
  return (dia && dia !== h) ? "em " + dataBr(dia) + " às " + horaBr(iso) : "às " + horaBr(iso);
}

/**
 * Linha do resumo (modo "resumo") e do /situacao (modo "status") sobre a consulta ao DJEN. Falha
 * passageira não vira alarme: com uma consulta bem-sucedida hoje (estado.ultimaDjenOk), a linha é a
 * normal; sem nenhuma, diz que o robô continua tentando e busca o período quando o DJEN voltar.
 */
function linhaDjen(estado, h, modo) {
  const d = estado.djen;
  if (!d || !d.em) {
    return "DJEN: o robô ainda não fez nenhuma consulta. Confira direto no DJEN: " + DJEN_URL;
  }
  const okHoje = !!estado.ultimaDjenOk && dataDoInstante(estado.ultimaDjenOk) === h;
  if (d.ok === false && !okHoje) return linhaDjenSemResposta(estado, h, modo);
  if (d.falhaEnvio) {
    return "DJEN: consulta feita " + quandoDjen(d.em, h) + ", mas há publicações que não puderam ser avisadas (" +
      escaparHtml(resumirTexto(d.falhaEnvio, 200)) + "). Elas aparecem no painel do robô, no navegador.";
  }
  // A última tentativa ficou sem resposta, mas houve consulta bem-sucedida hoje: vale a dela.
  const em = d.ok === false ? estado.ultimaDjenOk : d.em;
  const quando = quandoDjen(em, h);
  const dia = dataDoInstante(em);
  const novas = typeof estado.publicacoesHoje === "number" ? estado.publicacoesHoje : Number(d.novas || 0);
  const aviso = dia && dia !== h ? " Hoje ainda não houve consulta, confira direto no DJEN." : "";
  const depois = d.ok === false && modo === "status"
    ? " A tentativa seguinte, às " + horaBr(d.em) + ", ficou sem resposta; o robô tenta de novo a cada meia hora." : "";
  if (novas === 0) {
    return "DJEN: consulta feita " + quando + ", nenhuma publicação nova." + aviso + depois;
  }
  return "DJEN: consulta feita " + quando + ", " + novas +
    (novas === 1 ? " publicação nova avisada" : " publicações novas avisadas") + origemDasNovas(estado) + "." + aviso + depois;
}

/** Linha do DJEN quando não houve consulta bem-sucedida hoje (resumo e /situacao). */
function linhaDjenSemResposta(estado, h, modo) {
  const d = estado.djen;
  const ok = estado.ultimaDjenOk;
  const partes = [];
  if (modo === "status") {
    partes.push("DJEN: sem resposta na última tentativa, " + quandoDjen(d.em, h) + ". Motivo: " +
      escaparHtml(motivoFalhaDjen(d.erro)));
    partes.push(ok ? "Última consulta bem-sucedida " + quandoDjen(ok, h) + "." : "Ainda não houve consulta bem-sucedida.");
    partes.push("O robô tenta de novo a cada meia hora e busca o período quando o DJEN voltar.");
    if (tipoFalhaDjen(d.erro) === "bloqueio") partes.push(EXPLICACAO_403);
  } else {
    partes.push(dataDoInstante(d.em) === h
      ? "DJEN: sem resposta nas tentativas de hoje até agora (última tentativa às " + horaBr(d.em) +
        "); o robô continua tentando e busca o período quando o DJEN voltar."
      : "DJEN: sem resposta na última tentativa, " + quandoDjen(d.em, h) +
        "; o robô continua tentando e busca o período quando o DJEN voltar.");
    if (ok) partes.push("Última consulta bem-sucedida " + quandoDjen(ok, h) + ".");
  }
  const novas = typeof estado.publicacoesHoje === "number" ? estado.publicacoesHoje : 0;
  if (novas > 0) partes.push("Hoje " + (novas === 1 ? "foi avisada 1 publicação." : "foram avisadas " + novas + " publicações."));
  return partes.join(" ");
}

/**
 * Linha do /situacao sobre o DataJud (uma linha só), que desde a 1.1.0 só alimenta a linha do
 * tempo e não avisa nada. Falha passageira não é notícia; processo sem resposta há 3 dias ou mais
 * sai em linha própria (linhasSemResposta).
 */
function linhaDatajud(estado) {
  const j = estado.datajud;
  if (!j || !j.em) return "DataJud (linha do tempo, sem aviso): ainda sem consulta.";
  const dia = dataBr(dataDoInstante(j.em));
  const consultados = Number(j.consultados || 0);
  return "DataJud (linha do tempo, sem aviso): última consulta em " + dia + ", " + consultados +
    (consultados === 1 ? " processo conferido." : " processos conferidos.");
}

/** Até 5 processos citados pelo nome; acima disso, a contagem dos demais. */
const MAX_SEM_RESPOSTA_CITADOS = 5;

/**
 * Linhas sobre processos sem resposta do DataJud há 3 dias ou mais (estado.datajudSemResposta),
 * com o número e o apelido de cada um e a causa provável. Vazio quando não há nenhum.
 */
function linhasSemResposta(estado) {
  const lista = Array.isArray(estado.datajudSemResposta) ? estado.datajudSemResposta : [];
  const linhas = [];
  for (const x of lista.slice(0, MAX_SEM_RESPOSTA_CITADOS)) {
    const ap = x.apelido ? " (" + esc(resumirTexto(x.apelido, 60)) + ")" : "";
    const desde = x.desde ? dataBr(x.desde).slice(0, 5) : "";
    linhas.push("O DataJud, serviço do CNJ, não respondeu sobre o processo <code>" + esc(cnjFormatar(x.digitos)) + "</code>" +
      ap + (desde ? " desde " + desde : " há alguns dias") + "; o robô continua tentando.");
  }
  if (lista.length > MAX_SEM_RESPOSTA_CITADOS) {
    const resto = lista.length - MAX_SEM_RESPOSTA_CITADOS;
    linhas.push(resto === 1 ? "O mesmo vale para mais 1 processo." : "O mesmo vale para mais " + resto + " processos.");
  }
  return linhas;
}

/**
 * Motivo da falha quando o lote de processos acompanhados fica para depois rodada após rodada sem
 * consultar nenhum (rotinas.LOTES_SEM_PROGRESSO_FALHA): vai para o registro, o painel e o motivo do
 * aviso do fim do dia (msgFalhaDjenDia).
 */
export function erroDjenLimitando(n) {
  const qtd = Number(n) || 0;
  return "O DJEN está limitando as consultas pelo número do processo, e " +
    (qtd === 1 ? "1 processo acompanhado ficou" : qtd + " processos acompanhados ficaram") +
    " sem conferência nas últimas rodadas. O robô continua tentando.";
}

/**
 * Explicação de quando o navegador não tem espaço para o robô guardar o que já avisou: o robô para
 * de avisar na rodada, para não repetir aviso (falhaEnvio da rotina do DJEN).
 */
export const ERRO_SEM_ESPACO = "O navegador ficou sem espaço para o robô guardar quais publicações já avisou. " +
  "Para não repetir aviso, o robô parou nesta rodada e tenta de novo na próxima.";

/**
 * Natureza da falha do DJEN, pelo texto de erro da rodada (rotinas junta os erros com " | "):
 * "bloqueio" (resposta 403), "limitando" (limite de consultas, 429 ou lote sem progresso),
 * "instavel" (5xx, tempo esgotado, sem resposta) ou "outro".
 */
export function tipoFalhaDjen(erro) {
  const e = String(erro || "");
  if (/\b403\b/.test(e)) return "bloqueio";
  if (/limitando as consultas|limitou o número de consultas|\b429\b/i.test(e)) return "limitando";
  if (/instável|fora do ar|não respondeu|não estava respondendo|interrompida|lento/i.test(e)) return "instavel";
  return "outro";
}

/** O que fazer quando o DJEN responde 403 (texto simples, serve ao Telegram e às telas). */
export const EXPLICACAO_403 = "O DJEN só aceita conexão vinda do Brasil e às vezes bloqueia um endereço de internet por um tempo. " +
  "Se você usa VPN ou rede corporativa com saída no exterior, desligar a VPN ou trocar de rede resolve. " +
  "Se não usa, o bloqueio costuma passar sozinho.";

/** Motivo da falha do DJEN numa frase curta, em texto simples (quem envia ao Telegram escapa). */
export function motivoFalhaDjen(erro) {
  const e = String(erro || "");
  switch (tipoFalhaDjen(e)) {
    case "bloqueio": return "o DJEN recusou a conexão deste computador (resposta 403).";
    case "limitando": {
      const m = /e (\d+) processos? acompanhados? fic(?:aram|ou)/.exec(e);
      return "o DJEN está limitando o número de consultas" +
        (m ? (m[1] === "1" ? ", e 1 processo acompanhado ficou sem conferência." : ", e " + m[1] + " processos acompanhados ficaram sem conferência.") : ".");
    }
    case "instavel": return "o DJEN ficou instável ou fora do ar.";
    default: {
      const primeiro = resumirTexto(e.split(" | ")[0], 200);
      return primeiro || "o DJEN não respondeu como esperado.";
    }
  }
}

/**
 * Aviso do fim do dia em que nenhuma consulta ao DJEN deu certo (rotinas.avisarFalhaDoDia), uma vez
 * por dia e fora do silêncio noturno. info: { tentativas, primeira (ISO), ultima (ISO), erro }.
 */
export function msgFalhaDjenDia(info) {
  const i = info || {};
  const n = Number(i.tentativas) || 0;
  const linhas = ["<b>O robô não conseguiu falar com o DJEN hoje</b>", ""];
  linhas.push((n === 1 ? "Foi 1 tentativa" : "Foram " + n + " tentativas") +
    (i.primeira ? " desde as " + horaBr(i.primeira) : "") +
    (i.ultima && i.ultima !== i.primeira ? ", a última às " + horaBr(i.ultima) : "") +
    (n === 1 ? ", sem sucesso." : ", sem sucesso em nenhuma."));
  linhas.push("Motivo: " + escaparHtml(motivoFalhaDjen(i.erro)));
  if (tipoFalhaDjen(i.erro) === "bloqueio") linhas.push(EXPLICACAO_403);
  linhas.push("");
  linhas.push("O que fazer: as publicações deste período serão buscadas assim que o DJEN voltar a responder, e o " +
    "robô continua tentando sozinho. Até lá, confira as publicações de hoje direto no DJEN: " + DJEN_URL);
  return linhas.join("\n");
}

/** Aviso de período que ficou fora da consulta (navegador fechado por mais que a janela de recuperação). */
export function msgLacunaDjen(de, ate) {
  return [
    "<b>Período sem consulta</b>",
    "",
    "O robô ficou sem consultar o DJEN por mais tempo do que consegue recuperar de uma vez. " +
      "Ficaram fora da consulta as publicações disponibilizadas de " + dataBr(de) + " a " +
      dataBr(ate) + ". Confira esse período direto no DJEN: " + DJEN_URL
  ].join("\n");
}

/**
 * O DJEN respondeu, mas o aviso não saiu. explicacao já vem em português (explicarErroTelegram).
 */
export function msgFalhaEnvio(explicacao, pendentes) {
  const n = Number(pendentes || 0);
  return [
    "<b>Publicações encontradas, mas não avisadas</b>",
    "",
    "O DJEN foi consultado e " + (n === 1 ? "há 1 publicação" : "há " + n + " publicações") +
      " que o robô não conseguiu avisar.",
    escaparHtml(resumirTexto(explicacao, 400)),
    "Elas aparecem no painel do robô, no navegador, e o envio é tentado de novo a cada meia hora."
  ].join("\n");
}

/**
 * Traduz a recusa do Telegram (que vem em inglês) para o que o advogado precisa fazer.
 * Texto simples, sem HTML.
 */
export function explicarErroTelegram(descricao) {
  const d = String(descricao || "");
  if (/blocked by the user/i.test(d)) {
    return "O Telegram recusou o aviso porque o bot está bloqueado na sua conversa. Abra a conversa com o bot no " +
      "Telegram e toque em Desbloquear ou Reiniciar; se não resolver, reconecte o bot nas configurações do Robô DJEN.";
  }
  if (/unauthorized|\b401\b/i.test(d)) {
    return "O Telegram não aceitou mais o token do bot (ele pode ter sido revogado no BotFather). Reconecte o bot " +
      "nas configurações do Robô DJEN.";
  }
  if (/chat not found|user is deactivated|can't initiate|bot was kicked|\b403\b/i.test(d)) {
    return "O Telegram não encontrou a sua conversa com o bot. Abra o bot no Telegram e toque em Iniciar; se não " +
      "resolver, reconecte o bot nas configurações do Robô DJEN.";
  }
  if (/too many requests|\b429\b/i.test(d)) {
    return "O Telegram pediu para o robô esperar antes de mandar mais mensagens. O envio continua sozinho na próxima rodada.";
  }
  const curta = resumirTexto(d, 120);
  return "O Telegram recusou o aviso" + (curta ? " (resposta do Telegram: " + curta + ")" : "") +
    ". O robô tenta de novo na próxima rodada; se repetir, reconecte o bot nas configurações do Robô DJEN.";
}

/** Boas-vindas, enviada quando o advogado conecta o Telegram. */
export function msgBoasVindas(nomeAdvogado) {
  const nome = nomeAdvogado ? " " + escaparHtml(resumirTexto(nomeAdvogado, 60)) : "";
  const linhas = [
    "<b>Olá" + (nome ? nome + "," : ",") + " o seu Robô DJEN está conectado!</b>",
    "",
    "Eu aviso aqui, no Telegram, as publicações do DJEN que saírem na sua OAB e as de cada processo " +
      "que você acompanhar, pelo número, mesmo sem a sua OAB.",
    "",
    "O que eu não faço: não cubro intimação pessoal, nem o Domicílio Judicial Eletrônico, " +
      "nem intimação feita dentro do sistema do tribunal. A linha do tempo do DataJud fica para " +
      "consulta e chega com semanas ou meses de atraso.",
    "",
    "A consulta é pela OAB: publicação em que o tribunal não informou a sua OAB como destinatária " +
      "(por exemplo, cadastro sem OAB ou com OAB de outra seccional) não chega aqui, salvo nos processos " +
      "que você acompanha, que são consultados também pelo número. Confira no DJEN também pelo seu nome.",
    "",
    "A consulta só acontece com o navegador aberto neste computador. Ao abrir, o robô recupera os " +
      "últimos 7 dias.",
    "",
    "Para começar, envie /menu ou toque no botão Menu, ao lado do campo de texto. Lá você acompanha " +
      "processos, muda as OABs e pausa os avisos, tudo por botões. A primeira resposta pode levar até um " +
      "minuto; depois dela, a conversa é imediata.",
    "",
    avisoFonte(),
    "",
    rodape()
  ];
  return linhas.join("\n");
}

/** Ajuda: o que o robô faz, o limite e os atalhos com barra. */
export function msgAjuda() {
  const linhas = [
    "<b>Como usar o Robô DJEN</b>",
    "",
    "Eu aviso aqui as publicações do DJEN que saírem na sua OAB e as de cada processo que você " +
      "acompanha, pelo número. A linha do tempo do DataJud fica para consulta, com atraso de semanas " +
      "ou meses.",
    "",
    "Envie /menu, ou toque no botão Menu ao lado do campo de texto, e escolha pelos botões. Também " +
      "vale colar um número de processo em qualquer mensagem: eu pergunto se você quer acompanhá-lo.",
    "",
    "<b>Atalhos para quem prefere digitar</b>",
    "/menu: abre o menu",
    "/acompanhar: acompanha um processo, passo a passo",
    "/processos: processos acompanhados",
    "/historico: publicações anteriores do DJEN, da mais recente para a mais antiga",
    "/oabs: OABs consultadas no DJEN",
    "/agora: consulta o DJEN já",
    "/situacao: situação do robô",
    "/pausar e /retomar: suspende e retoma os avisos",
    "/cancelar: encerra a conversa em andamento",
    "",
    "Respondo em cerca de um segundo enquanto o navegador estiver aberto no computador em que a " +
      "extensão está instalada. Logo depois de ele abrir, a primeira resposta pode levar até meio minuto.",
    "",
    avisoFonte(),
    "",
    rodape()
  ];
  return linhas.join("\n");
}

/** Situação do robô (resposta ao /status). */
export function msgStatus(estado) {
  const e = estado || {};
  const h = hoje();
  const linhas = ["<b>Situação do Robô DJEN</b>", ""];
  linhas.push(e.pausado ? "Avisos: PAUSADOS (para voltar, toque em Retomar avisos no menu ou envie /retomar)." : "Avisos: ativos.");
  if (e.oabs && e.oabs.length) linhas.push("OABs consultadas: " + escaparHtml(e.oabs.join(", ")));
  if (typeof e.processos === "number") linhas.push("Processos acompanhados: " + e.processos);
  linhas.push(linhaDjen(e, h, "status"));
  linhas.push(linhaDatajud(e));
  for (const l of linhasSemResposta(e)) linhas.push(l);
  if (e.horaResumo !== undefined && e.horaResumo !== null) {
    linhas.push("Resumo diário: às " + e.horaResumo + "h.");
  }
  linhas.push("Versão: " + escaparHtml(e.versao || VERSAO));
  linhas.push("");
  linhas.push(avisoFonte());
  return linhas.join("\n");
}

// ---------------------------------------------------------------------------
// Mensagens específicas de comando
// ---------------------------------------------------------------------------

function esc(v) {
  return escaparHtml(String(v === null || v === undefined ? "" : v));
}

export function msgCmdErroInterno() {
  return "Não consegui concluir esse pedido agora. Tente de novo em alguns minutos. " +
    "Se o problema continuar, abra o painel do Robô DJEN no navegador e veja a situação.";
}

export function msgCmdDesconhecido(comando) {
  return "Não conheço o comando <code>/" + esc(comando) + "</code>. Envie /ajuda para ver a lista.";
}

export function msgCmdCnjInvalido() {
  return "Não reconheci um número de processo válido nessa mensagem. O número tem 20 dígitos, no formato " +
    "<code>NNNNNNN-DD.AAAA.J.TR.OOOO</code>, e o dígito verificador precisa conferir. " +
    "Confira se não faltou ou sobrou algum dígito.";
}

export function msgCmdJaAcompanhado(cnj, apelido) {
  const ap = apelido ? " (" + esc(apelido) + ")" : "";
  return "O processo <code>" + esc(cnj) + "</code>" + ap + " já está sendo acompanhado.";
}

export function msgCmdLimite(tipo, max) {
  if (tipo === "oabs") {
    return "Você já tem " + max + " OABs ativas, que é o limite. Para incluir outra, " +
      "remova uma antes, em Minhas OABs, no menu.";
  }
  return "Você já acompanha " + max + " processos, que é o limite. Para incluir outro, " +
    "pare de acompanhar um antes, em Processos acompanhados, no menu.";
}

/**
 * Aviso posterior ao cadastro: o DataJud respondeu não ter o processo, e o DJEN não tem publicação
 * dele. Número possivelmente errado. info: { cnj, apelido }
 */
export function msgCmdProcessoNaoLocalizado(info) {
  const linhas = [];
  linhas.push("<b>Confira o número do processo</b>");
  linhas.push("<code>" + esc(info.cnj) + "</code>" + (info.apelido ? " (" + esc(info.apelido) + ")" : ""));
  linhas.push("");
  linhas.push("O DataJud respondeu que não tem registro deste processo, e o DJEN não tem publicação dele. Isso acontece " +
    "com número digitado errado, processo em segredo de justiça, processo muito recente ou tribunal que ainda não enviou os dados.");
  linhas.push("Se o número estiver certo, pode deixar: o robô continua acompanhando e avisa a primeira publicação que sair " +
    "no DJEN. Se estiver errado, toque em Parar de acompanhar.");
  return linhas.join("\n");
}

/**
 * Linhas sobre o DJEN na confirmação do cadastro. s: retorno de processoDjen.semear
 * ({ ok, total, ultima }). html: com marcação do Telegram.
 */
function linhasDjenCadastro(s, html) {
  const e = html ? esc : (v) => String(v === null || v === undefined ? "" : v);
  const x = s || {};
  if (!x.ok) {
    return ["O DJEN não respondeu agora. Na próxima consulta, o robô marca como vistas as publicações que já existem " +
      "e passa a avisar as novas."];
  }
  const total = Number(x.total) || 0;
  if (!total || !x.ultima) {
    return ["Ainda sem publicação no DJEN. O robô avisa a primeira que sair, com ou sem a sua OAB."];
  }
  const u = x.ultima;
  const detalhes = [u.tipo, u.orgao].filter(Boolean).map((v) => e(resumirTexto(v, 80))).join(", ");
  return [
    (total === 1 ? "No DJEN há 1 publicação dele" : "No DJEN há " + total + " publicações dele") +
      "; a última em " + dataBr(u.dataDisponibilizacao) + (detalhes ? " (" + detalhes + ")" : "") + ".",
    (total === 1 ? "Ela ficou marcada como vista" : "Elas ficaram marcadas como vistas") +
      ", e o robô avisa cada publicação nova, com ou sem a sua OAB."
  ];
}

/**
 * Frase do processo de tribunal sem índice no DataJud (STF, por exemplo), que desde a 1.1.0 entra
 * do mesmo jeito, porque o DJEN é a fonte principal. É também a situação gravada no processo
 * (comandos.SITUACAO_SEM_DATAJUD), que as telas mostram no lugar da do DataJud.
 */
export const FRASE_SEM_DATAJUD = "O DataJud não cobre este tribunal, então este processo fica sem linha do tempo.";
export const SITUACAO_SEM_DATAJUD = FRASE_SEM_DATAJUD;

/**
 * Texto simples da confirmação do cadastro no painel e nas configurações. s: retorno de semear;
 * semDatajud: o tribunal não tem índice no DataJud.
 */
export function textoCadastroDjen(s, reativado, semDatajud) {
  const linhas = [reativado ? "Processo voltou à lista de acompanhados." : "Processo incluído."];
  for (const l of linhasDjenCadastro(s, false)) linhas.push(l);
  linhas.push(semDatajud ? FRASE_SEM_DATAJUD : "A linha do tempo do DataJud chega depois, só para consulta.");
  return linhas.join(" ");
}

/**
 * Processo adicionado no Telegram. info: { cnj, apelido, reativado, ativos, max, djen (retorno de
 * processoDjen.semear) }
 */
export function msgCmdProcessoAdicionado(info) {
  const linhas = [];
  linhas.push("<b>" + (info.reativado ? "Acompanhamento retomado" : "Processo adicionado") + "</b>");
  linhas.push("<code>" + esc(info.cnj) + "</code>" + (info.apelido ? " (" + esc(info.apelido) + ")" : ""));
  linhas.push("");
  for (const l of linhasDjenCadastro(info.djen, true)) linhas.push(l);
  linhas.push("");
  linhas.push("A consulta ao DJEN é feita três vezes por dia, com o navegador aberto. " + (info.semDatajud
    ? FRASE_SEM_DATAJUD
    : "A linha do tempo do DataJud (classe, órgão e andamentos) chega depois, para consulta no botão Linha do tempo; " +
      "ela atrasa semanas ou meses e não gera aviso."));
  linhas.push("Acompanhando " + info.ativos + " de " + info.max + " processos.");
  return linhas.join("\n");
}

export function msgCmdProcessoNaoEncontrado(referencia) {
  return "Não achei <code>" + esc(referencia) + "</code> entre os processos acompanhados. " +
    "Envie /processos para ver a lista.";
}

export function msgCmdProcessoRemovido(cnj, apelido) {
  const ap = apelido ? " (" + esc(apelido) + ")" : "";
  return "Pronto. Parei de acompanhar o processo <code>" + esc(cnj) + "</code>" + ap + ".";
}

export function msgCmdOabInvalida() {
  return "Não entendi a OAB. Envie o número e a sigla do estado, por exemplo " +
    "<code>/addoab 123456 SP</code>.";
}

export function msgCmdOabAdicionada(oab, uf) {
  return "OAB " + esc(oab) + "/" + esc(uf) + " incluída. " +
    "As publicações dela passam a ser consultadas na próxima rodada, ou agora, pelo botão Consultar agora do menu.";
}

export function msgCmdOabRemovida(oab, uf) {
  return "OAB " + esc(oab) + "/" + esc(uf) + " removida. Não consulto mais as publicações dela.";
}

export function msgCmdOabJaCadastrada(oab, uf) {
  return "A OAB " + esc(oab) + "/" + esc(uf) + " já está cadastrada e ativa.";
}

export function msgCmdOabNaoCadastrada(oab, uf) {
  return "A OAB " + esc(oab) + "/" + esc(uf) + " não está na sua lista. Envie /oabs para ver as cadastradas.";
}

export function msgCmdSemOabs() {
  return "Não há nenhuma OAB ativa para consultar. Inclua uma em Minhas OABs, no menu.";
}

export function msgCmdPausado() {
  return "Robô pausado. Não envio mais publicações nem o resumo diário até você tocar em " +
    "Retomar avisos, no menu, ou enviar /retomar. Sem o resumo, o silêncio não quer dizer que não houve publicação. " +
    "Durante a pausa as publicações continuam saindo no DJEN, então consulte-o direto, em " + DJEN_URL;
}

/** info opcional: { desde, foraDe, foraAte } (datas "AAAA-MM-DD"). */
export function msgCmdRetomado(info) {
  const i = info || {};
  let texto = "Robô retomado. Volto a consultar o DJEN nos horários de sempre.";
  if (i.desde) {
    texto += " A próxima consulta cobre as publicações disponibilizadas desde " + dataBr(i.desde) +
      ". Se quiser fazê-la agora, envie /agora.";
  } else {
    texto += " Se quiser consultar agora, envie /agora.";
  }
  if (i.foraDe && i.foraAte) {
    texto += "\nAtenção: as publicações de " + dataBr(i.foraDe) + " a " + dataBr(i.foraAte) +
      " ficam fora da consulta, porque o período é longo demais. Confira esse período direto no DJEN: " + DJEN_URL;
  }
  return texto;
}

export function msgCmdPausadoNaoAgora() {
  return "O robô está pausado. Toque em Retomar avisos, no menu, e depois em Consultar agora.";
}

export function msgCmdAgoraIniciando() {
  return "Consultando o DJEN agora. Pode levar alguns instantes.";
}

/** r: { dias, ok, pulou, novas, pendentes, erro } */
export function msgCmdAgoraResumo(r) {
  const linhas = [];
  if (r.pulou) {
    linhas.push("Não fiz a consulta agora. Tente de novo em alguns minutos ou confira direto no DJEN: " + DJEN_URL);
    return linhas.join("\n");
  }
  if (r.novas > 0) {
    linhas.push("Consulta concluída: " + r.novas + (r.novas === 1 ? " publicação nova enviada" : " publicações novas enviadas") + " acima.");
  } else if (r.ok) {
    linhas.push("Consulta concluída: nenhuma publicação nova nos últimos " + r.dias + " dias.");
  }
  if (r.pendentes > 0) {
    linhas.push("Ainda há " + r.pendentes + " a enviar. Elas seguem na próxima rodada automática, " +
      "ou envie /agora de novo.");
  }
  if (!r.ok) {
    linhas.push("Atenção: a consulta ao DJEN não funcionou por completo" +
      (r.erro ? " (" + esc(String(r.erro).slice(0, 300)) + ")" : "") +
      ". Não presuma que não há publicações; confira direto no DJEN: " + DJEN_URL);
  }
  return linhas.join("\n");
}

/** Resposta única a quem não é o dono do robô. */
export function msgEstranho() {
  return "Este robô é de uso pessoal. Para ter o seu: " + REPO_URL;
}

/** Resposta única a quem escreve ao bot antes de ele estar conectado a um chat. */
export function msgNaoConectado() {
  return "Este robô ainda não está conectado. Para conectar, abra o link que a página de configurações " +
    "da extensão Robô DJEN mostra, e toque em Iniciar.";
}

// ---------------------------------------------------------------------------
// Conversa guiada: menu, telas e passo a passo (contrato-conversa.md, seções 3 e 6)
// ---------------------------------------------------------------------------

/**
 * Rótulos dos botões: começam com verbo ou são o nome da tela, até 24 caracteres, sem emoji.
 */
export const ROTULOS = {
  processos: "Processos acompanhados",
  oabs: "Minhas OABs",
  agora: "Consultar agora",
  situacao: "Situação do robô",
  pausar: "Pausar avisos",
  retomar: "Retomar avisos",
  ajuda: "Ajuda",
  menu: "Menu",
  voltar: "Voltar",
  cancelar: "Cancelar",
  pular: "Pular",
  anterior: "Anterior",
  proxima: "Próxima",
  acompanharUm: "Acompanhar um processo",
  acompanharNovo: "Acompanhar novo processo",
  acompanhar: "Acompanhar",
  acompanharTodos: "Acompanhar todos",
  nao: "Não",
  verProcessos: "Ver processos",
  verProcesso: "Ver processo",
  renomear: "Renomear",
  pararAcompanhar: "Parar de acompanhar",
  simParar: "Sim, parar",
  tirarApelido: "Tirar o apelido",
  adicionarOab: "Adicionar OAB",
  removerOab: "Remover esta OAB",
  simRemover: "Sim, remover",
  confirmarPausa: "Pausar",
  historico: "Publicações anteriores",
  maisAntigas: "Mais antigas",
  maisRecentes: "Mais recentes",
  buscarDeNovo: "Buscar de novo",
  linhaDoTempo: "Linha do tempo",
  publicacoesProcesso: "Publicações"
};

/** Comandos do botão Menu do Telegram (setMyCommands), nesta ordem. */
export const COMANDOS_MENU = [
  { command: "menu", description: "Abrir o menu" },
  { command: "acompanhar", description: "Acompanhar um processo" },
  { command: "processos", description: "Ver os processos acompanhados" },
  { command: "historico", description: "Ver publicações anteriores" },
  { command: "oabs", description: "Ver e mudar as OABs" },
  { command: "agora", description: "Consultar o DJEN agora" },
  { command: "situacao", description: "Ver a situação do robô" },
  { command: "pausar", description: "Pausar os avisos" },
  { command: "retomar", description: "Retomar os avisos" },
  { command: "ajuda", description: "Como usar o robô" }
];

function plural(n, um, varios) { return n + " " + (n === 1 ? um : varios); }

/**
 * Menu principal. info: { oabs (ativas), processos (ativos), pausado, prefixo }. prefixo é uma
 * frase que vem antes (por exemplo, a de fluxo cancelado).
 */
export function msgMenu(info) {
  const i = info || {};
  const oabs = Number(i.oabs) || 0;
  const procs = Number(i.processos) || 0;
  const estado = plural(oabs, "OAB consultada", "OABs consultadas") + ", " +
    plural(procs, "processo acompanhado", "processos acompanhados") + ". " +
    (i.pausado ? "Avisos pausados." : "Avisos ativos.");
  const linhas = [];
  if (i.prefixo) linhas.push(esc(i.prefixo), "");
  linhas.push("<b>Robô DJEN.</b> O que você quer fazer?", estado);
  return linhas.join("\n");
}

export function msgFluxoCancelado() {
  return "Tudo bem, nada foi alterado.";
}

/** Aviso curto do toque num botão de conversa antiga (answerCallbackQuery, texto simples). */
export function msgBotaoVencido() {
  return "Esse botão é de uma conversa antiga.";
}

/** Tela dos processos. info: { total, max, pagina (0...), paginas } */
export function msgTelaProcessos(info) {
  const i = info || {};
  const linhas = ["<b>Processos acompanhados</b> (" + i.total + " de " + i.max + ")",
    "Toque em um processo para ver os detalhes, renomear ou parar de acompanhar."];
  if (i.paginas > 1) linhas.push("Página " + (i.pagina + 1) + " de " + i.paginas + ".");
  return linhas.join("\n");
}

export function msgTelaProcessosVazia() {
  return "<b>Processos acompanhados</b>\n" +
    "Você ainda não acompanha nenhum processo. Acompanhar é receber aqui cada publicação nova do processo no " +
    "DJEN, pelo número, com ou sem a sua OAB. A linha do tempo do DataJud fica para consulta.";
}

/** Rótulo do botão de um processo na lista: o apelido ou o número formatado. */
export function rotuloProcesso(p) {
  const ap = String((p && p.apelido) || "").trim();
  if (ap) return resumirTexto(ap, 40);
  return cnjFormatar(p && p.digitos);
}

/** Linha do DJEN no detalhe do processo, a partir de djenUltima e djenSemeadoEm. */
function linhaDjenProcesso(x) {
  if (x.djenUltima && x.djenUltima.data) {
    const u = x.djenUltima;
    const detalhes = [u.tipo, u.orgao].filter(Boolean).map((v) => esc(resumirTexto(v, 80))).join(", ");
    return "Última publicação no DJEN: " + dataBr(u.data) + (detalhes ? " (" + detalhes + ")" : "") + ".";
  }
  if (x.djenSemeadoEm) return "Ainda sem publicação no DJEN.";
  return "Publicações no DJEN: aguardando a primeira consulta pelo número.";
}

/**
 * Detalhe de um processo. p: { digitos, apelido, tribunal, djenUltima, djenSemeadoEm, ultimaVista,
 * ultimaDescricao, ultimaConsulta, situacao }
 */
export function msgTelaProcesso(p) {
  const x = p || {};
  const linhas = ["<b>Processo</b> <code>" + esc(cnjFormatar(x.digitos)) + "</code>"];
  linhas.push(x.apelido ? "Apelido: " + esc(x.apelido) : "Sem apelido.");
  if (x.tribunal) linhas.push("Tribunal: " + esc(x.tribunal));
  linhas.push(linhaDjenProcesso(x));
  linhas.push("O robô avisa cada publicação nova deste processo no DJEN.");
  linhas.push("");
  if (x.ultimaDescricao) {
    const data = x.ultimaVista ? ", em " + dataBr(String(x.ultimaVista).slice(0, 10)) : "";
    linhas.push("Último andamento no DataJud: " + esc(x.ultimaDescricao) + data + ".");
  }
  const sit = String(x.situacao || "");
  if (semDatajud(x)) {
    linhas.push(FRASE_SEM_DATAJUD);
    return linhas.join("\n");
  }
  if (/^aguardando/i.test(sit)) {
    linhas.push("Situação: aguardando a primeira consulta ao DataJud.");
  } else if (sit && sit !== "OK") {
    linhas.push("Situação: " + esc(sit));
  } else if (!x.ultimaDescricao && x.ultimaConsulta) {
    linhas.push("O DataJud ainda não tem andamentos registrados para este processo.");
  }
  if (x.ultimaConsulta) linhas.push("Última consulta ao DataJud: " + dataBr(String(x.ultimaConsulta).slice(0, 10)) + ".");
  linhas.push("<i>O DataJud atrasa semanas ou meses e não gera aviso.</i>");
  return linhas.join("\n");
}

/**
 * Tela "Publicações" do processo no Telegram: as mais recentes do DJEN pelo número.
 * info: { cnj, apelido, itens (ItemProcesso enfeitado), total, erro, maximo }
 */
export function msgTelaPublicacoesProcesso(info) {
  const i = info || {};
  const itens = Array.isArray(i.itens) ? i.itens : [];
  const max = Number(i.maximo) || 5;
  const linhas = ["<b>Publicações</b> <code>" + esc(i.cnj) + "</code>" + (i.apelido ? " (" + esc(i.apelido) + ")" : "")];
  if (!itens.length) {
    linhas.push(i.erro ? "Não há publicações guardadas deste processo." : "O DJEN não tem publicação deste processo.");
  } else {
    const total = Number(i.total);
    linhas.push(itens.length > max || (Number.isFinite(total) && total > max)
      ? "As " + max + " mais recentes no DJEN" + (Number.isFinite(total) && total > 0 ? ", de " + total : "") + ". Toque no número para abrir."
      : "Da mais recente para a mais antiga. Toque no número para abrir.");
    linhas.push("");
    itens.slice(0, max).forEach((it, n) => {
      const partes = [dataBr(it.data)];
      if (it.tribunal) partes.push(esc(resumirTexto(it.tribunal, 20)));
      partes.push(esc(resumirTexto(it.tipo || "Publicação", 40)));
      if (it.orgao) partes.push(esc(resumirTexto(it.orgao, 60)));
      linhas.push("<b>" + (n + 1) + ".</b> " + partes.join(" · "));
    });
  }
  if (i.erro) {
    linhas.push("");
    linhas.push("<i>Atenção: " + esc(resumirTexto(i.erro, 200)) + " A lista mostra o que estava guardado; confira direto no DJEN: " + DJEN_URL + "</i>");
  }
  return linhas.join("\n");
}

export function msgPerguntaNumero() {
  return "Mande o número do processo. Pode colar do jeito que estiver, com ou sem pontos.";
}

/**
 * Número recusado no passo a passo. d: { motivo: "vazio" | "quantidade" | "verificador", quantidade }
 */
export function msgNumeroRecusado(d) {
  const x = d || {};
  if (x.motivo === "quantidade") {
    return "Esse número tem " + plural(Number(x.quantidade) || 0, "dígito", "dígitos") + ", e o número de processo " +
      "tem 20 (formato <code>NNNNNNN-DD.AAAA.J.TR.OOOO</code>). Confira se faltou ou sobrou algum e mande de novo.";
  }
  if (x.motivo === "verificador") {
    return "Os 20 dígitos chegaram, mas o dígito verificador (os dois algarismos depois do traço) não confere. " +
      "Confira se algum dígito foi trocado e mande de novo.";
  }
  return "Não achei um número nessa mensagem. Mande só o número do processo, ou toque em Cancelar.";
}

export function msgPerguntaApelido(cnj) {
  return "Processo <code>" + esc(cnj) + "</code>.\n" +
    "Quer dar um apelido a ele? Mande o apelido, por exemplo o nome do cliente.";
}

export function msgConfirmarColado(cnj) {
  return "Acompanhar o processo <code>" + esc(cnj) + "</code>?";
}

/** n números válidos colados de uma vez; ignorados: números além do teto de 10; invalidos: com dígito errado. */
export function msgConfirmarColados(n, ignorados, invalidos) {
  const linhas = ["Encontrei " + n + " números de processo. Acompanhar todos?"];
  if (invalidos > 0) linhas.push(plural(invalidos, "número tem", "números têm") + " o dígito verificador errado e fica" + (invalidos === 1 ? "" : "m") + " de fora.");
  if (ignorados > 0) linhas.push("Só os 10 primeiros entram; mande os demais em outra mensagem.");
  return linhas.join("\n");
}

/**
 * Resultado de vários números colados, numa mensagem só.
 * itens: [{ cnj, resultado: "incluido" | "retomado" | "ja" | "limite", semDatajud? }], ativos, max
 *   semDatajud: tribunal sem índice no DataJud (entra, sem linha do tempo)
 */
export function msgResultadoColados(itens, ativos, max) {
  const frases = {
    incluido: "incluído.",
    retomado: "acompanhamento retomado.",
    ja: "já estava na lista.",
    limite: "não incluído, porque a lista chegou ao limite de " + max + " processos."
  };
  const linhas = ["<b>Processos colados</b>", ""];
  for (const it of itens || []) {
    linhas.push("<code>" + esc(it.cnj) + "</code>: " + (frases[it.resultado] || esc(it.resultado)) +
      (it.semDatajud ? " O DataJud não cobre este tribunal, então ele fica sem linha do tempo." : ""));
  }
  linhas.push("");
  linhas.push("As publicações que já existem no DJEN ficam marcadas como vistas, e o robô avisa cada publicação nova " +
    "destes processos. A linha do tempo do DataJud chega depois, só para consulta. " +
    "Acompanhando " + ativos + " de " + max + " processos.");
  return linhas.join("\n");
}

/**
 * Processos colados que o DataJud respondeu não ter, depois da primeira consulta.
 * cnjs: números formatados.
 */
export function msgColadosNaoLocalizados(cnjs) {
  const lista = Array.isArray(cnjs) ? cnjs : [];
  const linhas = [lista.length === 1
    ? "<b>Confira o número do processo</b>"
    : "<b>Confira o número de " + lista.length + " processos</b>", ""];
  for (const c of lista) linhas.push("<code>" + esc(c) + "</code>");
  linhas.push("");
  linhas.push("O DataJud respondeu que não tem registro " + (lista.length === 1 ? "deste processo" : "destes processos") +
    ", e o DJEN não tem publicação " + (lista.length === 1 ? "dele" : "deles") + ". Isso acontece com número digitado errado, " +
    "segredo de justiça ou tribunal que ainda não enviou os dados. Se o número estiver certo, pode deixar: o robô avisa a " +
    "primeira publicação que sair. Se estiver errado, abra o processo em Ver processos e toque em Parar de acompanhar.");
  return linhas.join("\n");
}

export function msgPerguntaRenomear(cnj, apelidoAtual) {
  return "Mande o novo apelido para o processo <code>" + esc(cnj) + "</code>." +
    (apelidoAtual ? "\nHoje ele se chama " + esc(apelidoAtual) + "." : "");
}

export function msgApelidoVazio() {
  return "O apelido ficou vazio. Mande um texto, ou toque em Tirar o apelido.";
}

export function msgApelidoMudado(cnj, apelido) {
  return "Pronto. O processo <code>" + esc(cnj) + "</code> agora se chama " + esc(apelido) + ".";
}

export function msgApelidoTirado(cnj) {
  return "Pronto. O processo <code>" + esc(cnj) + "</code> ficou sem apelido.";
}

export function msgConfirmarRemover(cnj, apelido) {
  return "Parar de acompanhar <code>" + esc(cnj) + "</code>" + (apelido ? " (" + esc(apelido) + ")" : "") +
    "? O robô deixa de avisar as publicações dele.";
}

/** oabs: [{ oab, uf, ativa }] */
export function msgTelaOabs(oabs, max) {
  const lista = oabs || [];
  if (!lista.length) {
    return "<b>Minhas OABs</b>\nNenhuma OAB cadastrada. Sem OAB, não há publicação a buscar no DJEN.";
  }
  return "<b>Minhas OABs</b>\nAs publicações do DJEN são buscadas por estas inscrições (até " + max + "). " +
    "Toque em uma para remover.";
}

/** Rótulo do botão de uma OAB: "987654/SP". */
export function rotuloOab(o) {
  return String((o && o.oab) || "") + "/" + String((o && o.uf) || "");
}

export function msgTelaOab(o) {
  return "<b>OAB " + esc(rotuloOab(o)) + "</b>\n" + (o && o.ativa === false
    ? "Desativada nas configurações da extensão: as publicações dela não são buscadas."
    : "Ativa: as publicações dela são buscadas no DJEN.");
}

export function msgConfirmarRemoverOab(o) {
  return "Remover a OAB " + esc(rotuloOab(o)) + "? As publicações dela deixam de ser buscadas no DJEN.";
}

/** A OAB é a única ativa e não sai (sem OAB não há publicação a buscar). */
export function msgUltimaOab(o) {
  return "A OAB " + esc(rotuloOab(o)) + " é a única ativa, e sem OAB não há publicação a buscar. " +
    "Se quer parar os avisos por um tempo, use Pausar avisos.";
}

export function msgPerguntaOab() {
  return "Mande o número da OAB. Se quiser, já com a UF, por exemplo 123456 SP.";
}

export function msgOabNumeroRecusado() {
  return "Não achei o número da OAB nessa mensagem. Mande só os algarismos (até 7), com a UF se quiser, " +
    "por exemplo 123456 SP.";
}

export function msgPerguntaUf(oab) {
  return "OAB " + esc(oab) + ". De qual estado?";
}

export function msgUfRecusada() {
  return "Não reconheci a UF. Toque em um dos estados abaixo, ou mande a sigla, por exemplo SP.";
}

export function msgConfirmarPausa() {
  return "Pausar os avisos?\nEnquanto pausado, o robô não busca nem avisa publicações. O resumo diário também " +
    "para, e você retoma quando quiser, pelo menu.";
}

// ---------------------------------------------------------------------------
// Histórico no Telegram (contrato-historico.md, seção 3)
// ---------------------------------------------------------------------------

/** Data a partir da qual a cobertura do DJEN deixa de ser parcial (medido em 17/12/2026, inferência). */
const COBERTURA_PLENA = "2025-01-01";

/**
 * Uma linha da lista do histórico: "16/12/2026 · TJSP · Intimação · 0000123-52.2024.8.26.0100", com
 * o apelido do processo acompanhado no lugar do número. it: ItemPagina do historico.js.
 */
export function linhaHistorico(it) {
  const x = it || {};
  const partes = [dataBr(x.data)];
  if (x.tribunal) partes.push(esc(resumirTexto(x.tribunal, 20)));
  partes.push(esc(resumirTexto(x.tipo || "Publicação", 40)));
  const ap = String(x.apelido || "").trim();
  if (ap) partes.push(esc(resumirTexto(ap, 40)));
  else if (x.processoFormatado) partes.push(esc(x.processoFormatado));
  else partes.push("sem número de processo");
  return partes.filter(Boolean).join(" · ");
}

/**
 * Tela das publicações anteriores. info: { itens, pagina (0...), tamanho, fim, cobertoAte,
 * incompleto, limiteAlcancado, erro }, no formato de historico.paginaPublicacoes.
 */
export function msgTelaHistorico(info) {
  const i = info || {};
  const itens = i.itens || [];
  const pagina = Number(i.pagina) || 0;
  const linhas = ["<b>Publicações anteriores</b>" + (pagina > 0 || i.temMaisAntigas ? " (página " + (pagina + 1) + ")" : "")];
  if (!itens.length) {
    if (pagina === 0 && i.fim) {
      linhas.push("Não há publicações no DJEN para as suas OABs desde " + dataBr(i.cobertoAte) + ".");
    } else if (pagina === 0 && !i.erro && !i.incompleto) {
      linhas.push("Nenhuma publicação encontrada no DJEN para as suas OABs" +
        (i.cobertoAte ? " desde " + dataBr(i.cobertoAte) : "") + ".");
    } else if (i.fim) {
      linhas.push("Não há publicações mais antigas no DJEN para as suas OABs. A busca vai até " + dataBr(i.cobertoAte) + ".");
    } else if (!i.erro && !i.incompleto) {
      linhas.push("Nenhuma publicação nesta página.");
    }
  } else {
    linhas.push("Da mais recente para a mais antiga. Toque no número para abrir a publicação.");
    linhas.push("");
    itens.forEach((it, n) => linhas.push("<b>" + (n + 1) + ".</b> " + linhaHistorico(it)));
  }
  const notas = [];
  if (itens.length && i.fim && !i.temMaisAntigas) {
    // A data é a da publicação mais antiga mostrada; cobertoAte, com fim, é só o piso da busca.
    notas.push("Não há publicações anteriores a " + dataBr(itens[itens.length - 1].data) + " no DJEN para as suas OABs. " +
      "A busca vai até " + dataBr(i.cobertoAte) + ".");
  }
  if (i.incompleto) {
    notas.push("A busca no DJEN parou para não demorar demais. Toque em Buscar de novo para continuar de onde parou.");
  }
  if (i.limiteAlcancado) {
    notas.push("O histórico guardado chegou ao limite de publicações. As mais antigas que essas se consultam direto no DJEN: " + DJEN_URL);
  }
  if (i.erro) {
    notas.push("Atenção: " + esc(resumirTexto(i.erro, 300)) + " A lista pode estar incompleta; confira direto no DJEN: " + DJEN_URL);
  }
  const antigas = itens.some((it) => String(it.data || "") < COBERTURA_PLENA) ||
    (i.fim && String(i.cobertoAte || "") < COBERTURA_PLENA);
  if (antigas) notas.push("Antes de 2025, o DJEN pode não ter todas as publicações: a lista desse período pode estar incompleta.");
  if (notas.length) {
    linhas.push("");
    for (const n of notas) linhas.push("<i>" + n + "</i>");
  }
  return linhas.join("\n");
}

/** Aviso de busca em curso. fim: "AAAA-MM-DD" do fim da janela consultada (ou ""). */
export function msgHistoricoBuscando(fim) {
  const r = /^(\d{4})-(\d{2})/.exec(String(fim || ""));
  return "<b>Publicações anteriores</b>\nBuscando no DJEN publicações" + (r ? " de " + r[2] + "/" + r[1] : "") +
    "... Pode levar alguns segundos.";
}

export function msgHistoricoSemOab() {
  return "<b>Publicações anteriores</b>\nNenhuma OAB ativa. O histórico é buscado no DJEN pelas suas OABs: inclua " +
    "uma em Minhas OABs.";
}

/** Aviso curto (answerCallbackQuery) do toque numa publicação que saiu do histórico guardado. */
export function msgHistoricoItemSumiu() {
  return "Essa publicação saiu do histórico guardado. Abra Publicações anteriores de novo.";
}

/**
 * Publicação aberta do histórico: o mesmo formato do aviso (msgPublicacao), com uma linha que diz
 * que ela é do histórico. item: ItemPagina (avisadoEm, textoCortado, origem); pub: paraPublicacao(item).
 */
export function msgPublicacaoHistorico(pub, item) {
  const it = item || {};
  const cabeca = it.avisadoEm
    ? "<i>Publicação anterior, do histórico. O robô a avisou em " + dataBr(dataDoInstante(it.avisadoEm)) + ".</i>"
    : "<i>Publicação anterior, do histórico.</i>";
  const linhas = [cabeca, "", msgPublicacao(pub)];
  if (it.textoCortado || it.origem === "avisada" || !it.texto) {
    linhas.push("<i>O texto guardado aqui é parcial. O texto integral está na certidão e no DJEN.</i>");
  }
  return linhas.join("\n");
}

/**
 * Linha do tempo guardada de um processo. lt: o retorno de historico.linhaDoTempo; maximo: quantos
 * movimentos mostrar (os mais recentes).
 */
export function msgLinhaDoTempo(lt, maximo) {
  const x = lt || {};
  const max = Number(maximo) || 10;
  const movs = x.movimentos || [];
  const numero = x.processoFormatado || cnjFormatar(x.processo);
  const linhas = ["<b>Linha do tempo</b> <code>" + esc(numero) + "</code>" + (x.apelido ? " (" + esc(x.apelido) + ")" : "")];
  linhas.push("<i>Andamentos registrados no DataJud (CNJ)" +
    (x.consultadoEm ? ", consulta de " + dataBr(dataDoInstante(x.consultadoEm)) : "") + ".</i>");
  linhas.push("");
  if (!movs.length) {
    linhas.push(x.encontrado === false
      ? "O DataJud não tem registro deste processo. Isso acontece com processo em segredo de justiça, muito recente ou de tribunal que ainda não enviou os dados."
      : "O DataJud ainda não tem andamentos registrados para este processo.");
  }
  for (let i = 0; i < movs.length && i < max; i++) {
    const mov = movs[i];
    const grau = mov.grau ? " (" + esc(grauTexto(mov.grau)) + ")" : "";
    linhas.push(dataBr(mov.dataHora) + ": " + esc(mov.descricao || "") + grau);
  }
  if (movs.length > max) {
    linhas.push("");
    linhas.push("Mostrei os " + max + " mais recentes de " + movs.length + ". A linha inteira está na página Histórico da extensão, no navegador.");
  }
  linhas.push("");
  linhas.push((x.ultimaCarga ? "Última carga do tribunal no DataJud: " + dataBr(x.ultimaCarga) + ". " : "") +
    "O DataJud pode atrasar semanas ou meses em relação ao tribunal e não gera aviso. O robô atualiza a linha do tempo " +
    "uma vez por dia; para atualizar agora, abra a página Histórico da extensão, aba Processos, e clique em Atualizar pelo DataJud.");
  return linhas.join("\n");
}

/** O processo é de tribunal sem índice no DataJud (situação gravada no cadastro)? Pura. */
export function semDatajud(p) {
  return !!p && p.situacao === SITUACAO_SEM_DATAJUD;
}

/**
 * Processo sem linha do tempo guardada: a consulta é feita na página Histórico da extensão. Com
 * semDatajud, diz que o DataJud não cobre o tribunal do processo.
 */
export function msgLinhaDoTempoVazia(cnj, apelido, semIndice) {
  const cabeca = "<b>Linha do tempo</b> <code>" + esc(cnj) + "</code>" + (apelido ? " (" + esc(apelido) + ")" : "") + "\n";
  if (semIndice) return cabeca + FRASE_SEM_DATAJUD + " As publicações dele no DJEN estão no botão Publicações.";
  return cabeca +
    "Ainda não há linha do tempo guardada deste processo. O robô consulta o DataJud uma vez por dia e guarda o que vier; " +
    "para buscar agora, abra no navegador a página Histórico da extensão, aba Processos, e clique em Atualizar pelo DataJud. " +
    "A consulta leva cerca de um minuto, por isso é feita no computador e não por aqui.";
}

// ---------------------------------------------------------------------------
// Notificação do navegador (texto simples, sem HTML)
// ---------------------------------------------------------------------------

/**
 * Título e corpo da notificação de publicação nova.
 * Título: "Nova intimação: TJSP" (ou "Nova publicação: TJSP" para outros tipos).
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoPublicacao(pub) {
  const p = pub || {};
  const intimacao = /intima/i.test(String(p.tipo || ""));
  const trib = p.tribunal ? ": " + resumirTexto(p.tribunal, 40) : "";
  const titulo = (intimacao ? "Nova intimação" : "Nova publicação") + trib;
  const numero = p.processo || (p.processoDigitos ? cnjFormatar(p.processoDigitos) : "");
  const partes = [];
  if (p.acompanhado && p.acompanhado.digitos) {
    partes.push("Processo acompanhado: " + nomeAcompanhado(p.acompanhado));
    if (String(p.acompanhado.apelido || "").trim() && numero) partes.push("Processo " + numero);
  } else if (numero) {
    partes.push("Processo " + numero);
  }
  if (!intimacao && p.tipo) partes.push(resumirTexto(p.tipo, 60));
  if (p.orgao) partes.push(resumirTexto(p.orgao, 80));
  return { titulo, corpo: partes.join("\n") || "Abra o painel do Robô DJEN para ver a publicação." };
}

/**
 * Uma notificação só para muitas publicações de uma vez (sem Telegram, acima de 5 na rodada).
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoLote(n) {
  return {
    titulo: "Robô DJEN: " + n + " publicações novas",
    corpo: "Veja a lista no ícone do Robô DJEN, na barra do navegador, e confira cada uma no DJEN."
  };
}

/**
 * Publicações que o Telegram recusou, mostradas no navegador (uma notificação para várias).
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoNaoEnviadas(n) {
  return {
    titulo: n === 1 ? "Robô DJEN: 1 publicação não chegou ao Telegram" : "Robô DJEN: " + n + " publicações não chegaram ao Telegram",
    corpo: "O DJEN foi consultado, mas o Telegram recusou o aviso. Veja a lista no ícone do Robô DJEN e reconecte o bot nas configurações."
  };
}

/**
 * O DJEN respondeu, mas o aviso não saiu (explicacao já em português).
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoFalhaEnvio(explicacao) {
  return {
    titulo: "Robô DJEN: o DJEN foi consultado, mas o aviso não saiu",
    corpo: resumirTexto(explicacao, 280)
  };
}

/**
 * Período que ficou fora da busca automática (de e ate em "AAAA-MM-DD").
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoLacuna(de, ate) {
  return {
    titulo: "Robô DJEN: período sem consulta",
    corpo: "As publicações de " + dataBr(de) + " a " + dataBr(ate) + " ficaram fora da busca automática. " +
      "Confira esse período direto no DJEN."
  };
}

/**
 * Notificação do navegador do aviso do fim do dia sem nenhuma consulta bem-sucedida ao DJEN.
 * @return {{titulo: string, corpo: string}}
 */
export function notificacaoFalhaDjenDia(info) {
  const i = info || {};
  const n = Number(i.tentativas) || 0;
  const vpn = tipoFalhaDjen(i.erro) === "bloqueio" ? "Se você usa VPN, desligue: o DJEN só aceita conexão do Brasil. " : "";
  return {
    titulo: "Robô DJEN: sem contato com o DJEN hoje",
    corpo: (n === 1 ? "1 tentativa" : n + " tentativas") + (i.primeira ? " desde as " + horaBr(i.primeira) : "") + ", sem sucesso. " +
      vpn + "Confira as publicações de hoje direto no DJEN; o robô busca o período quando o DJEN voltar."
  };
}

// ---------------------------------------------------------------------------
// Menu de contexto do navegador ("Acompanhar no Robô DJEN"), em texto simples
// ---------------------------------------------------------------------------

/** Título do item do menu de contexto (botão direito sobre um texto selecionado). */
export const TITULO_MENU_CONTEXTO = "Acompanhar no Robô DJEN";
/** Botão da notificação que desfaz o acompanhamento (o "toggle" com confirmação). */
export const BOTAO_PARAR = "Parar de acompanhar";

export function notificacaoProcessoIncluido(cnj, retomado) {
  return {
    titulo: retomado ? "Robô DJEN: acompanhamento retomado" : "Robô DJEN: processo incluído",
    corpo: "Processo " + cnj + ". As publicações que já existem no DJEN ficam marcadas como vistas; " +
      "o robô avisa cada publicação nova."
  };
}

/** O DataJud respondeu sem o processo, e o DJEN não tem publicação dele (primeira consulta depois do cadastro). */
export function notificacaoProcessoNaoLocalizado(cnj) {
  return {
    titulo: "Robô DJEN: confira o número do processo",
    corpo: "Processo " + cnj + ". Nem o DataJud nem o DJEN têm registro dele: pode estar errado, em segredo de justiça ou ainda não enviado pelo tribunal. " +
      "Se estiver certo, o robô avisa a primeira publicação; se não, use Parar de acompanhar."
  };
}

/** Vários processos incluídos de uma vez que o DataJud não tem (menu de contexto). */
export function notificacaoNaoLocalizadosLote(cnjs) {
  const lista = Array.isArray(cnjs) ? cnjs : [];
  return {
    titulo: lista.length === 1 ? "Robô DJEN: confira o número de 1 processo" : "Robô DJEN: confira o número de " + lista.length + " processos",
    corpo: resumirTexto(lista.join(", "), 120) + ". Nem o DataJud nem o DJEN têm registro deles. Os que estiverem errados saem pela lista de processos do painel do robô."
  };
}

export function notificacaoProcessoJaAcompanhado(cnj, apelido) {
  return {
    titulo: "Robô DJEN: processo já acompanhado",
    corpo: "Processo " + cnj + (apelido ? " (" + resumirTexto(apelido, 60) + ")" : "") + " já está na lista. " +
      "Para deixar de acompanhar, use o botão Parar de acompanhar, se ele aparecer, ou a lista de processos do painel do robô."
  };
}

export function notificacaoProcessoParado(cnj) {
  return { titulo: "Robô DJEN: acompanhamento encerrado", corpo: "Parei de acompanhar o processo " + cnj + "." };
}

/** Vários números selecionados. c: { incluidos, retomados, ja, limite, invalidos, ignorados } */
export function notificacaoProcessosLote(c) {
  const x = c || {};
  const novos = (x.incluidos || 0) + (x.retomados || 0);
  const partes = [];
  if (novos) partes.push(plural(novos, "processo incluído", "processos incluídos") + ".");
  if (x.ja) partes.push(plural(x.ja, "já estava na lista", "já estavam na lista") + ".");
  if (x.limite) partes.push(plural(x.limite, "ficou de fora pelo limite de processos", "ficaram de fora pelo limite de processos") + ".");
  if (x.invalidos) partes.push(plural(x.invalidos, "número tem", "números têm") + " o dígito verificador errado.");
  if (x.ignorados) partes.push("Só os 10 primeiros números foram considerados.");
  return {
    titulo: novos ? "Robô DJEN: " + plural(novos, "processo incluído", "processos incluídos") : "Robô DJEN: nenhum processo incluído",
    corpo: partes.join(" ") || "Nenhum número de processo foi incluído."
  };
}

export function notificacaoOabIncluida(rotulo, reativada) {
  return {
    titulo: reativada ? "Robô DJEN: OAB reativada" : "Robô DJEN: OAB incluída",
    corpo: "As publicações da OAB " + rotulo + " passam a ser buscadas na próxima consulta ao DJEN."
  };
}

export function notificacaoOabJaCadastrada(rotulo) {
  return {
    titulo: "Robô DJEN: OAB já cadastrada",
    corpo: "A OAB " + rotulo + " já está na lista. Para deixar de acompanhá-la, use o botão Parar de acompanhar, " +
      "se ele aparecer, ou as configurações do robô."
  };
}

export function notificacaoOabRemovida(rotulo) {
  return { titulo: "Robô DJEN: OAB removida", corpo: "As publicações da OAB " + rotulo + " deixam de ser buscadas no DJEN." };
}

export function notificacaoUltimaOab(rotulo) {
  return {
    titulo: "Robô DJEN: OAB mantida",
    corpo: "A OAB " + rotulo + " é a única ativa, e sem OAB não há publicação a buscar. " +
      "Para parar os avisos por um tempo, use Pausar nas configurações do robô."
  };
}

export function notificacaoOabSemUf(numero) {
  return {
    titulo: "Robô DJEN: falta a UF da OAB",
    corpo: "Achei o número " + numero + ", mas não a UF. Selecione o número junto com a sigla do estado, " +
      "por exemplo 123456/SP, e tente de novo."
  };
}

export function notificacaoNadaNaSelecao() {
  return {
    titulo: "Robô DJEN: nada a acompanhar",
    corpo: "O texto selecionado não tem número de processo (20 dígitos) nem OAB com a UF. " +
      "Selecione o número e tente de novo."
  };
}

/** Recusa com o mesmo texto de erro das telas (número inválido, tribunal, limite). */
export function notificacaoRecusa(erro) {
  return { titulo: "Robô DJEN: não foi possível acompanhar", corpo: resumirTexto(erro, 280) };
}

// Nomes alternativos, sem o prefixo "msg", para quem preferir importar assim.
export {
  msgPublicacao as publicacao,
  msgPublicacaoBotoes as publicacaoBotoes,
  msgResumoDiario as resumoDiario,
  msgFalhaDjenDia as falhaDjenDia,
  msgLacunaDjen as lacunaDjen,
  msgBoasVindas as boasVindas,
  msgAjuda as ajuda,
  msgStatus as status
};
