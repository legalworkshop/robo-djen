// compat.test.js: confere que os arquivos de extensao/ carregam juntos e respeitam as regras da loja.
//
// 1. Todo import relativo aponta para um arquivo que existe e para nomes que ele exporta
//    (import nomeado, import de namespace usado como X.nome e import dinâmico).
// 2. As mensagens que as telas mandam ao service worker têm tratamento em rotinas.tratarMensagem.
// 3. manifest.json válido, só com as permissões do contrato, e todo arquivo citado existe.
// 4. Nada de eval, new Function, http://, CDN, analytics nem script inline nos HTML.
// 5. Nenhum texto tem travessão ou emoji.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { instalarChromeFalso } from "./simulacoes.js";

instalarChromeFalso();

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = path.join(RAIZ, "extensao");

function* andar(pasta) {
  for (const nome of readdirSync(pasta)) {
    const p = path.join(pasta, nome);
    if (statSync(p).isDirectory()) yield* andar(p);
    else yield p;
  }
}

const todos = [...andar(EXT)];
const rel = (p) => path.relative(EXT, p).split(path.sep).join("/");
const textos = todos.filter((p) => /\.(js|html|css|json)$/.test(p));
const scripts = todos.filter((p) => p.endsWith(".js"));
const ler = (p) => readFileSync(p, "utf8");

// ---------------------------------------------------------------------------
// Tira comentários e conteúdo de strings e de expressões regulares (mantém ${...} dos templates)
// ---------------------------------------------------------------------------

