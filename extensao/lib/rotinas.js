/**
 * rotinas.js: as rotinas do robô (porte de Rotinas.js e Planilha.js do protótipo para
 * chrome.storage.local e chrome.alarms).
 *
 * Alarmes (instalarAlarmes): comandos (1 min), djen (30 min), datajud (60 min), resumo (30 min),
 * com primeiro disparo defasado (1, 2, 4 e 3 min) para não vencerem todos no mesmo instante.
 * Cada alarme só chama despachar(nome), que roda a rotina correspondente. A rotina decide sozinha
 * se há o que fazer (janela do dia, ciclo do DataJud, hora do resumo), porque o navegador pode
 * ter passado horas fechado e os alarmes só voltam a disparar com ele aberto.
 *
 * Estado em `estado` (ver armazem.js):
 *   djen: { em, ok, novas, erro, pendentes, falhaEnvio }
 *     ok = a consulta ao DJEN funcionou; falhaEnvio = o DJEN respondeu, mas o Telegram recusou o
 *     aviso (texto já explicado em português); pendentes = publicações novas que ficaram para a
 *     próxima rodada
 *   djenBasePendente: data ("AAAA-MM-DD") da publicação pendente mais antiga. Enquanto houver
 *     pendentes, a janela de busca começa nela, para nada ficar para trás quando a rodada bate o
 *     teto de envios
 *   djenPendentes: até 50 publicações pendentes (sem texto), para o painel
 *   idsMostradosNavegador: publicações que já saíram como notificação do navegador enquanto o
 *     Telegram recusava (não se repetem)
 *   ultimaLacuna: { de, ate, em } período que ficou fora da busca, até o advogado dispensar
 *   ultimaDjenOk, ultimoAlertaFalha, resumoEnviadoEm (data "AAAA-MM-DD")
 *   datajud: { em, ok, consultados, comNovidade, falhas, erro, cursor, cicloDia, parou, repescagemEm }
 *     falhas = processos do ciclo do dia ainda sem resposta (a repescagem desconta os que
 *     responderam depois); erro fica só para o registro: o resumo não fala de falha passageira
 *
 * Processo (campos do DataJud, gravados por consultarProcesso; ver datajud.camposSemResposta):
 *   semRespostaDesde, diasSemResposta, ultimoDiaSemResposta: sequência sem resposta do DataJud,
 *     zerada na primeira resposta válida (inclusive "não localizado")
 *   ultimaTentativa, tentativasDia, tentativasHoje: base da repescagem no mesmo dia
 *   escutaAte: até quando a rotina de comandos fica em escuta ativa (gravado por comandos.js a cada
 *     mensagem ou botão do dono)
 *   execucaoEmCurso: { <rotina>: { desde, id, inst } }   uma trava de 5 min por rotina, renovada
 *     pelo keepalive enquanto a rotina roda (uma rotina não bloqueia as outras). inst identifica
 *     a instância do service worker que a gravou: trava de outra instância é de um service
 *     worker que morreu (atualização, recarga) e não segura nada
 *
 * Tempos medidos em duração (orçamento do DataJud, keepalive) usam Date.now(); toda decisão de
 * calendário (janela, hora do resumo, validade da trava, alerta de 6 h) usa agora() de util.js.
 */
import { agora, hoje, somarDias, dataDoInstante, horaLocal, horaBr, dormir,
  descreverMovimento, cnjFormatar, cnjValido } from "./util.js";
import * as armazem from "./armazem.js";
import * as notificar from "./notificar.js";
import * as djen from "./djen.js";
import * as datajud from "./datajud.js";
import * as comandos from "./comandos.js";

const { ler, atualizar, mesclarEstado, registrar } = armazem;

/** Situação do processo com consulta em dia (a mesma que comandos.js grava no /add). */
export const SITUACAO_OK = "OK";
/** Situação do processo que entrou sem resposta do DataJud: a próxima consulta só grava a base. */
export const SITUACAO_AGUARDANDO = comandos.SITUACAO_AGUARDANDO;
/** Situação do processo que o DataJud não conhece (ainda): o ciclo diário volta a procurar. */
export const SITUACAO_NAO_LOCALIZADO = comandos.SITUACAO_NAO_LOCALIZADO;

export const NOMES_ALARMES = { comandos: "comandos", djen: "djen", datajud: "datajud", resumo: "resumo", recuperacao: "djen-startup" };

/** comandos a cada 30 s (mínimo do chrome.alarms desde o Chrome 120). */
export const PERIODOS_MIN = { comandos: 0.5, djen: 30, datajud: 60, resumo: 30 };

/** Primeiro disparo de cada alarme (min), defasado para os quatro não vencerem juntos. */
export const ATRASOS_MIN = { comandos: 0.5, djen: 2, resumo: 3, datajud: 4 };

/** Horas das janelas do DJEN no fuso de São Paulo. */
export const JANELAS_DJEN = [7, 13, 19];

export const HORA_RESUMO_PADRAO = 8;
export const DIAS_JANELA_DJEN = 7;
export const DIAS_JANELA_MAX = 30;
export const MAX_ENVIOS_POR_RODADA = 60;
/** Sem Telegram, acima disto a rodada sai como uma notificação só, e não uma por publicação. */
export const MAX_NOTIFICACOES_SOLTAS = 5;
export const MAX_PENDENTES_PAINEL = 50;
export const MAX_IDS_MOSTRADOS = 500;
export const ALERTA_INTERVALO_MS = 6 * 60 * 60 * 1000;
export const RECUPERACAO_MS = 12 * 60 * 60 * 1000;
export const TRAVA_MS = 5 * 60 * 1000;
export const FALHAS_SEGUIDAS_DATAJUD = 3;
/**
 * Repescagem: processo que ficou sem resposta do DataJud volta a ser consultado no mesmo dia, depois
 * de REPESCAGEM_INTERVALO_MS da última tentativa, até MAX_TENTATIVAS_DIA tentativas no dia
 * (contando a do ciclo), enquanto o navegador estiver aberto. Usa o mesmo orçamento de tempo e a
 * mesma parada por falhas seguidas do ciclo.
 */
export const REPESCAGEM_INTERVALO_MS = 3 * 60 * 60 * 1000;
export const MAX_TENTATIVAS_DIA = 4;
/** Situação do processo que tinha base e sumiu da resposta do DataJud (resposta válida, sem registro). */
export const SITUACAO_SUMIU = "O DataJud não trouxe este processo na última consulta (pode ter passado a segredo de justiça). " +
  "O último andamento visto continua como base, e o robô segue consultando.";

/** Ajustes de tempo, trocáveis nos testes. */
export const ajustes = {
  keepaliveMs: 20 * 1000,
  orcamentoDatajudMs: 4 * 60 * 1000,
  timeoutDatajudMs: 120 * 1000,
  prazoDjenMs: 4.5 * 60 * 1000,
  pausaEnvioMs: 1000,
  /**
   * Escuta: duração máxima de uma execução da rotina de comandos (abaixo da TRAVA_MS e dos 5 min
   * por evento do Chrome). 235 s termina antes do disparo do alarme de 30 s que cai nos 240 s, e a
   * escuta emenda na execução seguinte sem buraco.
   */
  escutaMaxMs: 235 * 1000,
  /**
   * Espera longa de cada getUpdates em escuta ativa, em segundos. Com a folga de 8 s do
   * telegram.js, o fetch fica abaixo dos 30 s em que o Chrome pode encerrar o service worker.
   */
  esperaLongaS: 20,
  /** Pausa depois de uma leitura que voltou vazia depressa demais (proteção contra laço quente). */
  pausaVoltaVaziaMs: 1000,
  /** Relógio de duração da escuta (os testes o substituem). */
  relogioMs: () => Date.now()
};

