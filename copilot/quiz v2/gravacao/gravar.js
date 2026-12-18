// Abre o quiz em layout de vídeo no Microsoft Edge (voz PT-BR do Edge) e grava em MP4 vertical 1080x1920.
// Os vídeos são salvos na pasta Vídeos do Windows (fora do repositório Git).
// Uso direto: node gravar.js [--tema "Astronomia"] [--tempo 20]
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync, spawn } = require("child_process");
const { chromium } = require("playwright-core");
const ffmpeg = require("ffmpeg-static");

const PASTA_QUIZ = path.resolve(__dirname, "..");
const PASTA_BACKGROUND = path.join(PASTA_QUIZ, "background");
const ARQ_PERGUNTAS = path.join(PASTA_QUIZ, "perguntas.json");
const ARQ_ULTIMO_FUNDO = path.join(os.tmpdir(), "quiz-ultimo-fundo.txt");
const EXTENSOES_IMAGEM = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
const PORTA = 8123;
const PORTA_CDP = 9333;

const EDGE = [
  path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
].find(fs.existsSync);

const PERFIL_EDGE = path.join(os.tmpdir(), "quiz-gravacao-perfil-edge");
const FONTE_CAPTURA_AUDIO = path.join(__dirname, "captura-audio.cs");
const EXE_CAPTURA_AUDIO = path.join(os.tmpdir(), "quiz-captura-audio.exe");
const CSC = [
  path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
  path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
].find(fs.existsSync);

function obterPastaVideosWindows() {
  if (process.platform === "win32") {
    try {
      const saida = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-Command", "[Environment]::GetFolderPath('MyVideos')"],
        { encoding: "utf8", windowsHide: true }
      ).trim();
      if (saida) return path.join(saida, "Quiz");
    } catch {
      // Fallback abaixo caso o PowerShell não responda
    }
  }
  return path.join(os.homedir(), "Videos", "Quiz");
}

const PASTA_VIDEOS = obterPastaVideosWindows();

const tipos = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function listarImagensFundo() {
  if (!fs.existsSync(PASTA_BACKGROUND)) return [];
  return fs
    .readdirSync(PASTA_BACKGROUND, { withFileTypes: true })
    .filter(e => e.isFile() && EXTENSOES_IMAGEM.has(path.extname(e.name).toLowerCase()))
    .map(e => e.name)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

function escolherImagemFundoAleatoria() {
  const imagens = listarImagensFundo();
  if (!imagens.length) return { arquivo: "", total: 0 };

  let ultima = "";
  if (fs.existsSync(ARQ_ULTIMO_FUNDO)) {
    ultima = fs.readFileSync(ARQ_ULTIMO_FUNDO, "utf8").trim();
  }

  const candidatas = imagens.length > 1 ? imagens.filter(nome => nome !== ultima) : imagens;
  const escolhida = candidatas[Math.floor(Math.random() * candidatas.length)];
  try {
    fs.writeFileSync(ARQ_ULTIMO_FUNDO, escolhida, "utf8");
  } catch {
    // Ignora falha ao gravar histórico temporário
  }
  return { arquivo: escolhida, total: imagens.length };
}

function compilarCapturaAudio() {
  if (fs.existsSync(EXE_CAPTURA_AUDIO) && fs.statSync(EXE_CAPTURA_AUDIO).mtimeMs >= fs.statSync(FONTE_CAPTURA_AUDIO).mtimeMs) {
    return EXE_CAPTURA_AUDIO;
  }
  if (!CSC) throw new Error("compilador C# do .NET Framework (csc.exe) não encontrado.");
  execFileSync(CSC, ["-nologo", `-out:${EXE_CAPTURA_AUDIO}`, FONTE_CAPTURA_AUDIO], { windowsHide: true });
  return EXE_CAPTURA_AUDIO;
}

// Grava o som do alto-falante padrão (WASAPI loopback) e resolve quando a captura começou, com o horário de início.
function iniciarCapturaAudio(arquivoWav) {
  const proc = spawn(compilarCapturaAudio(), [arquivoWav], { windowsHide: true });
  let erro = "";
  proc.stderr.on("data", d => { erro += d; });
  const terminou = new Promise(resolve => proc.once("close", resolve));
  return new Promise((resolve, reject) => {
    proc.once("error", reject);
    proc.once("close", codigo => reject(new Error(erro.trim() || `captura de áudio encerrou (código ${codigo}).`)));
    proc.stdout.on("data", d => {
      const m = /INICIO (\d+)/.exec(String(d));
      if (m) {
        resolve({
          inicio: Number(m[1]),
          parar: () => {
            proc.stdin.end();
            return terminou;
          },
        });
      }
    });
  });
}

function iniciarServidor() {
  const servidor = http.createServer((req, res) => {
    const urlLimpa = decodeURIComponent(req.url.split("?")[0]);
    if (urlLimpa === "/api/fundos") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify(listarImagensFundo()));
    }
    const rel = urlLimpa.replace(/^\/$/, "/index.html");
    const arq = path.join(PASTA_QUIZ, rel);
    if (!arq.startsWith(PASTA_QUIZ) || !fs.existsSync(arq) || fs.statSync(arq).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": tipos[path.extname(arq).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(arq).pipe(res);
  });
  return new Promise((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(PORTA, "127.0.0.1", () => resolve(servidor));
  });
}

