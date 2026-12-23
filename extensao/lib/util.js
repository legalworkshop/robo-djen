/**
 * util.js: funções de apoio do Robô DJEN.
 *
 * Datas ficam em texto "AAAA-MM-DD" e sempre no fuso America/Sao_Paulo. A hora corrente vem
 * só de agora(), que os testes fixam. Nada aqui acessa chrome.*.
 */

export const FUSO = "America/Sao_Paulo";

/** Instante corrente. Os testes o fixam por globalThis.__agoraFixa (texto ISO). */
export function agora() { return globalThis.__agoraFixa ? new Date(globalThis.__agoraFixa) : new Date(); }

const formatadorPartes = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

/** Partes (ano, mes, dia, hora, minuto, segundo, como texto) do instante no fuso de São Paulo. */
function partesSp(d) {
  const o = {};
  for (const p of formatadorPartes.formatToParts(d)) {
    if (p.type !== "literal") o[p.type] = p.value;
  }
  if (o.hour === "24") o.hour = "00";
  return o;
}

function pad(n, tamanho) {
  let s = String(n);
  while (s.length < tamanho) s = "0" + s;
  return s;
}

/** Converte instante (texto ISO ou Date) em Date; null se inválido. */
function paraData(instante) {
  if (instante === null || instante === undefined || instante === "") return null;
  const d = instante instanceof Date ? instante : new Date(instante);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Data de hoje no fuso de São Paulo ("AAAA-MM-DD"). */
export function hoje() { return dataDoInstante(agora()); }

/**
 * Soma (ou subtrai, com n negativo) dias corridos a uma data.
 * @param {string} dataIso "AAAA-MM-DD" (aceita ISO com hora; só os 10 primeiros caracteres contam)
 * @param {number} n
 * @return {string|null} "AAAA-MM-DD", ou null se a data de entrada for inválida
 */
export function somarDias(dataIso, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dataIso || ""));
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  const conferencia = new Date(Date.UTC(ano, mes - 1, dia));
  if (conferencia.getUTCMonth() !== mes - 1 || conferencia.getUTCDate() !== dia) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia + Math.trunc(Number(n) || 0)));
  return pad(d.getUTCFullYear(), 4) + "-" + pad(d.getUTCMonth() + 1, 2) + "-" + pad(d.getUTCDate(), 2);
}

/** "AAAA-MM-DD" (ou ISO com hora) em "DD/MM/AAAA"; vazio se não for data. */
export function dataBr(dataIso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dataIso || ""));
  return m ? m[3] + "/" + m[2] + "/" + m[1] : "";
}

/** Hora de um instante no fuso de São Paulo, como "07h12"; vazio se inválido. */
export function horaBr(instante) {
  const d = paraData(instante);
  if (!d) return "";
  const p = partesSp(d);
  return p.hour + "h" + p.minute;
}

/** Hora cheia (0 a 23) de um instante no fuso de São Paulo; null se inválido. */
export function horaLocal(instante) {
  const d = paraData(instante);
  return d ? Number(partesSp(d).hour) : null;
}

/** Minutos desde a meia-noite (0 a 1439) de um instante no fuso de São Paulo; null se inválido. */
export function minutosDoDia(instante) {
  const d = paraData(instante);
  if (!d) return null;
  const p = partesSp(d);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** Data de um instante no fuso de São Paulo ("AAAA-MM-DD"); vazio se inválido. */
export function dataDoInstante(instante) {
  const d = paraData(instante);
  if (!d) return "";
  const p = partesSp(d);
  return p.year + "-" + p.month + "-" + p.day;
}

/** Escapa texto para o parse_mode HTML do Telegram (só &, < e >). */
export function escaparHtml(texto) {
  if (texto === null || texto === undefined) return "";
  return String(texto).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const ENTIDADES = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", ordm: "º", ordf: "ª", sect: "§",
  deg: "°", ndash: "-", mdash: "-", hellip: "…", laquo: "«", raquo: "»", ldquo: "\u201c", rdquo: "\u201d",
  lsquo: "\u2018", rsquo: "\u2019", middot: "·", bull: "•", copy: "\u00a9", reg: "\u00ae", shy: "",
  aacute: "á", Aacute: "Á", agrave: "à", Agrave: "À", acirc: "â", Acirc: "Â", atilde: "ã", Atilde: "Ã",
  eacute: "é", Eacute: "É", ecirc: "ê", Ecirc: "Ê", egrave: "è", Egrave: "È",
  iacute: "í", Iacute: "Í", oacute: "ó", Oacute: "Ó", ocirc: "ô", Ocirc: "Ô", otilde: "õ", Otilde: "Õ",
  uacute: "ú", Uacute: "Ú", uuml: "ü", Uuml: "Ü", ccedil: "ç", Ccedil: "Ç", ntilde: "ñ", Ntilde: "Ñ"
};

/** Decodifica entidades HTML nomeadas (as comuns em português) e numéricas. Desconhecida fica como está. */
export function decodificarEntidades(texto) {
  return String(texto === null || texto === undefined ? "" : texto).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteira, nome) => {
    if (nome.charAt(0) === "#") {
      const n = nome.charAt(1) === "x" || nome.charAt(1) === "X" ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10);
      if (!(n > 0) || n > 0x10FFFF) return inteira;
      if (n === 160) return " ";
      try { return String.fromCodePoint(n); } catch (e) { return inteira; }
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES, nome) ? ENTIDADES[nome] : inteira;
  });
}

