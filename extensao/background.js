// Service worker do Robô DJEN (type module). Só listeners e despacho: a lógica está em lib/.
// Os listeners são registrados de forma síncrona, no carregamento, como exige o Manifest V3.
import { instalarAlarmes, agendarRecuperacao, garantirAlarmes, despachar, tratarMensagem } from "./lib/rotinas.js";
import { abrirDaNotificacao } from "./lib/notificar.js";
import { garantirMenuContexto, tratarCliqueContexto, tratarBotaoNotificacao } from "./lib/contexto.js";

chrome.runtime.onInstalled.addListener((detalhes) => {
  const instalar = async () => {
    garantirMenuContexto(true);
    await instalarAlarmes();
    if (detalhes && detalhes.reason === "install") await chrome.runtime.openOptionsPage();
  };
  return instalar().catch(() => {});
});

// Os ouvintes devolvem a promessa (o navegador ignora o valor; os testes esperam por ela).
chrome.runtime.onStartup.addListener(() => {
  garantirMenuContexto(false);
  return agendarRecuperacao().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarme) => despachar(alarme.name).catch(() => {}));

chrome.notifications.onClicked.addListener((id) => abrirDaNotificacao(id).catch(() => {}));

// Botão "Parar de acompanhar" das notificações do menu de contexto.
if (chrome.notifications.onButtonClicked) {
  chrome.notifications.onButtonClicked.addListener((id, indice) => tratarBotaoNotificacao(id, indice).catch(() => {}));
}

// Item "Acompanhar no Robô DJEN" sobre texto selecionado.
if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener((info) => tratarCliqueContexto(info).catch(() => {}));
}

chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
  // Só aceita pedidos das telas da própria extensão.
  if (remetente && remetente.id && remetente.id !== chrome.runtime.id) return false;
  tratarMensagem(msg).then(responder, (e) => responder({ ok: false, erro: (e && e.message) || String(e) }));
  return true; // resposta assíncrona
});

// Se o navegador perdeu algum alarme (atualização da extensão, por exemplo), recria só o que falta.
garantirAlarmes().catch(() => {});
// O item do menu de contexto, se tiver faltado (o erro de item repetido é ignorado).
garantirMenuContexto(false);
