/**
 * contexto.js: item "Acompanhar no Robô DJEN" do menu de contexto (botão direito sobre um texto
 * selecionado), desenho/contrato-conversa.md, seção 8.
 *
 * A seleção pode trazer números de processo (até 10, em qualquer formatação) ou uma OAB com UF
 * ("OAB/SP 123.456", "123456/SP", "123.456 SP", "SP 123456"). A leitura da OAB aqui é mais
 * estrita que no passo a passo do Telegram, onde o advogado responde à pergunta da OAB: num
 * trecho qualquer de página, "15 dias, se manifestar" ou "Belém PA" não podem virar a OAB de outra
 * pessoa (ver lerOabDaSelecao). Processo entra pela mesma função
 * das telas (rotinas.adicionarProcesso), sem esperar as consultas: a notificação sai na hora e a
 * primeira consulta (semeadura do DJEN pelo número, sem aviso, e DataJud) vem logo depois
 * (rotinas.consultarPrimeiraVez). OAB entra pela mesma operação
 * das telas (rotinas.mudarOab).
 *
 * A resposta é sempre notificação do navegador; o robô não abre aba. A notificação de um processo
 * ou de uma OAB, incluídos agora ou já acompanhados, traz o botão "Parar de acompanhar", e o clique
 * nele desfaz, com uma segunda notificação confirmando. É o "liga e desliga" pedido, com confirmação, porque o Chrome não muda
 * o rótulo do item do menu conforme a seleção.
 *
 * Toca chrome.contextMenus (criação do item) e, pelas funções de notificar.js, chrome.notifications.
 */
import * as rotinas from "./rotinas.js";
import * as notificar from "./notificar.js";
import * as m from "./mensagens.js";
import { ler } from "./armazem.js";
import { acharCnjs, MAX_COLADOS, UFS } from "./comandos.js";
import { cnjFormatar, cnjValido } from "./util.js";

export const ID_MENU = "robo-djen-acompanhar";

function ignorarErro() {
  try { void (chrome.runtime && chrome.runtime.lastError); } catch (e) { /* sem erro a ler */ }
}

/**
 * Cria o item do menu de contexto. recriar: apaga os itens antes (instalação e atualização). Sem
 * recriar, tenta criar e ignora o erro de item repetido: assim o item volta se tiver faltado.
 * → true se a API existe
 */
export function garantirMenuContexto(recriar) {
  if (typeof chrome === "undefined" || !chrome.contextMenus || typeof chrome.contextMenus.create !== "function") return false;
  const criar = () => {
    try {
      chrome.contextMenus.create({ id: ID_MENU, title: m.TITULO_MENU_CONTEXTO, contexts: ["selection"] }, ignorarErro);
    } catch (e) { /* já existe */ }
  };
  if (recriar && typeof chrome.contextMenus.removeAll === "function") {
    try { chrome.contextMenus.removeAll(() => { ignorarErro(); criar(); }); } catch (e) { criar(); }
  } else {
    criar();
  }
  return true;
}