async function gravar({ tema = "", tempo = 20 } = {}) {
  if (!EDGE) {
    throw new Error("Microsoft Edge não encontrado nesta máquina.");
  }
  if (!fs.existsSync(ARQ_PERGUNTAS)) {
    throw new Error(`Arquivo não encontrado: ${ARQ_PERGUNTAS}`);
  }

  const pastaTemp = fs.mkdtempSync(path.join(os.tmpdir(), "quiz-video-"));
  const servidor = await iniciarServidor();
  let edge;
  let browser;
  let context;
  let captura;

  try {
    // O Edge é aberto diretamente (não pelo launch do Playwright): com flags de automação
    // as vozes online do Edge, como a Francisca, não aparecem.
    edge = spawn(
      EDGE,
      [
        `--remote-debugging-port=${PORTA_CDP}`,
        `--user-data-dir=${PERFIL_EDGE}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=600,1040",
        "about:blank",
      ],
      { stdio: "ignore" }
    );

    for (let i = 0; i < 40 && !browser; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORTA_CDP}`);
      } catch {
        await new Promise(r => setTimeout(r, 500));
      }
    }
    if (!browser) throw new Error("Não foi possível conectar ao Microsoft Edge.");

    // 540x960 com deviceScaleFactor 2 gera quadros exatamente em 1080x1920 (9:16).
    context = await browser.newContext({
      viewport: { width: 540, height: 960 },
      deviceScaleFactor: 2,
    });

    const page = await context.newPage();
    const { arquivo: fundoEscolhido, total: totalFundos } = escolherImagemFundoAleatoria();
    const query = new URLSearchParams({ auto: "0", tempo: String(tempo) });
    if (tema) query.set("tema", tema);
    if (fundoEscolhido) query.set("fundo", `background/${encodeURIComponent(fundoEscolhido)}`);

    console.log(
      fundoEscolhido
        ? `Imagem de fundo: background/${fundoEscolhido} (${totalFundos} ${totalFundos === 1 ? "disponível" : "disponíveis"})`
        : "Imagem de fundo: padrão do CSS (adicione imagens na pasta background/)"
    );

    await page.goto(`http://127.0.0.1:${PORTA}/?${query.toString()}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500); // aguarda o Edge carregar as vozes PT-BR
    const voz = await page.evaluate(() => {
      if (window.__selecionarMelhorVoz) window.__selecionarMelhorVoz();
      return window.__vozAtual || "";
    });
    console.log("Voz selecionada:", voz || "(padrão do Edge)");

    const arquivoAudio = path.join(pastaTemp, "audio.wav");
    try {
      captura = await iniciarCapturaAudio(arquivoAudio);
    } catch (e) {
      console.warn("Aviso: o vídeo será gravado sem som. Falha na captura de áudio:", e.message || e);
    }

    const cdp = await context.newCDPSession(page);
    const quadros = [];
    cdp.on("Page.screencastFrame", f => {
      fs.writeFileSync(path.join(pastaTemp, `q${quadros.length}.jpg`), Buffer.from(f.data, "base64"));
      // Horário em que o quadro foi desenhado (não o da chegada), para casar com o áudio.
      quadros.push(f.metadata.timestamp ? f.metadata.timestamp * 1000 : Date.now());
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });

    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 95,
      maxWidth: 1080,
      maxHeight: 1920,
    });

    console.log("Gravando... aguarde o término do quiz.");
    await page.evaluate(() => window.__iniciarQuiz());

    await page.waitForFunction(() => window.__quizFinalizado === true, null, {
      timeout: 600000,
      polling: 500,
    });
    await page.waitForTimeout(800);
    await cdp.send("Page.stopScreencast");
    const fim = Date.now();
    if (captura) {
      await captura.parar();
    }

    if (!quadros.length) {
      throw new Error("Nenhum quadro foi capturado durante a gravação.");
    }

    fs.mkdirSync(PASTA_VIDEOS, { recursive: true });
    const nome = (tema || "quiz")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase() || "quiz";
    const data = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
    const saida = path.join(PASTA_VIDEOS, `quiz-${nome}-${data}.mp4`);

    // O screencast só envia quadro quando a tela muda: cada quadro dura até a chegada do próximo.
    // A duração sai da diferença entre tempos acumulados arredondados: assim o vídeo não se adianta nem atrasa em relação ao áudio.
    const lista = quadros.map((t, i) => {
      const dur = Math.round((quadros[i + 1] || fim) - quadros[0]) - Math.round(t - quadros[0]);
      return `file 'q${i}.jpg'\nduration ${(Math.max(1, dur) / 1000).toFixed(3)}`;
    });
    lista.push(`file 'q${quadros.length - 1}.jpg'`);
    fs.writeFileSync(path.join(pastaTemp, "quadros.txt"), lista.join("\n"));

    // O áudio começa antes do primeiro quadro: o deslocamento alinha os dois no tempo.
    const entradaAudio = [];
    const saidaAudio = [];
    if (captura) {
      const deslocamento = (quadros[0] - captura.inicio) / 1000;
      entradaAudio.push(...(deslocamento >= 0 ? ["-ss", deslocamento.toFixed(3)] : ["-itsoffset", (-deslocamento).toFixed(3)]));
      entradaAudio.push("-i", arquivoAudio);
      saidaAudio.push("-map", "0:v", "-map", "1:a", "-c:a", "aac", "-b:a", "192k", "-shortest");
    }

    execFileSync(ffmpeg, [
      "-y",
      "-loglevel", "error",
      "-f", "concat",
      "-safe", "0",
      "-i", path.join(pastaTemp, "quadros.txt"),
      ...entradaAudio,
      "-vf", "scale=1080:1920,setsar=1,fps=30",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-crf", "18",
      ...saidaAudio,
      "-movflags", "+faststart",
      saida,
    ]);

    console.log(`\nVídeo salvo na pasta Vídeos do Windows:\n${saida}`);
    return saida;
  } finally {
    if (captura) await captura.parar();
    if (context) await context.close().catch(() => {});
    if (browser) {
      await browser
        .newBrowserCDPSession()
        .then(s => s.send("Browser.close"))
        .catch(() => {});
    }
    if (edge && !edge.killed) edge.kill();
    servidor.close();
    fs.rmSync(pastaTemp, { recursive: true, force: true });
  }
}

function lerArgs(argv) {
  const opcoes = { tema: "", tempo: 20 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--tema" && argv[i + 1]) opcoes.tema = argv[++i];
    else if (argv[i] === "--tempo" && argv[i + 1]) opcoes.tempo = Math.max(3, Number(argv[++i]) || 20);
  }
  return opcoes;
}

if (require.main === module) {
  const opcoes = lerArgs(process.argv.slice(2));
  gravar(opcoes).catch(e => {
    console.error("Erro ao gravar vídeo:", e.message || e);
    process.exit(1);
  });
}

module.exports = { gravar, listarImagensFundo, escolherImagemFundoAleatoria, PASTA_VIDEOS, PASTA_BACKGROUND, ARQ_PERGUNTAS, PASTA_QUIZ };