function msgErro(e) { return (e && e.message) ? e.message : String(e); }

function instanteMs(iso) {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function agoraIso() { return agora().toISOString(); }

// ---------------------------------------------------------------------------
// Alarmes
// ---------------------------------------------------------------------------

/** Recria os alarmes periódicos. */
export async function instalarAlarmes() {
  await chrome.alarms.clearAll();
  for (const nome of [NOMES_ALARMES.comandos, NOMES_ALARMES.djen, NOMES_ALARMES.datajud, NOMES_ALARMES.resumo]) {
    await chrome.alarms.create(nome, { delayInMinutes: ATRASOS_MIN[nome], periodInMinutes: PERIODOS_MIN[nome] });
  }
  return { ok: true, alarmes: Object.keys(PERIODOS_MIN) };
}

/** Cria só os alarmes que faltam (o navegador pode ter perdido algum numa atualização). */
export async function garantirAlarmes() {
  const existentes = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  const criados = [];
  for (const nome of Object.keys(PERIODOS_MIN)) {
    if (existentes.has(nome)) continue;
    await chrome.alarms.create(nome, { delayInMinutes: ATRASOS_MIN[nome], periodInMinutes: PERIODOS_MIN[nome] });
    criados.push(nome);
  }
  return criados;
}

/** Na abertura do navegador: consulta de recuperação em 1 minuto, além dos alarmes que faltem. */
export async function agendarRecuperacao() {
  await garantirAlarmes();
  await chrome.alarms.create(NOMES_ALARMES.recuperacao, { delayInMinutes: 1 });
}

/** Despacha um alarme para a rotina dele. */
export async function despachar(nome) {
  switch (nome) {
    case NOMES_ALARMES.comandos: return rotinaComandos();
    case NOMES_ALARMES.djen:
    case NOMES_ALARMES.recuperacao: return rotinaDjen();
    case NOMES_ALARMES.datajud: return rotinaDatajud();
    case NOMES_ALARMES.resumo: return rotinaResumo();
    default: return { ok: true, pulou: true, motivo: "alarme desconhecido" };
  }
}

// ---------------------------------------------------------------------------
// Trava, keepalive e execução protegida
// ---------------------------------------------------------------------------

/**
 * Mantém o service worker vivo enquanto a operação dura (getPlatformInfo a cada 20 s) e, se
 * receber aCada, chama-a no mesmo intervalo (renovação da trava). Devolve a função que para.
 */
export function iniciarKeepalive(aCada) {
  const t = setInterval(() => {
    try { Promise.resolve(chrome.runtime.getPlatformInfo()).catch(() => {}); } catch (e) { /* sem keepalive */ }
    if (typeof aCada === "function") { try { Promise.resolve(aCada()).catch(() => {}); } catch (e) { /* segue */ } }
  }, ajustes.keepaliveMs);
  if (t && typeof t.unref === "function") t.unref();
  return () => clearInterval(t);
}

/**
 * Identificador desta instância do service worker. As rotinas só rodam no service worker, e o
 * Chrome não mantém duas instâncias dele ao mesmo tempo: trava gravada com outro valor ficou de
 * uma instância que morreu no meio (extensão atualizada ou recarregada) e é desconsiderada, para
 * o robô não ficar até 5 minutos sem responder logo depois de ter sido usado.
 */
export const INSTANCIA = Math.random().toString(36).slice(2, 10);

/** Travas por rotina. Aceita o formato antigo { rotina, desde, id } (uma trava só). */
function travasDe(e) {
  const c = e && e.execucaoEmCurso;
  if (!c || typeof c !== "object") return {};
  if (typeof c.rotina === "string") return { [c.rotina]: { desde: c.desde, id: c.id } };
  return Object.assign({}, c);
}

function gravarTravas(e, travas) {
  if (Object.keys(travas).length) e.execucaoEmCurso = travas;
  else delete e.execucaoEmCurso;
}

/**
 * Tenta ocupar a trava da rotina. Cada rotina tem a sua: o DJEN não espera o getUpdates dos
 * comandos, e o DataJud (que leva minutos) não bloqueia o /status nem o "Consultar agora".
 * → { rotina, id } quando conseguiu, null quando a mesma rotina já está rodando.
 */
async function ocuparTrava(rotina) {
  const agoraMs = agora().getTime();
  const id = Math.random().toString(36).slice(2);
  let obteve = false;
  await atualizar("estado", (e) => {
    const travas = travasDe(e);
    const c = travas[rotina];
    const desde = c && c.desde ? Date.parse(c.desde) : NaN;
    const deOutraInstancia = !!(c && c.inst && c.inst !== INSTANCIA);
    if (c && !deOutraInstancia && !Number.isNaN(desde) && Math.abs(agoraMs - desde) < TRAVA_MS) return e;
    travas[rotina] = { desde: agoraIso(), id, inst: INSTANCIA };
    gravarTravas(e, travas);
    obteve = true;
    return e;
  });
  return obteve ? { rotina, id } : null;
}

/** Renova a validade da trava enquanto a rotina roda: ela só vence se o service worker morrer. */
async function renovarTrava(chave) {
  await atualizar("estado", (e) => {
    const travas = travasDe(e);
    const c = travas[chave.rotina];
    if (!c || c.id !== chave.id) return e;
    travas[chave.rotina] = { desde: agoraIso(), id: chave.id, inst: INSTANCIA };
    gravarTravas(e, travas);
    return e;
  });
}

async function soltarTrava(chave) {
  await atualizar("estado", (e) => {
    const travas = travasDe(e);
    const c = travas[chave.rotina];
    if (c && c.id === chave.id) delete travas[chave.rotina];
    gravarTravas(e, travas);
    return e;
  });
}

/**
 * Roda corpo() sob a trava da rotina e o keepalive. Erro inesperado vira registro e retorno, nunca exceção.
 * @param {boolean} semTrava o chamador já segura a trava desta rotina
 */
async function executar(rotina, semTrava, corpo) {
  let chave = null;
  if (!semTrava) {
    try { chave = await ocuparTrava(rotina); } catch (e) { return { ok: false, erro: msgErro(e) }; }
    if (!chave) return { ok: true, pulou: true, motivo: "ocupada" };
  }
  const pararKeepalive = iniciarKeepalive(chave ? () => renovarTrava(chave) : null);
  try {
    return await corpo();
  } catch (e) {
    const msg = msgErro(e);
    await registrar(rotina, "erro", "Erro inesperado: " + msg, agora());
    return { ok: false, erro: msg };
  } finally {
    pararKeepalive();
    if (chave) { try { await soltarTrava(chave); } catch (e) { /* a trava vence sozinha em 5 min */ } }
  }
}

// ---------------------------------------------------------------------------
// Auxiliares de dados
// ---------------------------------------------------------------------------

function soDigitos(s) { return String(s === null || s === undefined ? "" : s).replace(/\D/g, ""); }

async function lerConfig() {
  const c = await ler("config");
  return c && typeof c === "object" ? c : {};
}

function pronto(config) { return config.configurado === true; }

/** Uma publicação por linha de histórico avisada hoje. */
async function publicacoesDeHoje() {
  const h = hoje();
  const lista = await ler("publicacoes");
  return lista.filter((p) => dataDoInstante(p.avisadoEm) === h).length;
}

// ---------------------------------------------------------------------------
// DJEN
// ---------------------------------------------------------------------------

/** Instante (ms) do início da janela mais recente que já chegou (07h, 13h ou 19h, São Paulo). */
export function inicioDaJanelaAtual(agoraData) {
  const d = agoraData || agora();
  const h = horaLocal(d);
  const dia = dataDoInstante(d);
  const chegadas = JANELAS_DJEN.filter((j) => j <= h);
  const alvoDia = chegadas.length ? dia : somarDias(dia, -1);
  const alvoHora = chegadas.length ? chegadas[chegadas.length - 1] : JANELAS_DJEN[JANELAS_DJEN.length - 1];
  // São Paulo não tem horário de verão desde 2019: o deslocamento é fixo em -03:00.
  return Date.parse(alvoDia + "T" + String(alvoHora).padStart(2, "0") + ":00:00-03:00");
}

/**
 * Decide se a rotina do DJEN deve consultar agora.
 * → { rodar, motivo }. Roda quando a janela do dia ainda não foi consultada com sucesso, quando a
 * última consulta bem-sucedida tem mais de 12 h (recuperação), quando a última tentativa falhou
 * (nova tentativa a cada 30 min) ou quando sobraram publicações por enviar.
 */
export function deveConsultarDjen(estado, agoraData) {
  const e = estado || {};
  const agoraMs = (agoraData || agora()).getTime();
  const ok = instanteMs(e.ultimaDjenOk);
  if (!ok) return { rodar: true, motivo: "nunca consultou" };
  if (e.djen && e.djen.pendentes > 0) return { rodar: true, motivo: "publicações pendentes" };
  if (e.djen && e.djen.ok === false) return { rodar: true, motivo: "última tentativa falhou" };
  if (ok < inicioDaJanelaAtual(agoraData)) return { rodar: true, motivo: "janela do dia" };
  if (agoraMs - ok > RECUPERACAO_MS) return { rodar: true, motivo: "recuperação" };
  return { rodar: false, motivo: "sem janela nova" };
}

/**
 * Início da janela de busca: os últimos DIAS_JANELA_DJEN dias ou, se a última consulta bem-sucedida
 * for mais antiga (navegador fechado, DJEN fora do ar), desde ela, até o teto de DIAS_JANELA_MAX.
 * Havendo publicações pendentes (basePendente, "AAAA-MM-DD"), a janela começa no máximo nelas,
 * para a rodada seguinte ainda as encontrar.
 * → { ini, lacuna: null | { de, ate } } (datas "AAAA-MM-DD")
 */
export function janelaDeBusca(hojeIso, ultimaOkIso, basePendente) {
  const ini = somarDias(hojeIso, -DIAS_JANELA_DJEN);
  let base = ultimaOkIso ? dataDoInstante(ultimaOkIso) : "";
  const pend = /^\d{4}-\d{2}-\d{2}/.test(String(basePendente || "")) ? String(basePendente).slice(0, 10) : "";
  if (pend && (!base || pend < base)) base = pend;
  if (!base || base >= ini) return { ini, lacuna: null };
  const teto = somarDias(hojeIso, -DIAS_JANELA_MAX);
  if (base >= teto) return { ini: base, lacuna: null };
  return { ini: teto, lacuna: { de: base, ate: somarDias(teto, -1) } };
}

/** Avisa a falha no máximo uma vez a cada 6 h, pelo Telegram e pela notificação do navegador. */
export async function alertarFalhaDjen(erro, config) {
  const estado = await ler("estado");
  if (agora().getTime() - instanteMs(estado.ultimoAlertaFalha) < ALERTA_INTERVALO_MS) return false;
  await mesclarEstado({ ultimoAlertaFalha: agoraIso() });
  const r = await notificar.falha(erro, config);
  if (!r.ok) await registrar("djen", "aviso", "Não foi possível avisar a falha do DJEN: " + r.erro, agora());
  return true;
}

/**
 * O DJEN respondeu, mas o aviso não saiu (Telegram recusou, notificação bloqueada, nenhum canal
 * ligado). Alerta separado do de falha do DJEN, com o mesmo limite de uma vez a cada 6 h.
 */
export async function alertarFalhaEnvio(explicacao, pendentes, config) {
  const estado = await ler("estado");
  if (agora().getTime() - instanteMs(estado.ultimoAlertaFalha) < ALERTA_INTERVALO_MS) return false;
  await mesclarEstado({ ultimoAlertaFalha: agoraIso() });
  const r = await notificar.falhaEnvio(explicacao, pendentes, config);
  if (!r.ok) await registrar("djen", "aviso", "Não foi possível avisar a falha de envio: " + r.erro, agora());
  return true;
}

function resumoPendente(pub) {
  return {
    id: String(pub.id),
    dataDisponibilizacao: pub.dataDisponibilizacao || "",
    tribunal: pub.tribunal || "",
    processo: pub.processo || "",
    tipo: pub.tipo || "",
    linkCertidao: pub.linkCertidao || ""
  };
}

/** Junta a lacuna nova à que o advogado ainda não dispensou (o período mais largo vale). */
function juntarLacuna(anterior, nova) {
  const em = agoraIso();
  if (!anterior || !anterior.de) return { de: nova.de, ate: nova.ate, em };
  return {
    de: anterior.de < nova.de ? anterior.de : nova.de,
    ate: anterior.ate > nova.ate ? anterior.ate : nova.ate,
    em
  };
}

/**
 * Consulta o DJEN e avisa as publicações novas.
 * Opções: { forcar (ignora a janela do dia), semTrava (o chamador já segura), ignorarPausa }.
 * → { ok, novas, pendentes, erro, lacuna } ou { ok, pulou, motivo }
 */
export async function rotinaDjen(opcoes) {
  const op = opcoes || {};
  const config = await lerConfig();
  if (!pronto(config)) return { ok: true, pulou: true, motivo: "não configurado" };
  if (config.pausado === true && op.ignorarPausa !== true) return { ok: true, pulou: true, motivo: "pausado" };
  const estadoAntes = await ler("estado");
  if (op.forcar !== true) {
    const d = deveConsultarDjen(estadoAntes);
    if (!d.rodar) return { ok: true, pulou: true, motivo: d.motivo };
  }
  const oabs = (await ler("oabs")).filter((o) => o.ativa !== false);
  if (oabs.length === 0) {
    // Sem OAB não há o que consultar: não é falha nem gera alerta.
    return op.forcar === true
      ? { ok: false, novas: 0, pendentes: 0, erro: "Nenhuma OAB ativa. Cadastre uma OAB nas configurações." }
      : { ok: true, pulou: true, motivo: "sem OAB ativa" };
  }
  return executar("djen", op.semTrava === true, () => consultarDjen(config, oabs, estadoAntes));
}

async function consultarDjen(config, oabs, estadoAntes) {
  const prazo = Date.now() + ajustes.prazoDjenMs;
  const erros = [];
  const dataHoje = hoje();
  const janela = janelaDeBusca(dataHoje, estadoAntes.ultimaDjenOk, estadoAntes.djenBasePendente);
  const porId = new Set();
  const todas = [];

  for (let i = 0; i < oabs.length; i++) {
    const rotulo = "OAB " + oabs[i].oab + "/" + oabs[i].uf;
    let r;
    try {
      r = await djen.buscarPorOab(oabs[i].oab, oabs[i].uf, janela.ini, dataHoje, { prazoMs: prazo });
    } catch (e) {
      r = { ok: false, itens: [], erro: msgErro(e), parcial: false, timeout: false };
    }
    if (!r.ok) erros.push(rotulo + ": " + (r.erro || "consulta sem resposta"));
    else if (r.parcial) erros.push(rotulo + ": consulta incompleta, parte das publicações pode ter ficado de fora.");
    if (r.timeout) {
      // O DJEN não respondeu no tempo: as demais OABs provavelmente também não.
      for (let x = i + 1; x < oabs.length; x++) {
        erros.push("OAB " + oabs[x].oab + "/" + oabs[x].uf + ": não consultada, porque o DJEN não estava respondendo.");
      }
      i = oabs.length;
    }
    for (const item of (r.itens || [])) {
      const id = String(item.id);
      if (!porId.has(id)) { porId.add(id); todas.push(item); }
    }
  }

  const novas = djen.filtrarNovas(todas, await armazem.idsAvisados());
  novas.sort((a, b) => {
    if (a.dataDisponibilizacao !== b.dataDisponibilizacao) return a.dataDisponibilizacao < b.dataDisponibilizacao ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : 1;
  });

  const comTelegram = notificar.telegramPronto(config);
  const jaMostradas = new Set((estadoAntes.idsMostradosNavegador || []).map(String));
  const lote = novas.slice(0, MAX_ENVIOS_POR_RODADA);
  let enviadas = 0;
  let falhaEnvio = "";

  if (!comTelegram && lote.length > MAX_NOTIFICACOES_SOLTAS) {
    // Sem Telegram, dezenas de notificações seguidas inutilizam a central do sistema: sai uma só.
    const env = await notificar.lotePublicacoes(lote.length, config);
    if (env.ok) {
      for (const pub of lote) { await armazem.registrarPublicacao(pub, agoraIso()); enviadas++; }
    } else {
      falhaEnvio = env.erro;
    }
  } else {
    for (let k = 0; k < lote.length; k++) {
      const pub = lote[k];
      const env = await notificar.publicacao(pub, config, { semNavegador: jaMostradas.has(String(pub.id)) });
      if (!env.ok) { falhaEnvio = env.erro; break; }
      // Registra uma a uma: se o navegador fechar no meio, o que já foi avisado não se repete.
      await armazem.registrarPublicacao(pub, agoraIso());
      enviadas++;
      if (comTelegram && k < lote.length - 1 && ajustes.pausaEnvioMs > 0) await dormir(ajustes.pausaEnvioMs);
    }
  }

  const restantes = novas.slice(enviadas);
  const pendentes = restantes.length;
  let idsMostrados = (estadoAntes.idsMostradosNavegador || []).map(String);
  if (falhaEnvio && comTelegram && restantes.length) {
    // O Telegram recusou: o que o robô achou aparece no navegador (uma vez cada) e no painel.
    const faltam = restantes.filter((p) => !jaMostradas.has(String(p.id)));
    if (faltam.length) {
      const n = await notificar.publicacoesSoNoNavegador(faltam, config);
      if (n.ok) {
        idsMostrados = idsMostrados.concat(faltam.map((p) => String(p.id)));
        if (idsMostrados.length > MAX_IDS_MOSTRADOS) idsMostrados = idsMostrados.slice(-MAX_IDS_MOSTRADOS);
      }
    }
  }

  const consultaOk = erros.length === 0;
  const ok = consultaOk && !falhaEnvio;
  const em = agoraIso();
  const resumoDjen = { em, ok: consultaOk, novas: enviadas, erro: consultaOk ? "" : erros.join(" | "), pendentes, falhaEnvio };
  const mudancas = {
    djen: resumoDjen,
    djenPendentes: restantes.slice(0, MAX_PENDENTES_PAINEL).map(resumoPendente),
    idsMostradosNavegador: idsMostrados
  };
  // Com pendentes, a próxima janela começa na mais antiga delas (o teto de envios não perde nada).
  if (pendentes > 0) mudancas.djenBasePendente = restantes[0].dataDisponibilizacao || estadoAntes.djenBasePendente || null;
  else if (consultaOk) mudancas.djenBasePendente = null;
  if (consultaOk) mudancas.ultimaDjenOk = em;
  if (consultaOk && janela.lacuna) {
    mudancas.ultimaLacuna = juntarLacuna(estadoAntes.ultimaLacuna, janela.lacuna);
    try { await notificar.lacuna(janela.lacuna.de, janela.lacuna.ate, config); } catch (e) { /* fica no painel e no resumo */ }
  }
  await mesclarEstado(mudancas);

  const problemas = [resumoDjen.erro, falhaEnvio].filter(Boolean).join(" | ");
  await registrar("djen", ok ? "ok" : "falha",
    enviadas + " publicação(ões) nova(s) avisada(s)"
    + (pendentes > 0 ? ", " + pendentes + " ficam para a próxima rodada" : "")
    + (ok ? "" : ". Problemas: " + problemas), agora());
  if (!consultaOk) await alertarFalhaDjen(resumoDjen.erro, config);
  else if (falhaEnvio) await alertarFalhaEnvio(falhaEnvio, pendentes, config);
  return { ok, novas: enviadas, pendentes, erro: problemas, falhaEnvio, lacuna: janela.lacuna };
}

/** Consulta imediata (botão "Consultar agora", comando /agora). Ignora a janela do dia. */
export async function consultarAgora(opcoes) {
  const config = await lerConfig();
  if (!pronto(config)) return { ok: false, erro: "O robô ainda não foi configurado." };
  if (config.pausado === true) return { ok: false, pausado: true, erro: "O robô está pausado. Retome nas configurações ou pelo comando /retomar." };
  // Ocupa a trava do DJEN, inclusive quando vem do /agora: duas consultas simultâneas avisariam em dobro.
  const r = await rotinaDjen(Object.assign({}, opcoes || {}, { forcar: true }));
  if (r && r.pulou && r.motivo === "ocupada") {
    return { ok: false, ocupada: true, erro: "Outra consulta está em andamento. Tente de novo em instantes." };
  }
  return r;
}

// ---------------------------------------------------------------------------
// DataJud
// ---------------------------------------------------------------------------

function mensagemFalhaDatajud(r) {
  const codigo = r && r.status ? " (código " + r.status + ")" : "";
  return "O DataJud, serviço do CNJ, não respondeu na última tentativa" + codigo + "; o robô tenta de novo sozinho.";
}

/** Sigla do tribunal no DataJud a partir do número; vazio se o tribunal não é coberto. */
export function tribunalDoNumero(digitos) {
  try {
    const alias = typeof datajud.alias === "function" ? datajud.alias(digitos) : "";
    if (!alias) return "";
    return typeof datajud.tribunalDoAlias === "function" ? (datajud.tribunalDoAlias(alias) || "") : alias;
  } catch (e) {
    return "";
  }
}

async function atualizarProcesso(digitos, campos) {
  await atualizar("processos", (lista) => {
    const p = lista.find((x) => x.digitos === digitos);
    if (p) Object.assign(p, campos);
    return lista;
  });
}

/**
 * Consulta um processo no DataJud, avisa movimentos novos e atualiza o registro.
 * → { ok, novos }
 */
export async function consultarProcesso(p, config) {
  const quando = agoraIso();
  let r;
  try {
    // A consulta tem o próprio limite de tempo (AbortController de 120 s, dentro de datajud.js)
    // e atualiza a chave pela wiki em 401 ou 403, guardando-a em config.datajudChave.
    r = await datajud.consultar(p.digitos, { chave: config.datajudChave || undefined, timeoutMs: ajustes.timeoutDatajudMs });
  } catch (e) {
    r = { ok: false, erro: msgErro(e) };
  }
  if (!r || !r.ok) {
    // Sem base gravada, o processo continua aguardando a primeira consulta (as telas e o /processos
    // mostram isso); com base, a situação diz que o DataJud não respondeu desta vez. A sequência
    // sem resposta conta para o resumo (só fala do processo depois de 3 dias) e para a repescagem.
    const semBase = !p.ultimaVista && !p.ultimaDescricao;
    const falhou = mensagemFalhaDatajud(r);
    await atualizar("processos", (lista) => {
      const x = lista.find((y) => y.digitos === p.digitos);
      if (x) {
        Object.assign(x, datajud.camposSemResposta(x, quando), {
          ultimaConsulta: quando,
          situacao: semBase ? "Aguardando primeira consulta: o" + falhou.slice(1) : falhou
        });
      }
      return lista;
    });
    return { ok: false, novos: 0, transitorio: !(r && r.transitorio === false) };
  }
  const registros = r.registros || [];
  const atual = (await ler("processos")).find((x) => x.digitos === p.digitos) || p;
  const campos = Object.assign({ ultimaConsulta: quando }, datajud.camposComResposta(atual, quando));
  if (!p.tribunal) { const t = tribunalDoNumero(p.digitos); if (t) campos.tribunal = t; }
  if (registros.length === 0) {
    // Resposta válida sem o processo: não é falha do serviço. Quem já tinha base continua com ela.
    const tinhaBase = !!(p.ultimaVista || p.ultimaDescricao);
    campos.situacao = tinhaBase ? SITUACAO_SUMIU : SITUACAO_NAO_LOCALIZADO;
    await atualizarProcesso(p.digitos, campos);
    return { ok: true, novos: 0, naoLocalizado: !tinhaBase, sumiu: tinhaBase };
  }
  const movimentos = datajud.movimentos(registros);
  const resumo = datajud.resumo(registros);
  const ultimo = movimentos.length ? movimentos[movimentos.length - 1] : null;
  let avisados = 0;

  // Sem referência anterior (primeira consulta), só grava a base e não avisa o passado.
  if (p.ultimaVista && ultimo) {
    const novos = datajud.novosMovimentos(movimentos, p.ultimaVista);
    if (novos.length > 0) {
      const env = await notificar.movimentos({ digitos: p.digitos, cnj: cnjFormatar(p.digitos), apelido: p.apelido }, novos, resumo, config);
      if (!env.ok) {
        campos.situacao = "Movimento novo encontrado, mas o aviso não saiu: " + env.erro + " Nova tentativa no próximo ciclo.";
        await atualizarProcesso(p.digitos, campos);
        return { ok: false, novos: 0 };
      }
      avisados = novos.length;
    }
  }
  if (ultimo) {
    campos.ultimaVista = ultimo.dataHora;
    campos.ultimaDescricao = descreverMovimento(ultimo);
  }
  campos.ultimaCarga = (resumo && resumo.ultimaCarga) || "";
  campos.situacao = SITUACAO_OK;
  await atualizarProcesso(p.digitos, campos);
  return { ok: true, novos: avisados };
}

/**
 * Ciclo diário do DataJud. Consulta os processos ativos em sequência, com cursor e orçamento de
 * tempo por disparo: ao estourar o orçamento (ou após falhas seguidas) para e continua no disparo
 * seguinte, do processo em que parou. Falha do DataJud não gera alerta. Com o ciclo do dia
 * concluído, o disparo de hora em hora faz a repescagem dos processos sem resposta
 * (processosParaRepescar). Opções: { forcar, semTrava }.
 */
export async function rotinaDatajud(opcoes) {
  const op = opcoes || {};
  const config = await lerConfig();
  if (!pronto(config)) return { ok: true, pulou: true, motivo: "não configurado" };
  if (config.pausado === true) return { ok: true, pulou: true, motivo: "pausado" };
  const estado = await ler("estado");
  const dj = estado.datajud || {};
  if (op.forcar !== true && dj.cicloDia === hoje() && !dj.cursor) {
    const pendentes = processosParaRepescar(await ler("processos"), agora());
    if (!pendentes.length) return { ok: true, pulou: true, motivo: "ciclo de hoje concluído" };
    return executar("datajud", op.semTrava === true, () => repescarDatajud(config));
  }
  return executar("datajud", op.semTrava === true, () => cicloDatajud(config, op));
}

/**
 * Processos ativos sem resposta do DataJud cuja última tentativa foi há pelo menos
 * REPESCAGEM_INTERVALO_MS e que ainda não chegaram a MAX_TENTATIVAS_DIA tentativas hoje, da
 * tentativa mais antiga para a mais nova. Pura.
 */
export function processosParaRepescar(processos, agoraData) {
  const t = (agoraData instanceof Date ? agoraData : new Date(agoraData || Date.now())).getTime();
  const dia = dataDoInstante(new Date(t));
  return (Array.isArray(processos) ? processos : [])
    .filter((p) => p && p.ativo !== false && p.semRespostaDesde)
    .filter((p) => !(p.tentativasDia === dia && (Number(p.tentativasHoje) || 0) >= MAX_TENTATIVAS_DIA))
    .filter((p) => t - instanteMs(p.ultimaTentativa || p.ultimaConsulta) >= REPESCAGEM_INTERVALO_MS)
    .sort((a, b) => instanteMs(a.ultimaTentativa || a.ultimaConsulta) - instanteMs(b.ultimaTentativa || b.ultimaConsulta));
}

/**
 * Nova tentativa, no mesmo dia, dos processos que ficaram sem resposta. Quem responde sai da conta
 * de falhas do ciclo do dia; quem continua sem resposta não conta de novo.
 */
async function repescarDatajud(config) {
  const inicio = Date.now();
  const lista = processosParaRepescar(await ler("processos"), agora());
  let responderam = 0;
  let comNovidade = 0;
  let seguidas = 0;
  let tentados = 0;
  let parou = "";
  for (const p of lista) {
    if (Date.now() - inicio >= ajustes.orcamentoDatajudMs) { parou = "tempo"; break; }
    if (seguidas >= FALHAS_SEGUIDAS_DATAJUD) { parou = "falhas"; break; }
    tentados++;
    const res = await consultarProcesso(p, config);
    if (res.ok) { responderam++; seguidas = 0; if (res.novos > 0) comNovidade++; } else { seguidas++; }
  }
  const estado = await ler("estado");
  const dj = Object.assign({}, estado.datajud || {});
  const falhas = Math.max(0, Number(dj.falhas || 0) - responderam);
  Object.assign(dj, {
    consultados: Number(dj.consultados || 0) + responderam,
    comNovidade: Number(dj.comNovidade || 0) + comNovidade,
    falhas, ok: falhas === 0,
    erro: falhas ? falhas + " processo(s) sem resposta do DataJud" : "",
    repescagemEm: agoraIso()
  });
  await mesclarEstado({ datajud: dj });
  await registrar("datajud", tentados === responderam ? "ok" : "parcial",
    "Nova tentativa no DataJud: " + responderam + " de " + tentados + " processo(s) responderam" +
    (comNovidade ? ", " + comNovidade + " com andamento novo" : "") +
    (parou === "tempo" ? ". Parou pelo orçamento de tempo" : "") +
    (parou === "falhas" ? ". Parou após falhas seguidas do DataJud" : ""), agora());
  return { ok: true, repescagem: true, tentados, responderam, parou };
}

async function cicloDatajud(config, op) {
  const inicio = Date.now();
  const estado = await ler("estado");
  const anterior = estado.datajud || {};
  const lista = (await ler("processos")).filter((p) => p.ativo !== false);
  const dia = hoje();
  if (lista.length === 0) {
    await mesclarEstado({ datajud: { em: agoraIso(), ok: true, consultados: 0, comNovidade: 0, falhas: 0, erro: "", cursor: null, cicloDia: dia } });
    await registrar("datajud", "ok", "Nenhum processo ativo para consultar.", agora());
    return { ok: true, total: 0, consultados: 0, falhas: 0, parou: "" };
  }
  // Ciclo novo começa do primeiro processo; ciclo em andamento continua do cursor (se ainda existir).
  let indice = anterior.cursor ? lista.findIndex((p) => p.digitos === anterior.cursor) : -1;
  const continuando = indice >= 0 && op.forcar !== true;
  if (!continuando) indice = 0;
  let consultados = continuando ? Number(anterior.consultados || 0) : 0;
  let comNovidade = continuando ? Number(anterior.comNovidade || 0) : 0;
  let falhas = continuando ? Number(anterior.falhas || 0) : 0;
  let seguidas = 0;
  let proximo = null;
  let parou = "";

  for (let k = indice; k < lista.length; k++) {
    const p = lista[k];
    if (Date.now() - inicio >= ajustes.orcamentoDatajudMs) { proximo = p.digitos; parou = "tempo"; break; }
    if (seguidas >= FALHAS_SEGUIDAS_DATAJUD) { proximo = p.digitos; parou = "falhas"; break; }
    const res = await consultarProcesso(p, config);
    if (res.ok) { consultados++; seguidas = 0; if (res.novos > 0) comNovidade++; } else { falhas++; seguidas++; }
  }

  const resultado = {
    em: agoraIso(), ok: falhas === 0, consultados, comNovidade, falhas,
    erro: falhas ? falhas + " processo(s) sem resposta do DataJud" : "",
    cursor: proximo, cicloDia: proximo ? (anterior.cicloDia || null) : dia, parou
  };
  await mesclarEstado({ datajud: resultado });
  await registrar("datajud", falhas === 0 ? "ok" : "parcial",
    consultados + " de " + lista.length + " processo(s) consultado(s), " + comNovidade + " com andamento novo"
    + (falhas ? ", " + falhas + " sem resposta" : "")
    + (parou === "tempo" ? ". Parou pelo orçamento de tempo e continua no próximo disparo" : "")
    + (parou === "falhas" ? ". Parou após falhas seguidas do DataJud e continua no próximo disparo" : ""), agora());
  return { ok: falhas === 0, consultados, falhas, total: lista.length, parou };
}

// ---------------------------------------------------------------------------
// Processos (painel, opções e comandos)
// ---------------------------------------------------------------------------

function limparApelido(a) {
  return String(a === null || a === undefined ? "" : a).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

/**
 * Passa a acompanhar um processo: valida número e dígito verificador, respeita o teto de 50,
 * grava a base atual do DataJud sem avisar o passado. Se o DataJud falhar, o processo entra como
 * "aguardando primeira consulta" e o ciclo diário tenta de novo.
 * Com opcoes.consultar === false, só inclui: a primeira consulta fica para quem chama
 * (consultarPrimeiraVez) ou para o ciclo do DataJud (menu de contexto, que responde na hora).
 * → { ok, erro, jaExistia, reativado, processo, consultado, mensagem } (mensagem é o texto para a tela)
 */
export async function adicionarProcesso(entrada, apelido, opcoes) {
  const op = opcoes || {};
  const digitos = soDigitos(entrada);
  if (digitos.length !== 20 || !cnjValido(digitos)) {
    return { ok: false, erro: "Número de processo inválido. Confira os 20 dígitos (formato 0000000-00.0000.0.00.0000)." };
  }
  const tribunal = tribunalDoNumero(digitos);
  if (!tribunal) {
    return { ok: false, erro: "Este tribunal não é coberto pelo DataJud, então o robô não consegue acompanhar o andamento." };
  }
  const novo = {
    digitos, apelido: limparApelido(apelido), ativo: true, tribunal,
    ultimaVista: "", ultimaDescricao: "", ultimaCarga: "", ultimaConsulta: "",
    situacao: SITUACAO_AGUARDANDO
  };
  let resultado = null;
  await atualizar("processos", (lista) => {
    const ja = lista.find((p) => p.digitos === digitos);
    if (ja && ja.ativo !== false) {
      resultado = { ok: true, jaExistia: true, processo: ja, mensagem: "Este processo já está na lista de acompanhados." };
      return lista;
    }
    if (ja) {
      // Processo desativado volta a ser acompanhado, com a base que já tinha.
      ja.ativo = true;
      if (limparApelido(apelido)) ja.apelido = limparApelido(apelido);
      resultado = { ok: true, jaExistia: true, reativado: true, processo: ja, mensagem: "Processo voltou à lista de acompanhados." };
      return lista;
    }
    if (lista.filter((p) => p.ativo !== false).length >= armazem.LIMITES.processos) {
      resultado = { ok: false, erro: "O limite é de " + armazem.LIMITES.processos + " processos acompanhados. Remova algum antes de incluir outro." };
      return lista;
    }
    lista.push(novo);
    resultado = { ok: true, jaExistia: false, processo: novo };
    return lista;
  });
  if (!resultado.ok || resultado.jaExistia) return resultado;
  if (op.consultar === false) {
    return {
      ok: true, jaExistia: false, processo: novo, consultado: false, naoLocalizado: false,
      mensagem: "Processo incluído. A primeira consulta ao DataJud sai em seguida; o andamento encontrado vira a base."
    };
  }

  // Primeira consulta: grava a base. Sem aviso do passado (ultimaVista vazia). Pode levar mais de
  // 30 s (o DataJud é lento): o keepalive impede o navegador de encerrar o service worker no meio.
  let consultado = false;
  let naoLocalizado = false;
  const pararKeepalive = iniciarKeepalive();
  try {
    const config = await lerConfig();
    const r = await consultarProcesso(novo, config);
    consultado = r.ok;
    naoLocalizado = r.ok && r.naoLocalizado === true;
  } catch (e) {
    /* fica aguardando a primeira consulta */
  } finally {
    pararKeepalive();
  }
  const atual = (await ler("processos")).find((p) => p.digitos === digitos) || novo;
  let mensagem;
  if (naoLocalizado) {
    mensagem = "Processo incluído, mas o DataJud não tem registro dele. Confira o número: isso acontece com número " +
      "digitado errado, processo em segredo de justiça ou tribunal que ainda não enviou os dados. Se o número estiver " +
      "certo, pode deixar: o robô volta a procurar uma vez por dia e, quando achar, avisa só os andamentos seguintes. " +
      "Se estiver errado, use Parar de acompanhar na lista.";
  } else if (consultado) {
    mensagem = "Processo incluído. O último andamento do DataJud ficou como base: o robô avisa só os próximos.";
  } else {
    mensagem = "Processo incluído, aguardando a primeira consulta. O DataJud, serviço do CNJ, está lento ou " +
      "sobrecarregado agora; o robô tenta de novo sozinho nas próximas horas.";
  }
  return { ok: true, jaExistia: false, processo: atual, consultado, naoLocalizado, mensagem };
}

/** Deixa de acompanhar um processo. → { ok, removido, erro } */
export async function removerProcesso(entrada) {
  const digitos = soDigitos(entrada);
  if (digitos.length !== 20) return { ok: false, removido: false, erro: "Número de processo inválido." };
  let removido = false;
  await atualizar("processos", (lista) => {
    const resto = lista.filter((p) => p.digitos !== digitos);
    removido = resto.length !== lista.length;
    return resto;
  });
  return { ok: true, removido, mensagem: removido ? "Processo removido da lista." : "Este processo não estava na lista." };
}

// ---------------------------------------------------------------------------
// Resumo diário
// ---------------------------------------------------------------------------

function horaDoResumo(config) {
  const h = Number(config.horaResumo);
  return Number.isInteger(h) && h >= 6 && h <= 22 ? h : HORA_RESUMO_PADRAO;
}

/** Estado no formato que mensagens.resumoDiario espera (estado mais publicacoesHoje e pausado). */
export async function montarEstadoResumo() {
  const estado = await ler("estado");
  const resumo = Object.assign({}, estado);
  delete resumo.execucaoEmCurso;
  resumo.publicacoesHoje = await publicacoesDeHoje();
  resumo.datajudSemResposta = datajud.semRespostaProlongada(await ler("processos"));
  resumo.pausado = false;
  return resumo;
}

function linhaCurtaResumo(resumo) {
  const n = resumo.publicacoesHoje;
  const d = resumo.djen;
  const partes = [n === 0 ? "Nenhuma publicação nova hoje." : n + (n === 1 ? " publicação nova hoje." : " publicações novas hoje.")];
  if (!d || !d.em) partes.push("O DJEN ainda não foi consultado.");
  else if (d.ok === false) partes.push("A última consulta ao DJEN falhou. Confira direto no DJEN.");
  else if (d.falhaEnvio) partes.push("O DJEN foi consultado às " + horaBr(d.em) + ", mas há publicações que não chegaram ao Telegram. Abra o painel do robô.");
  else partes.push("Última consulta ao DJEN às " + horaBr(d.em) + ".");
  const l = resumo.ultimaLacuna;
  if (l && l.de) partes.push("Período sem consulta, a conferir no DJEN: " + dataBrCurta(l.de) + " a " + dataBrCurta(l.ate) + ".");
  const sem = Array.isArray(resumo.datajudSemResposta) ? resumo.datajudSemResposta : [];
  if (sem.length === 1) {
    partes.push("O DataJud, serviço do CNJ, não respondeu sobre o processo " + cnjFormatar(sem[0].digitos) +
      (sem[0].apelido ? " (" + sem[0].apelido + ")" : "") + " desde " + dataBrCurta(sem[0].desde).slice(0, 5) + "; o robô continua tentando.");
  } else if (sem.length > 1) {
    partes.push("O DataJud, serviço do CNJ, não respondeu sobre " + sem.length + " processos desde " +
      dataBrCurta(sem[0].desde).slice(0, 5) + "; o robô continua tentando.");
  }
  return partes.join(" ");
}

function dataBrCurta(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? m[3] + "/" + m[2] + "/" + m[1] : String(iso || "");
}

/**
 * Envia o resumo do dia uma única vez, a partir de horaResumo (6 a 22, padrão 8) e até as 23h59.
 * Se o navegador abriu depois da hora, sai na primeira oportunidade do mesmo dia. Nunca envia
 * resumo de dia anterior à configuração, nem no dia da configuração quando ela foi feita depois da
 * hora do resumo. Pausado, não envia. Opções: { forcar, semTrava }.
 */
export async function rotinaResumo(opcoes) {
  const op = opcoes || {};
  const config = await lerConfig();
  if (!pronto(config)) return { ok: true, pulou: true, motivo: "não configurado" };
  if (config.pausado === true) return { ok: true, pulou: true, motivo: "pausado" };
  const agoraData = agora();
  const dia = hoje();
  const hs = horaDoResumo(config);
  if (op.forcar !== true) {
    if (horaLocal(agoraData) < hs) return { ok: true, pulou: true, motivo: "antes da hora do resumo" };
    const configuradoDia = config.configuradoEm ? dataDoInstante(config.configuradoEm) : "";
    if (configuradoDia && configuradoDia > dia) return { ok: true, pulou: true, motivo: "resumo anterior à configuração" };
    if (configuradoDia === dia && horaLocal(config.configuradoEm) >= hs) {
      return { ok: true, pulou: true, motivo: "configurado depois da hora do resumo" };
    }
    const estado = await ler("estado");
    if (estado.resumoEnviadoEm === dia) return { ok: true, pulou: true, motivo: "resumo de hoje já enviado" };
  }
  return executar("resumo", op.semTrava === true, async () => {
    const estado = await ler("estado");
    if (op.forcar !== true && estado.resumoEnviadoEm === dia) return { ok: true, pulou: true, motivo: "resumo de hoje já enviado" };
    const resumo = await montarEstadoResumo();
    const env = await notificar.resumo(resumo, linhaCurtaResumo(resumo), config);
    if (env.ok) await mesclarEstado({ resumoEnviadoEm: dia });
    await registrar("resumo", env.ok ? "ok" : "falha", env.ok ? "Resumo diário enviado." : "Resumo não enviado: " + env.erro, agora());
    return { ok: env.ok, erro: env.erro };
  });
}

// ---------------------------------------------------------------------------
// Comandos do Telegram
// ---------------------------------------------------------------------------

/**
 * Lê as mensagens e os botões novos do bot e atende (mesmo pausado, para o /retomar). A lógica
 * de interpretar, de conduzir a conversa e de proteger o chat dono está em comandos.js; aqui só
 * se dá a ele o que ele precisa do resto do robô.
 *
 * Escuta ativa (contrato-conversa.md, seção 5): depois de uma leitura rápida, enquanto
 * estado.escutaAte não passou, a rotina fica em laço de getUpdates com espera longa (20 s),
 * atendendo cada pedido na hora, até escutaAte passar ou a execução chegar a 4 min. Sai também
 * quando a página de configurações espera o /start (conexaoEmCursoAte) e quando o Telegram
 * responde 409 (outra leitura no mesmo bot), sem registrar falha. Um getUpdates por vez: a trava
 * da rotina impede dois disparos simultâneos.
 */
export async function rotinaComandos(opcoes) {
  const op = opcoes || {};
  const config = await lerConfig();
  if (!pronto(config) || config.telegramAtivo !== true || !config.token) return { ok: true, pulou: true, motivo: "sem Telegram" };
  // A página de configurações está esperando o /start de uma nova conexão com o mesmo bot: ler as
  // mensagens agora confirmaria o /start no Telegram antes de a página o ver.
  if (conexaoEmCurso(config)) return { ok: true, pulou: true, motivo: "conexão do Telegram em andamento" };
  return executar("comandos", op.semTrava === true, async () => {
    const inicio = ajustes.relogioMs();
    // O /agora ocupa a trava do DJEN (não a dos comandos): não corre junto com a consulta agendada.
    const deps = {
      consultarAgora: () => consultarAgora(),
      consultarDepois: (lista) => consultarPrimeiraVez(lista),
      // Fim desta execução: a tela do histórico no Telegram não busca no DJEN além dele.
      limiteMs: Date.now() + ajustes.escutaMaxMs
    };
    try {
      try { await comandos.garantirMenuFixo(); } catch (e) { /* tenta de novo no próximo disparo */ }
      let r = await comandos.processarAtualizacoes(deps) || {};
      let processadas = r.processadas || 0;
      let voltas = 0;
      while (r.ok !== false) {
        const [estado, cfg] = await Promise.all([ler("estado"), lerConfig()]);
        // Escuta contínua (padrão desde 0.2.1): o robô fica sempre ouvindo, e a primeira mensagem
        // também responde em cerca de 1 s. config.escutaContinua = false volta ao modo antigo,
        // em que a escuta só dura 5 min depois de cada mensagem.
        const continua = cfg.escutaContinua !== false;
        if (!continua && !(instanteMs(estado.escutaAte) > agora().getTime())) break;
        if (conexaoEmCurso(cfg) || cfg.telegramAtivo !== true || !cfg.token) break;
        const resta = ajustes.escutaMaxMs - (ajustes.relogioMs() - inicio);
        const espera = Math.min(ajustes.esperaLongaS, Math.floor(resta / 1000));
        if (espera < 1) break;
        const t0 = ajustes.relogioMs();
        r = await comandos.processarAtualizacoes(Object.assign({}, deps, { esperaS: espera })) || {};
        processadas += r.processadas || 0;
        voltas++;
        if (r.ok !== false && !r.processadas && ajustes.relogioMs() - t0 < 500 && ajustes.pausaVoltaVaziaMs > 0) {
          await dormir(ajustes.pausaVoltaVaziaMs);
        }
      }
      return { ok: r.ok !== false || r.conflito === true, processadas, voltas, conflito: r.conflito === true };
    } catch (e) {
      const msg = msgErro(e);
      await registrar("comandos", "erro", msg, agora());
      return { ok: false, erro: msg };
    }
  });
}

function conexaoEmCurso(config) {
  return instanteMs(config && config.conexaoEmCursoAte) > agora().getTime();
}

/**
 * Primeira consulta ao DataJud dos processos recém-incluídos sem ela (vários números colados no
 * Telegram, seleção no menu de contexto), um por vez, depois de a resposta ao advogado já ter
 * saído. Não é esperada por quem chama; devolve a promessa para os testes.
 */
export function consultarPrimeiraVez(lista) {
  const digitos = (Array.isArray(lista) ? lista : []).map(soDigitos).filter((d) => d.length === 20);
  const promessa = (async () => {
    if (!digitos.length) return { ok: true, consultados: 0, naoLocalizados: [] };
    const pararKeepalive = iniciarKeepalive();
    let consultados = 0;
    const naoLocalizados = [];
    try {
      const config = await lerConfig();
      for (const d of digitos) {
        const p = (await ler("processos")).find((x) => x.digitos === d && x.ativo !== false);
        if (!p || p.ultimaConsulta) continue;
        try {
          const r = await consultarProcesso(p, config);
          if (r.ok) consultados++;
          if (r.ok && r.naoLocalizado) naoLocalizados.push(d);
        } catch (e) { /* fica aguardando; a repescagem e o ciclo diário tentam de novo */ }
      }
    } finally {
      pararKeepalive();
    }
    return { ok: true, consultados, naoLocalizados };
  })();
  promessa.catch(() => {});
  return promessa;
}

// ---------------------------------------------------------------------------
// Mensagens do painel e das opções (runtime.onMessage)
// ---------------------------------------------------------------------------

const CAMPOS_SECRETOS = ["token", "datajudChave", "codigoConexao"];

/** Config sem token, chave e código de conexão: o que pode ir para uma tela. */
export function configPublica(config) {
  const c = Object.assign({}, config || {});
  const tinhaToken = !!c.token;
  for (const k of CAMPOS_SECRETOS) delete c[k];
  c.temToken = tinhaToken;
  return c;
}

/** Tudo o que o painel precisa para se desenhar, em uma leitura. */
export async function estadoParaPainel() {
  const [config, oabs, processos, publicacoes, estado] = await Promise.all([
    lerConfig(), ler("oabs"), ler("processos"), ler("publicacoes"), ler("estado")
  ]);
  const publico = Object.assign({}, estado);
  delete publico.execucaoEmCurso;
  return {
    ok: true,
    configurado: config.configurado === true,
    pausado: config.pausado === true,
    config: configPublica(config),
    oabs, processos,
    publicacoes: publicacoes.slice(0, 10),
    estado: publico,
    publicacoesHoje: await publicacoesDeHoje()
  };
}

// ---------------------------------------------------------------------------
// Gravações pedidas pelas telas: o service worker é o único que escreve config e oabs, porque a
// fila de atualizar() só serializa dentro do mesmo contexto (a página e o service worker têm cada
// um a sua). A tela manda só o que mudou, e não o objeto inteiro.
// ---------------------------------------------------------------------------

/**
 * Aplica em config os campos que a tela mudou. definir: { campo: valor }; remover: [campo].
 * → { ok, config } (config sem segredos)
 */
export async function mudarConfig(definir, remover) {
  const d = definir && typeof definir === "object" ? definir : {};
  const r = Array.isArray(remover) ? remover : [];
  const novo = await atualizar("config", (c) => {
    const base = c && typeof c === "object" ? c : {};
    for (const k of Object.keys(d)) base[k] = d[k];
    for (const k of r) delete base[k];
    return base;
  });
  return { ok: true, config: configPublica(novo) };
}

function normalizarOab(oab, uf) {
  const n = soDigitos(oab).replace(/^0+(?=\d)/, "");
  const u = String(uf || "").trim().toUpperCase();
  if (!n || n.length > 7 || !/^[A-Z]{2}$/.test(u)) return null;
  return { oab: n, uf: u };
}

/** OABs ativas: o teto de 3 conta só estas, como no Telegram (contrato-conversa.md, seção 8). */
function ativas(oabs) { return oabs.filter((x) => x.ativa !== false).length; }

function erroLimiteOabs() {
  return "O limite é de " + armazem.LIMITES.oabs + " inscrições ativas. Remova ou desative uma para adicionar outra.";
}

/**
 * Muda a lista de OABs por operação (e não pela lista inteira, que poderia apagar um /addoab feito
 * enquanto a tela estava aberta). operacao: "adicionar" | "remover" | "ativar" (com ativa).
 * → { ok, erro, oabs }
 */
export async function mudarOab(operacao, oab, uf, ativa) {
  const o = normalizarOab(oab, uf);
  if (!o) return { ok: false, erro: "Confira o número da OAB (só algarismos, até 7) e a UF." };
  const mesma = (x) => soDigitos(x.oab).replace(/^0+(?=\d)/, "") === o.oab && String(x.uf).toUpperCase() === o.uf;
  let erro = "";
  const lista = await atualizar("oabs", (oabs) => {
    const i = oabs.findIndex(mesma);
    if (operacao === "adicionar") {
      if (i >= 0) { erro = "Esta OAB já está na lista."; return oabs; }
      if (ativas(oabs) >= armazem.LIMITES.oabs) { erro = erroLimiteOabs(); return oabs; }
      oabs.push({ oab: o.oab, uf: o.uf, ativa: true });
    } else if (operacao === "remover") {
      if (i >= 0) oabs.splice(i, 1);
    } else if (operacao === "ativar") {
      if (i >= 0 && ativa !== false && oabs[i].ativa === false && ativas(oabs) >= armazem.LIMITES.oabs) {
        erro = erroLimiteOabs();
        return oabs;
      }
      if (i >= 0) oabs[i].ativa = ativa !== false;
    } else {
      erro = "Pedido desconhecido.";
    }
    return oabs;
  });
  return erro ? { ok: false, erro, oabs: lista } : { ok: true, oabs: lista };
}

/** Grava a lista de OABs da conclusão do assistente (no máximo 3, todas válidas). */
export async function gravarOabs(lista) {
  const limpas = [];
  for (const x of Array.isArray(lista) ? lista : []) {
    const o = normalizarOab(x && x.oab, x && x.uf);
    if (o && !limpas.some((y) => y.oab === o.oab && y.uf === o.uf)) limpas.push({ oab: o.oab, uf: o.uf, ativa: x.ativa !== false });
  }
  const gravada = await atualizar("oabs", () => limpas.slice(0, armazem.LIMITES.oabs));
  return { ok: true, oabs: gravada };
}

/** O advogado leu o aviso do período sem consulta. */
export async function dispensarLacuna() {
  await atualizar("estado", (e) => { delete e.ultimaLacuna; return e; });
  return { ok: true };
}

/**
 * Trata uma mensagem do painel ou das opções. Formato: { tipo: "consultarAgora" | "estado" |
 * "adicionarProcesso" (cnj, apelido) | "removerProcesso" (cnj) | "instalarAlarmes" |
 * "mudarConfig" (definir, remover) | "mudarOab" (operacao, oab, uf, ativa) | "gravarOabs" (lista) |
 * "dispensarLacuna" }. Nunca lança exceção.
 */
export async function tratarMensagem(msg) {
  const m = msg || {};
  const tipo = m.tipo || m.acao || m.type;
  try {
    switch (tipo) {
      case "consultarAgora": return await consultarAgora();
      case "estado": return await estadoParaPainel();
      case "adicionarProcesso": return await adicionarProcesso(m.cnj || m.digitos || m.numero, m.apelido);
      case "removerProcesso": return await removerProcesso(m.cnj || m.digitos || m.numero);
      case "instalarAlarmes": return await instalarAlarmes();
      case "mudarConfig": return await mudarConfig(m.definir, m.remover);
      case "mudarOab": return await mudarOab(m.operacao, m.oab, m.uf, m.ativa);
      case "gravarOabs": return await gravarOabs(m.lista);
      case "dispensarLacuna": return await dispensarLacuna();
      default: return { ok: false, erro: "Pedido desconhecido." };
    }
  } catch (e) {
    return { ok: false, erro: msgErro(e) };
  }
}