// Número de OAB: até 7 algarismos, com ou sem ponto de milhar ("123.456", "1.234.567").
// O número não pode continuar em outro algarismo nem em ".algarismo" ("583.00.2009" não vira "583").
const NUM_OAB = "(\\d{1,3}(?:\\.\\d{3}){1,2}|\\d{1,7})(?!\\.?\\d)";
// "nº", "n°", "no.", "n. º" entre a palavra OAB (ou a UF) e o número.
const NUMERO_ORDINAL = "(?:n\\.?\\s*[º°o]\\.?\\s*)?";
const PALAVRA_OAB = "(?<![A-Za-z])[Oo][Aa][Bb](?![A-Za-z])";
// UF colada à palavra OAB por barra ou traço aceita minúscula ("oab/sp"); separada por espaço,
// só maiúscula ("OAB SP").
const OAB_UF_NUMERO = new RegExp(PALAVRA_OAB + "\\s*(?:[/-]\\s*([A-Za-z]{2})|[\\s:]+([A-Z]{2}))(?![A-Za-z])[\\s:,-]*" + NUMERO_ORDINAL + NUM_OAB);
// Número e depois a UF: por barra ou traço aceita minúscula ("123.456/sp"); por espaço ou colada,
// só maiúscula ("123.456 SP", "123456SP").
const OAB_NUMERO_UF = new RegExp(PALAVRA_OAB + "[\\s:,-]*" + NUMERO_ORDINAL + NUM_OAB + "\\s*(?:[/-]\\s*([A-Za-z]{2})|([A-Z]{2}))(?![A-Za-z])");
const OAB_SO_NUMERO = new RegExp(PALAVRA_OAB + "[\\s:/,-]*" + NUMERO_ORDINAL + NUM_OAB);
// Sem a palavra OAB, só a seleção inteira, com a UF em maiúsculas.
const SELECAO_NUMERO_UF = new RegExp("^" + NUMERO_ORDINAL + NUM_OAB + "\\s*[/ -]?\\s*([A-Z]{2})$");
const SELECAO_UF_NUMERO = new RegExp("^([A-Z]{2})\\s*[/ -]?\\s*" + NUMERO_ORDINAL + NUM_OAB + "$");
const SELECAO_SO_NUMERO = new RegExp("^" + NUMERO_ORDINAL + NUM_OAB + "$");

function numeroOab(bruto) {
  const n = String(bruto || "").replace(/\D/g, "").replace(/^0+(?=\d)/, "");
  return n && n.length <= 7 && /[1-9]/.test(n) ? n : "";
}

function oabCom(numero, uf) {
  const n = numeroOab(numero);
  const u = String(uf || "").toUpperCase();
  return n && UFS.indexOf(u) >= 0 ? { oab: n, uf: u } : null;
}

/**
 * OAB na seleção, com a leitura estrita do menu de contexto. Pura. Aceita:
 *  (a) a palavra "OAB" junto do número, com a UF antes ou depois ("OAB/SP 123.456", "OAB/SP nº
 *      123.456", "OAB 123.456/SP", "Fulano (OAB/RJ 98.765)");
 *  (b) a seleção inteira, aparada, nos quatro formatos ("123456/SP", "123.456 SP", "SP 123456",
 *      "123456SP"), com a UF em maiúsculas.
 * Qualquer outro trecho com número e sigla ("15 dias, se manifestar", "Belém PA", número de
 * processo cortado) não é OAB.
 * → { oab, uf } | { oab, uf: "" } (número sem UF: "OAB 123.456" ou só o número selecionado) | null
 */
export function lerOabDaSelecao(texto) {
  const t = String(texto === null || texto === undefined ? "" : texto).normalize("NFC");
  let r = OAB_UF_NUMERO.exec(t);
  if (r) { const o = oabCom(r[3], r[1] || r[2]); if (o) return o; }
  r = OAB_NUMERO_UF.exec(t);
  if (r) { const o = oabCom(r[1], r[2] || r[3]); if (o) return o; }
  const aparado = t.replace(/\s+/g, " ").trim().replace(/[.;,]+$/, "");
  r = SELECAO_NUMERO_UF.exec(aparado);
  if (r) { const o = oabCom(r[1], r[2]); if (o) return o; }
  r = SELECAO_UF_NUMERO.exec(aparado);
  if (r) { const o = oabCom(r[2], r[1]); if (o) return o; }
  r = OAB_SO_NUMERO.exec(t) || SELECAO_SO_NUMERO.exec(aparado);
  if (r && numeroOab(r[1])) return { oab: numeroOab(r[1]), uf: "" };
  return null;
}

/**
 * Lê a seleção. Pura.
 * → { tipo: "processos", digitos: [válidos, até 10], invalidos, ignorados }
 *   | { tipo: "invalido", digitos } (só números com dígito verificador errado)
 *   | { tipo: "oab", oab, uf } | { tipo: "oabSemUf", oab } | { tipo: "nada" }
 */