/**
 * Texto do DJEN em texto plano legível. Alguns tribunais (o STJ, por exemplo) mandam o campo
 * texto em HTML ("<html><body><table>..."). Sem DOM (o service worker não tem DOMParser): tira
 * script, style e comentários; <br>, </tr>, </li> e </table> viram quebra de linha; <p>, <div> e
 * <h1-6> abrem e fecham parágrafo (linha em branco); </td> e </th> viram espaço; as demais tags somem; decodifica entidades; colapsa
 * espaços e linhas em branco repetidas. Tag cortada no fim (resumo antigo guardado com HTML cru,
 * cortado em 300 caracteres) também some. Texto sem tag nem entidade volta igual. Pura.
 */
export function textoPlano(texto) {
  let s = String(texto === null || texto === undefined ? "" : texto);
  if (!/<[a-z!\/?]|&(#x?[0-9a-f]+|[a-z]+);/i.test(s)) return s;
  s = s.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|table|h[1-6]|blockquote|ul|ol)\s*>/gi, "\n")
    .replace(/<(p|div|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<\/(td|th)\s*>/gi, " ")
    .replace(/<\/?[a-z!?][^>]*>/gi, "")
    .replace(/<\/?[a-z!?][^>]*$/i, "");
  s = decodificarEntidades(s)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

/**
 * Normaliza espaços e corta em fronteira de palavra, com reticências. O resultado nunca passa
 * de max caracteres (as reticências contam). Não mexe em HTML: texto de publicação passa antes
 * por textoPlano (quem chama), porque erro e apelido podem ter "<" legítimo a escapar.
 */
export function resumirTexto(texto, max) {
  const limpo = String(texto === null || texto === undefined ? "" : texto).replace(/\s+/g, " ").trim();
  const limite = Math.floor(Number(max));
  if (!(limite > 0)) return "";
  if (limpo.length <= limite) return limpo;
  if (limite === 1) return "…";
  let corte = limpo.slice(0, limite - 1);
  // Não deixa meio par substituto (emoji, etc.) no fim do corte.
  const ultimo = corte.charCodeAt(corte.length - 1);
  if (ultimo >= 0xD800 && ultimo <= 0xDBFF) corte = corte.slice(0, -1);
  // Recua até o último espaço, se ele não descartar mais da metade do trecho.
  const ultimoEspaco = corte.lastIndexOf(" ");
  const proximoEhEspaco = limpo.charAt(corte.length) === " ";
  if (!proximoEhEspaco && ultimoEspaco >= Math.floor(corte.length / 2)) {
    corte = corte.slice(0, ultimoEspaco);
  }
  corte = corte.replace(/[\s,;:.\-]+$/, "");
  return corte + "…";
}

/** Só os dígitos de um texto (tira pontos, traços e espaços de um número CNJ). */
export function cnjSoDigitos(s) {
  return String(s === null || s === undefined ? "" : s).replace(/\D/g, "");
}

/** Formata 20 dígitos no padrão CNJ NNNNNNN-DD.AAAA.J.TR.OOOO; outra entrada volta como veio. */
export function cnjFormatar(digitos20) {
  const d = cnjSoDigitos(digitos20);
  if (d.length !== 20) return String(digitos20 === null || digitos20 === undefined ? "" : digitos20);
  return d.slice(0, 7) + "-" + d.slice(7, 9) + "." + d.slice(9, 13) + "." + d.slice(13, 14) + "." +
    d.slice(14, 16) + "." + d.slice(16, 20);
}

/**
 * Confere o dígito verificador de um número CNJ (Resolução CNJ 65/2008, módulo 97). O número é
 * válido quando NNNNNNN AAAA J TR OOOO DD, lido como inteiro de 20 dígitos, deixa resto 1 na
 * divisão por 97. O resto é calculado dígito a dígito, sem perder precisão.
 */
export function cnjValido(digitos20) {
  const d = cnjSoDigitos(digitos20);
  if (d.length !== 20) return false;
  const ordem = d.slice(0, 7) + d.slice(9, 20) + d.slice(7, 9);
  let resto = 0;
  for (let i = 0; i < ordem.length; i++) {
    resto = (resto * 10 + (ordem.charCodeAt(i) - 48)) % 97;
  }
  return resto === 1;
}

/** Grau de jurisdição do DataJud em texto para o advogado ("G2" vira "2º grau"). */
export function grauTexto(grau) {
  const g = String(grau === null || grau === undefined ? "" : grau).trim().toUpperCase();
  const nomes = {
    G1: "1º grau", G2: "2º grau", JE: "Juizado Especial", TR: "Turma Recursal",
    SUP: "Tribunal Superior", TRU: "Turma Regional de Uniformização",
    TNU: "Turma Nacional de Uniformização", TRF: "Tribunal Regional Federal"
  };
  return nomes[g] || g;
}

/**
 * Descrição de um movimento do DataJud: nome e, entre parênteses, o código. Sem nome informado
 * pelo tribunal, diz isso por extenso, para o item nunca aparecer só pelo código.
 */
export function descreverMovimento(mov) {
  if (!mov) return "";
  const temCodigo = mov.codigo !== undefined && mov.codigo !== null && mov.codigo !== "";
  const nome = String(mov.nome || "").trim();
  if (!nome) {
    return "movimento sem nome informado pelo tribunal" + (temCodigo ? " (código " + mov.codigo + ")" : "");
  }
  return nome + (temCodigo ? " (código " + mov.codigo + ")" : "");
}

/** Espera ms milissegundos. */
export function dormir(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

/**
 * Chamada HTTP que nunca lança exceção.
 *
 * Opções: metodo ("GET" por padrão; "POST" quando há corpo), cabecalhos (objeto), corpo (texto,
 * ou objeto/lista que vira JSON com Content-Type JSON), timeoutMs (AbortController; sem valor,
 * sem limite próprio) e sinal (AbortSignal externo).
 *
 * @return {Promise<{ok: boolean, status: number, json: *, texto: string, cabecalhos: Object,
 *   erro: string, ms: number, timeout: boolean}>} ok é true para 2xx. json é null quando o corpo
 *   não é JSON. cabecalhos tem as chaves em minúsculas. erro é vazio quando ok; senão traz
 *   "HTTP <status>" ou a mensagem da exceção. timeout é true quando o tempo estourou.
 */
export async function fetchJson(url, opcoes) {
  const op = opcoes || {};
  const init = { method: String(op.metodo || op.method || "GET").toUpperCase() };
  const cab = Object.assign({}, op.cabecalhos || op.headers || {});
  const corpo = op.corpo !== undefined ? op.corpo : op.payload;
  if (corpo !== undefined && corpo !== null) {
    if (typeof corpo === "string") {
      init.body = corpo;
    } else {
      init.body = JSON.stringify(corpo);
      if (!Object.keys(cab).some((k) => k.toLowerCase() === "content-type")) cab["Content-Type"] = "application/json";
    }
    if (!op.metodo && !op.method) init.method = "POST";
  }
  if (Object.keys(cab).length) init.headers = cab;

  const controle = new AbortController();
  let estourou = false;
  const aoAbortarExterno = () => controle.abort();
  if (op.sinal) {
    if (op.sinal.aborted) controle.abort(); else op.sinal.addEventListener("abort", aoAbortarExterno, { once: true });
  }
  let relogio = null;
  if (op.timeoutMs > 0) {
    relogio = setTimeout(() => { estourou = true; controle.abort(); }, op.timeoutMs);
  }
  init.signal = controle.signal;

  const inicio = Date.now();
  const r = { ok: false, status: 0, json: null, texto: "", cabecalhos: {}, erro: "", ms: 0, timeout: false };
  try {
    const resp = await fetch(url, init);
    r.status = resp.status;
    r.texto = (await resp.text()) || "";
    if (resp.headers && typeof resp.headers.forEach === "function") {
      resp.headers.forEach((valor, chave) => { r.cabecalhos[String(chave).toLowerCase()] = valor; });
    }
    r.ok = r.status >= 200 && r.status < 300;
    const aparado = r.texto.replace(/^\s+/, "");
    const primeiro = aparado.charAt(0);
    if (primeiro === "{" || primeiro === "[") {
      try { r.json = JSON.parse(aparado); } catch (e) { r.json = null; }
    }
    if (!r.ok) r.erro = "HTTP " + r.status;
  } catch (e) {
    r.ok = false;
    r.timeout = estourou;
    r.erro = estourou ? "Tempo esgotado após " + Math.round(op.timeoutMs / 1000) + " s" : String((e && e.message) || e);
  } finally {
    if (relogio) clearTimeout(relogio);
    if (op.sinal) op.sinal.removeEventListener("abort", aoAbortarExterno);
  }
  r.ms = Date.now() - inicio;
  return r;
}