const ANTES_DE_REGEX = /[(,=:[!&|?{};+\-*%<>~^]$/;

function soCodigo(fonte) {
  let saida = "";
  let i = 0;
  const pilha = []; // "t" = dentro de template; número = profundidade de chaves no ${...}
  let chaves = 0;
  const ultimoSignificativo = () => {
    const t = saida.replace(/\s+$/, "");
    if (/(^|[^\w$])(return|typeof|case|in|of|void|delete|throw|new)$/.test(t)) return "(";
    return t.slice(-1);
  };
  while (i < fonte.length) {
    const c = fonte[i];
    const n = fonte[i + 1];
    if (c === "/" && n === "/") { while (i < fonte.length && fonte[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < fonte.length && !(fonte[i] === "*" && fonte[i + 1] === "/")) { if (fonte[i] === "\n") saida += "\n"; i++; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < fonte.length && fonte[i] !== c) { if (fonte[i] === "\\") i++; i++; }
      i++;
      saida += c + c;
      continue;
    }
    if (c === "`" || (c === "}" && pilha.length && chaves === 0)) {
      // Início de template, ou volta ao template depois de um ${...}.
      if (c === "}") { chaves = pilha.pop(); }
      i++;
      let fechou = false;
      while (i < fonte.length) {
        if (fonte[i] === "\\") { i += 2; continue; }
        if (fonte[i] === "`") { i++; fechou = true; break; }
        if (fonte[i] === "$" && fonte[i + 1] === "{") { i += 2; pilha.push(chaves); chaves = 0; break; }
        if (fonte[i] === "\n") saida += "\n";
        i++;
      }
      saida += fechou ? "``" : " ";
      continue;
    }
    if (c === "/" && (ANTES_DE_REGEX.test(ultimoSignificativo()) || ultimoSignificativo() === "")) {
      i++;
      let classe = false;
      while (i < fonte.length) {
        const x = fonte[i];
        if (x === "\\") { i += 2; continue; }
        if (x === "[") classe = true;
        else if (x === "]") classe = false;
        else if (x === "/" && !classe) break;
        else if (x === "\n") break;
        i++;
      }
      i++;
      while (/[a-z]/i.test(fonte[i] || "")) i++;
      saida += "/./";
      continue;
    }
    if (c === "{") chaves++;
    if (c === "}") chaves--;
    saida += c;
    i++;
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

/** Lê os imports de um arquivo: [{ alvo, nomes: [..], namespace: "X"|null, linha }]. */
function importsDe(arquivo) {
  const fonte = ler(arquivo);
  const saida = [];
  const reEstatico = /^\s*import\s+([\s\S]*?)\s+from\s+["'](\.{1,2}\/[^"']+)["']/gm;
  let m;
  while ((m = reEstatico.exec(fonte)) !== null) {
    const clausula = m[1].trim();
    const item = { alvo: m[2], nomes: [], namespace: null };
    const ns = /\*\s+as\s+([\w$]+)/.exec(clausula);
    if (ns) item.namespace = ns[1];
    const chaves = /\{([\s\S]*?)\}/.exec(clausula);
    if (chaves) {
      for (const parte of chaves[1].split(",")) {
        const nome = parte.trim().split(/\s+as\s+/)[0].trim();
        if (nome) item.nomes.push(nome);
      }
    }
    const padrao = /^([\w$]+)\s*(,|$)/.exec(clausula);
    if (padrao) item.nomes.push("default");
    saida.push(item);
  }
  // import("./x.js") dinâmico: (await import("./x.js")).nome  ou  const X = await import("./x.js")
  const reDinNome = /\(\s*await\s+import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)\s*\)\s*\.\s*([\w$]+)/g;
  while ((m = reDinNome.exec(fonte)) !== null) saida.push({ alvo: m[1], nomes: [m[2]], namespace: null });
  const reDinVar = /(?:const|let|var)\s+([\w$]+)\s*=\s*await\s+import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
  while ((m = reDinVar.exec(fonte)) !== null) saida.push({ alvo: m[2], nomes: [], namespace: m[1] });
  const reDinQualquer = /import\(\s*["']([^"']+)["']\s*\)/g;
  while ((m = reDinQualquer.exec(fonte)) !== null) {
    if (!saida.some((s) => s.alvo === m[1])) saida.push({ alvo: m[1], nomes: [], namespace: null });
  }
  return saida;
}

/** Nomes usados como X.nome no código (sem comentários nem strings) e em const { a, b } = X. */
function usosDoNamespace(codigo, ns) {
  const nomes = new Set();
  const esc = ns.replace(/\$/g, "\\$");
  const rePonto = new RegExp("(^|[^\\w$.])" + esc + "\\s*\\.\\s*([\\w$]+)", "g");
  let m;
  while ((m = rePonto.exec(codigo)) !== null) nomes.add(m[2]);
  const reDestr = new RegExp("\\{([^{}]*)\\}\\s*=\\s*" + esc + "\\b(?!\\s*[.(\\[])", "g");
  while ((m = reDestr.exec(codigo)) !== null) {
    for (const parte of m[1].split(",")) {
      const nome = parte.trim().split(/\s*:\s*/)[0].trim();
      if (nome) nomes.add(nome);
    }
  }
  return nomes;
}

const exportsCache = new Map();
async function exportsDe(caminho) {
  if (!exportsCache.has(caminho)) {
    const mod = await import(pathToFileURL(caminho).href);
    exportsCache.set(caminho, new Set(Object.keys(mod)));
  }
  return exportsCache.get(caminho);
}

test("compat: o código sem comentários nem strings preserva o que é código", () => {
  const c = soCodigo('const a = "x.y"; // b.c\nconst r = /"/g; const t = `${T.dataBr(x)} e ${"z"}`; /* d.e */ armazem.ler(1);');
  assert.ok(c.includes("T.dataBr"));
  assert.ok(c.includes("armazem.ler"));
  assert.ok(!c.includes("b.c") && !c.includes("d.e") && !c.includes("x.y"));
});

test("compat: todo import relativo de extensao/ aponta para arquivo existente e nome exportado", async () => {
  const problemas = [];
  for (const arquivo of scripts) {
    const codigo = soCodigo(ler(arquivo));
    for (const imp of importsDe(arquivo)) {
      if (!imp.alvo.startsWith(".")) { problemas.push(rel(arquivo) + ": import não relativo " + imp.alvo); continue; }
      const alvo = path.resolve(path.dirname(arquivo), imp.alvo);
      if (!alvo.startsWith(EXT + path.sep)) { problemas.push(rel(arquivo) + ": import fora de extensao/ " + imp.alvo); continue; }
      if (!existsSync(alvo)) { problemas.push(rel(arquivo) + ": arquivo inexistente " + imp.alvo); continue; }
      let exp;
      try { exp = await exportsDe(alvo); } catch (e) { problemas.push(rel(alvo) + " não carrega: " + e.message); continue; }
      for (const nome of imp.nomes) if (!exp.has(nome)) problemas.push(rel(arquivo) + ": " + imp.alvo + " não exporta " + nome);
      if (imp.namespace) {
        for (const nome of usosDoNamespace(codigo, imp.namespace)) {
          if (!exp.has(nome)) problemas.push(rel(arquivo) + ": " + imp.namespace + "." + nome + " não existe em " + imp.alvo);
        }
      }
    }
  }
  assert.deepEqual(problemas, []);
});

test("compat: todo módulo de lib/ e telas-util.js carrega com o chrome falso; background.js registra os ouvintes", async () => {
  const chromeFalso = instalarChromeFalso();
  const carregaveis = scripts.filter((p) => rel(p).startsWith("lib/") || rel(p) === "telas-util.js");
  assert.ok(carregaveis.length >= 10);
  for (const p of carregaveis) await import(pathToFileURL(p).href);
  await import(pathToFileURL(path.join(EXT, "background.js")).href);
  assert.equal(chromeFalso.ouvintes.alarme.length, 1, "alarms.onAlarm");
  assert.equal(chromeFalso.ouvintes.aoIniciar.length, 1, "runtime.onStartup");
  assert.equal(chromeFalso.ouvintes.aoInstalar.length, 1, "runtime.onInstalled");
  assert.equal(chromeFalso.ouvintes.notificacaoClicada.length, 1, "notifications.onClicked");
  assert.equal(chromeFalso.ouvintes.mensagem.length, 1, "runtime.onMessage");
});

test("compat: só util.js chama fetch e só armazem, rotinas, notificar, contexto e background tocam em chrome.*", () => {
  const problemas = [];
  // contexto.js cria o item do menu de contexto e limpa as notificações dele (contrato-conversa.md, seção 8).
  const comChrome = new Set(["lib/armazem.js", "lib/rotinas.js", "lib/notificar.js", "lib/contexto.js", "background.js", "opcoes.js", "painel.js", "historico.js"]);
  for (const p of scripts) {
    const codigo = soCodigo(ler(p));
    if (/(^|[^.\w$])fetch\s*\(/m.test(codigo) && rel(p) !== "lib/util.js") problemas.push(rel(p) + " chama fetch direto");
    if (/\bchrome\s*\./.test(codigo) && !comChrome.has(rel(p))) problemas.push(rel(p) + " usa chrome.*");
    if (/new\s+Date\s*\(\s*\)/.test(codigo) && rel(p) !== "lib/util.js") problemas.push(rel(p) + " lê o relógio sem agora()");
  }
  assert.deepEqual(problemas, []);
});

test("compat: toda mensagem que as telas mandam ao service worker tem tratamento em tratarMensagem", async () => {
  const rotinas = await import(pathToFileURL(path.join(EXT, "lib", "rotinas.js")).href);
  const tipos = new Set();
  for (const nome of ["opcoes.js", "painel.js", "historico.js"]) {
    const fonte = ler(path.join(EXT, nome));
    for (const m of fonte.matchAll(/(?:enviarAoRobo|sendMessage)\(\s*\{\s*tipo:\s*['"]([\w]+)['"]/g)) tipos.add(m[1]);
    // As telas só falam pelo campo "tipo".
    assert.ok(!/sendMessage\(\s*\{\s*(acao|type)\s*:/.test(fonte), nome + " usa campo diferente de tipo");
  }
  assert.ok(tipos.size >= 3, "esperava consultarAgora, adicionarProcesso e instalarAlarmes: " + [...tipos].join(", "));
  instalarChromeFalso();
  for (const tipo of tipos) {
    const r = await rotinas.tratarMensagem({ tipo });
    assert.notEqual(r && r.erro, "Pedido desconhecido.", "tipo sem tratamento: " + tipo);
  }
  const desconhecido = await rotinas.tratarMensagem({ tipo: "naoExiste" });
  assert.equal(desconhecido.ok, false);
});

// ---------------------------------------------------------------------------
// manifest.json
// ---------------------------------------------------------------------------

function larguraPng(arquivo) {
  const b = readFileSync(arquivo);
  assert.equal(b.toString("latin1", 1, 4), "PNG", rel(arquivo) + " não é PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test("compat: manifest.json válido, só com as permissões do contrato, e todo arquivo citado existe", async () => {
  const man = JSON.parse(ler(path.join(EXT, "manifest.json")));
  assert.equal(man.manifest_version, 3);
  assert.equal(man.name, "Robô DJEN");
  assert.match(man.version, /^\d+\.\d+\.\d+$/);
  const mensagens = await import(pathToFileURL(path.join(EXT, "lib", "mensagens.js")).href);
  assert.equal(man.version, mensagens.VERSAO, "versão do manifest e de mensagens.VERSAO");
  assert.ok(man.description && man.description.length <= 132, "descrição até 132 caracteres");
  assert.equal(man.minimum_chrome_version, "120"); // chrome.alarms de 30 s
  // contextMenus (contrato-conversa.md, seção 8) não dá acesso a site nenhum.
  assert.deepEqual([...man.permissions].sort(), ["alarms", "contextMenus", "notifications", "storage"]);
  assert.deepEqual([...man.host_permissions].sort(), [
    "https://api-publica.datajud.cnj.jus.br/*",
    "https://api.telegram.org/*",
    "https://comunicaapi.pje.jus.br/*",
    "https://datajud-wiki.cnj.jus.br/*"
  ]);
  for (const proibida of ["optional_permissions", "optional_host_permissions", "content_scripts", "web_accessible_resources", "externally_connectable", "update_url"]) {
    assert.equal(man[proibida], undefined, "manifest não deve ter " + proibida);
  }
  if (man.content_security_policy) assert.ok(!/unsafe-eval|https?:/.test(JSON.stringify(man.content_security_policy)), "CSP afrouxada");
  assert.deepEqual(man.background, { service_worker: "background.js", type: "module" });
  assert.equal(man.options_ui.page, "opcoes.html");
  assert.equal(man.options_ui.open_in_tab, true);
  assert.equal(man.action.default_popup, "painel.html");

  const citados = [man.background.service_worker, man.options_ui.page, man.action.default_popup];
  const icones = Object.assign({}, man.icons, man.action.default_icon || {});
  for (const k of ["16", "32", "48", "128"]) assert.ok(man.icons[k], "ícone de " + k + " px");
  for (const [tam, arq] of Object.entries(icones)) {
    citados.push(arq);
    const p = path.join(EXT, arq);
    assert.ok(existsSync(p), "ícone inexistente: " + arq);
    assert.deepEqual(larguraPng(p), [Number(tam), Number(tam)], arq + " com tamanho diferente do declarado");
  }
  for (const arq of citados) assert.ok(existsSync(path.join(EXT, arq)), "arquivo citado não existe: " + arq);

  // O ícone que notificar.js usa nas notificações também precisa existir.
  const notificar = await import(pathToFileURL(path.join(EXT, "lib", "notificar.js")).href);
  assert.ok(existsSync(path.join(EXT, notificar.ICONE_NOTIFICACAO)));
});

test("compat: os HTML só carregam arquivos locais que existem, sem script inline nem atributo on*", () => {
  for (const p of todos.filter((x) => x.endsWith(".html"))) {
    const html = ler(p);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const src = /\bsrc\s*=\s*["']([^"']+)["']/.exec(m[1]);
      assert.ok(src, rel(p) + ": script sem src (inline)");
      assert.equal(m[2].trim(), "", rel(p) + ": script com conteúdo inline");
      assert.ok(!/^[a-z]+:|^\/\//i.test(src[1]), rel(p) + ": script remoto " + src[1]);
      assert.ok(existsSync(path.resolve(path.dirname(p), src[1])), rel(p) + ": script inexistente " + src[1]);
    }
    for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
      const href = /\bhref\s*=\s*["']([^"']+)["']/.exec(m[1]);
      if (!href) continue;
      assert.ok(!/^[a-z]+:|^\/\//i.test(href[1]), rel(p) + ": recurso remoto " + href[1]);
      assert.ok(existsSync(path.resolve(path.dirname(p), href[1])), rel(p) + ": recurso inexistente " + href[1]);
    }
    for (const m of html.matchAll(/<(img|iframe|embed|object|source|audio|video)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
      assert.ok(!/^[a-z]+:|^\/\//i.test(m[2]), rel(p) + ": recurso remoto " + m[2]);
    }
    assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), rel(p) + ": atributo on* (script inline)");
    assert.ok(!/javascript:/i.test(html), rel(p) + ": link javascript:");
    // Todo link externo abre em aba nova sem acesso à página de origem.
    for (const m of html.matchAll(/<a\b([^>]*\bhref\s*=\s*["']https:[^"']*["'][^>]*)>/gi)) {
      assert.match(m[1], /rel\s*=\s*["'][^"']*noopener/, rel(p) + ": link externo sem rel=noopener");
    }
  }
});

test("compat: nenhum arquivo usa eval, new Function, http://, CDN, analytics ou código remoto", () => {
  const proibidos = [
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\b/, "new Function"],
    [/\bFunction\s*\(\s*["'`]/, "Function(texto)"],
    [/\bset(Timeout|Interval)\s*\(\s*["'`]/, "setTimeout com texto"],
    [/http:\/\//i, "http://"],
    [/\bimportScripts\s*\(/, "importScripts"],
    [/document\.write/, "document.write"],
    [/\b(cdn|unpkg|jsdelivr|cdnjs|googleapis|gstatic|bootstrapcdn|fontawesome)\b/i, "CDN"],
    [/google-analytics|googletagmanager|gtag\s*\(|\bga\s*\(\s*["']|analytics|mixpanel|segment\.io|sentry|hotjar|plausible/i, "analytics"],
    [/@import\s+url\(\s*["']?https?:/i, "CSS remoto"],
    [/url\(\s*["']?https?:/i, "recurso remoto no CSS"]
  ];
  const problemas = [];
  for (const p of textos) {
    ler(p).split("\n").forEach((linha, i) => {
      for (const [re, nome] of proibidos) if (re.test(linha)) problemas.push(rel(p) + ":" + (i + 1) + " " + nome);
    });
  }
  assert.deepEqual(problemas, []);
});

test("compat: todo endereço https:// do código é de host com permissão ou é link para o advogado abrir", () => {
  const permitidos = new Set(["comunicaapi.pje.jus.br", "api-publica.datajud.cnj.jus.br", "datajud-wiki.cnj.jus.br", "api.telegram.org"]);
  const soLink = new Set(["github.com", "t.me", "comunica.pje.jus.br", "www.cnj.jus.br", "core.telegram.org", "telegram.org"]);
  const problemas = [];
  for (const p of textos) {
    for (const m of ler(p).matchAll(/https:\/\/([a-z0-9.-]+)/gi)) {
      const host = m[1].toLowerCase();
      if (!permitidos.has(host) && !soLink.has(host)) problemas.push(rel(p) + ": " + host);
    }
  }
  assert.deepEqual(problemas, []);
});

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

test("compat: nenhum arquivo de extensao/ tem travessão ou emoji", () => {
  const problemas = [];
  const emoji = /\p{Extended_Pictographic}|\uFE0F/u;
  for (const p of textos) {
    ler(p).split("\n").forEach((linha, i) => {
      if (/[\u2014\u2013]/.test(linha)) problemas.push(rel(p) + ":" + (i + 1) + " travessão");
      if (emoji.test(linha)) problemas.push(rel(p) + ":" + (i + 1) + " emoji");
    });
  }
  assert.deepEqual(problemas, []);
});

test("compat: os textos que o advogado lê não prometem cobertura total nem evitar perda de prazo", () => {
  const problemas = [];
  for (const p of textos) {
    const t = ler(p);
    for (const re of [/não perca (o |nenhum )?prazo/i, /nunca mais perca/i, /todas as (suas )?intima[çc][õo]es/i, /cobertura (total|completa)/i, /garant(e|imos) que/i]) {
      if (re.test(t)) problemas.push(rel(p) + ": " + re);
    }
  }
  assert.deepEqual(problemas, []);
});

test("compat: nada de import() dinâmico no service worker (lib/ e background.js), onde o Chrome o proíbe", () => {
  // No service worker, import() lança "import() is disallowed on ServiceWorkerGlobalScope", mesmo com
  // type module. Nos testes (Node) ele funciona, por isso a regra é conferida no código.
  const doServiceWorker = scripts.filter((p) => rel(p) === "background.js" || rel(p).startsWith("lib/"));
  const problemas = [];
  for (const p of doServiceWorker) {
    soCodigo(ler(p)).split("\n").forEach((linha, i) => {
      if (/(^|[^\w$.])import\s*\(/.test(linha)) problemas.push(rel(p) + ":" + (i + 1));
    });
  }
  assert.ok(doServiceWorker.length >= 10, "arquivos conferidos: " + doServiceWorker.length);
  assert.deepEqual(problemas, []);
});