export function lerSelecao(texto) {
  const t = String(texto === null || texto === undefined ? "" : texto);
  const numeros = acharCnjs(t);
  if (numeros.length) {
    const validos = numeros.filter((d) => cnjValido(d));
    if (!validos.length) return { tipo: "invalido", digitos: numeros[0] };
    const lista = validos.slice(0, MAX_COLADOS);
    return { tipo: "processos", digitos: lista, invalidos: numeros.length - validos.length, ignorados: validos.length - lista.length };
  }
  const o = lerOabDaSelecao(t);
  if (o && o.uf) return { tipo: "oab", oab: o.oab, uf: o.uf };
  if (o) return { tipo: "oabSemUf", oab: o.oab };
  return { tipo: "nada" };
}

const idProcesso = (d) => "ctx-proc-" + d;
const idOab = (o) => "ctx-oab-" + o.oab + "-" + o.uf;
const BOTOES_PARAR = () => [{ title: m.BOTAO_PARAR }];

async function avisar(id, aviso, botoes) {
  return notificar.avisoDaSelecao(id, aviso.titulo, aviso.corpo, botoes);
}

/**
 * Clique no item do menu de contexto. → { tipo, ... } com o que foi feito (para os testes).
 */
export async function tratarCliqueContexto(info) {
  if (!info || info.menuItemId !== ID_MENU) return { tipo: "outro" };
  const s = lerSelecao(info.selectionText);
  if (s.tipo === "processos") return s.digitos.length === 1 ? umProcesso(s.digitos[0]) : variosProcessos(s);
  if (s.tipo === "invalido") {
    // Mesma mensagem de erro das telas.
    const r = await rotinas.adicionarProcesso(s.digitos, "", { consultar: false });
    await avisar("ctx-erro", m.notificacaoRecusa(r.erro || "Número de processo inválido."));
    return { tipo: "invalido", erro: r.erro };
  }
  if (s.tipo === "oab") return umaOab({ oab: s.oab, uf: s.uf });
  if (s.tipo === "oabSemUf") {
    await avisar("ctx-erro", m.notificacaoOabSemUf(s.oab));
    return { tipo: "oabSemUf" };
  }
  await avisar("ctx-erro", m.notificacaoNadaNaSelecao());
  return { tipo: "nada" };
}

async function umProcesso(d) {
  const cnj = cnjFormatar(d);
  const r = await rotinas.adicionarProcesso(d, "", { consultar: false });
  if (!r.ok) {
    await avisar("ctx-erro", m.notificacaoRecusa(r.erro));
    return { tipo: "processo", resultado: "recusado", erro: r.erro };
  }
  if (r.jaExistia && !r.reativado) {
    await avisar(idProcesso(d), m.notificacaoProcessoJaAcompanhado(cnj, r.processo && r.processo.apelido), BOTOES_PARAR());
    return { tipo: "processo", resultado: "ja" };
  }
  // O botão também na inclusão: seleção feita por engano se desfaz na hora.
  await avisar(idProcesso(d), m.notificacaoProcessoIncluido(cnj, !!r.reativado), BOTOES_PARAR());
  // Semeia o DJEN (sem aviso, também na volta de um processo desativado) e consulta o DataJud.
  let consulta = rotinas.consultarPrimeiraVez([d]);
  if (consulta) {
    // O DataJud respondeu não ter o processo: avisa de novo, com o botão para desistir.
    consulta = consulta.then(async (res) => {
      if (res && Array.isArray(res.naoLocalizados) && res.naoLocalizados.includes(d)) {
        try { await avisar(idProcesso(d), m.notificacaoProcessoNaoLocalizado(cnj), BOTOES_PARAR()); } catch (e) { /* segue */ }
      }
      return res;
    });
  }
  return { tipo: "processo", resultado: r.reativado ? "retomado" : "incluido", consulta };
}

async function variosProcessos(s) {
  const c = { incluidos: 0, retomados: 0, ja: 0, limite: 0, invalidos: s.invalidos || 0, ignorados: s.ignorados || 0 };
  const novos = [];
  for (const d of s.digitos) {
    const r = await rotinas.adicionarProcesso(d, "", { consultar: false });
    if (!r.ok) {
      // Desde a 1.1.0 o tribunal sem índice no DataJud entra: a única recusa possível aqui é o limite.
      c.limite++;
    } else if (r.reativado) {
      c.retomados++;
      novos.push(d);
    } else if (r.jaExistia) {
      c.ja++;
    } else {
      c.incluidos++;
      novos.push(d);
    }
  }
  await avisar("ctx-lote", m.notificacaoProcessosLote(c));
  let consulta = novos.length ? rotinas.consultarPrimeiraVez(novos) : null;
  if (consulta) {
    consulta = consulta.then(async (res) => {
      const nao = res && Array.isArray(res.naoLocalizados) ? res.naoLocalizados : [];
      if (nao.length) {
        try { await avisar("ctx-lote-nao", m.notificacaoNaoLocalizadosLote(nao.map(cnjFormatar))); } catch (e) { /* segue */ }
      }
      return res;
    });
  }
  return { tipo: "processos", contagem: c, consulta };
}

function mesma(x, o) {
  return String(x.oab).replace(/\D/g, "").replace(/^0+/, "") === o.oab && String(x.uf).toUpperCase() === o.uf;
}

async function umaOab(o) {
  const rotulo = o.oab + "/" + o.uf;
  const existente = (await ler("oabs")).find((x) => mesma(x, o));
  if (existente && existente.ativa !== false) {
    await avisar(idOab(o), m.notificacaoOabJaCadastrada(rotulo), BOTOES_PARAR());
    return { tipo: "oab", resultado: "ja" };
  }
  if (existente) {
    const r = await rotinas.mudarOab("ativar", o.oab, o.uf, true);
    if (!r.ok) {
      await avisar("ctx-erro", m.notificacaoRecusa(r.erro));
      return { tipo: "oab", resultado: "recusado", erro: r.erro };
    }
    await avisar(idOab(o), m.notificacaoOabIncluida(rotulo, true), BOTOES_PARAR());
    return { tipo: "oab", resultado: "reativada" };
  }
  const r = await rotinas.mudarOab("adicionar", o.oab, o.uf);
  if (!r.ok) {
    await avisar("ctx-erro", m.notificacaoRecusa(r.erro));
    return { tipo: "oab", resultado: "recusado", erro: r.erro };
  }
  await avisar(idOab(o), m.notificacaoOabIncluida(rotulo, false), BOTOES_PARAR());
  return { tipo: "oab", resultado: "incluida" };
}

/**
 * Clique no botão "Parar de acompanhar" de uma notificação do menu de contexto. Remove o processo
 * ou a OAB e confirma em outra notificação. A última OAB ativa não sai.
 * → { feito, motivo } (para os testes)
 */
export async function tratarBotaoNotificacao(id, indice) {
  const texto = String(id || "");
  if (Number(indice) !== 0) return { feito: false, motivo: "botão desconhecido" };
  let r = /^ctx-proc-(\d{20})$/.exec(texto);
  if (r) {
    const d = r[1];
    const rem = await rotinas.removerProcesso(d);
    try { await chrome.notifications.clear(texto); } catch (e) { /* já fechada */ }
    if (!rem.removido) return { feito: false, motivo: "não estava na lista" };
    await avisar("ctx-parou-" + d, m.notificacaoProcessoParado(cnjFormatar(d)));
    return { feito: true, tipo: "processo" };
  }
  r = /^ctx-oab-(\d{1,7})-([A-Z]{2})$/.exec(texto);
  if (r) {
    const o = { oab: r[1], uf: r[2] };
    const rotulo = o.oab + "/" + o.uf;
    try { await chrome.notifications.clear(texto); } catch (e) { /* já fechada */ }
    const lista = await ler("oabs");
    const alvo = lista.find((x) => mesma(x, o));
    if (!alvo) return { feito: false, motivo: "não estava na lista" };
    if (alvo.ativa !== false && lista.filter((x) => x.ativa !== false).length <= 1) {
      await avisar("ctx-erro", m.notificacaoUltimaOab(rotulo));
      return { feito: false, motivo: "última OAB" };
    }
    await rotinas.mudarOab("remover", o.oab, o.uf);
    await avisar("ctx-oab-removida-" + o.oab + "-" + o.uf, m.notificacaoOabRemovida(rotulo));
    return { feito: true, tipo: "oab" };
  }
  return { feito: false, motivo: "notificação de outro tipo" };
}
