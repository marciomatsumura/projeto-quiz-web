// Gera perguntas (banco-perguntas.json com controle de campo "gerado": "S"/"N",
// IA via GEMINI_API_KEY/OPENAI_API_KEY ou modo manual), substitui o perguntas.json
// existente (incluindo a categoria de cada pergunta) e executa a gravação na pasta Vídeos do Windows.
//
// Exemplos de uso:
//   node gerar-e-gravar.js
//   node gerar-e-gravar.js --tema "Astronomia" --quantidade 3 --tempo 20
//   node gerar-e-gravar.js --aleatorio
//   node gerar-e-gravar.js --manter
//   node gerar-e-gravar.js --tema "Geografia" --so-gerar
//   node gerar-e-gravar.js --resetar-gerados
//   node gerar-e-gravar.js --resetar-gerados --tema "Astronomia"
const fs = require("fs");
const path = require("path");
const readline = require("readline/promises");
const { carregarBanco, salvarBanco, contarStatus, normalizarFlagGerado } = require("./banco-perguntas");
const { gravar, listarImagensFundo, ARQ_PERGUNTAS, PASTA_VIDEOS, PASTA_BACKGROUND } = require("./gravar");

function carregarEnvLocal() {
  const arqEnv = path.join(__dirname, ".env");
  if (!fs.existsSync(arqEnv)) return;
  const linhas = fs.readFileSync(arqEnv, "utf8").split(/\r?\n/);
  for (const linha of linhas) {
    const limpa = linha.trim();
    if (!limpa || limpa.startsWith("#")) continue;
    const idx = limpa.indexOf("=");
    if (idx === -1) continue;
    const chave = limpa.slice(0, idx).trim();
    const valor = limpa.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    if (chave && !process.env[chave]) {
      process.env[chave] = valor;
    }
  }
}

function embaralhar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function normalizarTexto(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function buscarTemaNoBanco(banco, tema) {
  const alvo = normalizarTexto(tema);
  if (!alvo) return null;
  const temas = Object.keys(banco);
  return (
    temas.find(t => normalizarTexto(t) === alvo) ||
    temas.find(t => normalizarTexto(t).includes(alvo) || alvo.includes(normalizarTexto(t))) ||
    null
  );
}

function validarPerguntas(lista, categoriaPadrao = "") {
  if (!Array.isArray(lista) || !lista.length) {
    throw new Error("A lista de perguntas está vazia ou inválida.");
  }
  return lista.map((item, i) => {
    const pergunta = String(item?.pergunta || "").trim();
    const opcoes = Array.isArray(item?.opcoes)
      ? item.opcoes.map(o => String(o).trim()).filter(Boolean)
      : [];
    const resposta = String(item?.resposta || "").trim();
    const categoria = String(item?.categoria || categoriaPadrao || "").trim();

    if (!pergunta) throw new Error(`Pergunta ${i + 1} sem enunciado.`);
    if (opcoes.length !== 4) throw new Error(`Pergunta ${i + 1} precisa ter exatamente 4 opções.`);
    if (!opcoes.includes(resposta)) {
      throw new Error(`A resposta da pergunta ${i + 1} não corresponde a nenhuma das opções.`);
    }

    const saida = { pergunta, opcoes, resposta };
    if (categoria) saida.categoria = categoria;
    return saida;
  });
}

function selecionarDoBanco(banco, tema, quantidade) {
  const candidatos = [];
  let temaFinal = tema;

  if (!tema || normalizarTexto(tema) === "aleatorio") {
    temaFinal = "Quiz Variado";
    for (const [categoria, lista] of Object.entries(banco)) {
      lista.forEach((item, index) => {
        candidatos.push({ categoria, index, item });
      });
    }
  } else {
    const encontrado = buscarTemaNoBanco(banco, tema);
    if (!encontrado) return null;
    temaFinal = encontrado;
    banco[encontrado].forEach((item, index) => {
      candidatos.push({ categoria: encontrado, index, item });
    });
  }

  if (!candidatos.length) {
    throw new Error(`Nenhuma pergunta disponível para "${temaFinal}".`);
  }

  const naoGeradas = embaralhar(
    candidatos.filter(c => normalizarFlagGerado(c.item.gerado) !== "S")
  );
  const jaGeradas = embaralhar(
    candidatos.filter(c => normalizarFlagGerado(c.item.gerado) === "S")
  );

  const qtd = Math.max(1, Math.min(quantidade, candidatos.length));
  const escolhidos = naoGeradas.slice(0, qtd);
  let reutilizadas = 0;

  if (escolhidos.length < qtd) {
    const faltam = qtd - escolhidos.length;
    const extras = jaGeradas.slice(0, faltam);
    reutilizadas = extras.length;
    escolhidos.push(...extras);
  }

  const perguntas = escolhidos.map(c => ({
    categoria: c.categoria,
    pergunta: c.item.pergunta,
    opcoes: embaralhar(c.item.opcoes),
    resposta: c.item.resposta,
  }));

  const marcarComoGeradas = () => {
    for (const c of escolhidos) {
      banco[c.categoria][c.index].gerado = "S";
    }
    salvarBanco(banco);
  };

  if (reutilizadas > 0) {
    console.log(
      `\nAviso: não havia perguntas não geradas suficientes; reutilizando ${reutilizadas} pergunta(s) com gerado="S".`
    );
  }

  return {
    tema: temaFinal,
    perguntas: validarPerguntas(perguntas),
    origem: "banco-perguntas.json",
    aoSalvar: marcarComoGeradas,
  };
}

function extrairJsonArray(texto) {
  const limpo = String(texto || "").replace(/```json|```/gi, "").trim();
  const inicio = limpo.indexOf("[");
  const fim = limpo.lastIndexOf("]");
  if (inicio === -1 || fim === -1 || fim <= inicio) {
    throw new Error("A resposta da IA não retornou um JSON válido de perguntas.");
  }
  return JSON.parse(limpo.slice(inicio, fim + 1));
}

async function gerarComIA(tema, quantidade) {
  const prompt = [
    `Gere exatamente ${quantidade} perguntas de quiz em português do Brasil sobre a categoria "${tema}".`,
    "Regras obrigatórias:",
    "- Responda APENAS com um array JSON válido, sem texto extra nem markdown.",
    "- Cada item deve ter exatamente as chaves: pergunta, opcoes, resposta.",
    "- opcoes deve conter exatamente 4 alternativas curtas e distintas.",
    "- resposta deve ser idêntica (caractere por caractere) a uma das 4 opções.",
    "- Perguntas claras, interessantes, adequadas para vídeo curto vertical (Reels/Shorts/TikTok).",
  ].join("\n");

  if (process.env.GEMINI_API_KEY) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` +
      `?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
    if (!resp.ok) throw new Error(`Falha na API Gemini (HTTP ${resp.status}).`);
    const dados = await resp.json();
    const texto = dados?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return {
      tema,
      perguntas: validarPerguntas(extrairJsonArray(texto), tema),
      origem: "IA (Gemini)",
    };
  }

  if (process.env.OPENAI_API_KEY) {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.7,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!resp.ok) throw new Error(`Falha na API OpenAI (HTTP ${resp.status}).`);
    const dados = await resp.json();
    const texto = dados?.choices?.[0]?.message?.content || "";
    return {
      tema,
      perguntas: validarPerguntas(extrairJsonArray(texto), tema),
      origem: "IA (OpenAI)",
    };
  }

  return null;
}

async function cadastrarManualmente(rl, temaInicial = "", quantidade = 3) {
  const ler = async msg => {
    let r = "";
    while (!r) r = (await rl.question(msg)).trim();
    return r;
  };

  const tema = temaInicial || (await ler("Categoria/Tema do quiz: "));
  const perguntas = [];
  for (let i = 1; i <= quantidade; i++) {
    console.log(`\n--- Pergunta ${i} de ${quantidade} ---`);
    const pergunta = await ler("Pergunta: ");
    const opcoes = [];
    for (let j = 1; j <= 4; j++) opcoes.push(await ler(`Opção ${j}: `));
    let correta = 0;
    while (correta < 1 || correta > 4) {
      correta = Number(await ler("Número da opção correta (1-4): "));
    }
    perguntas.push({ categoria: tema, pergunta, opcoes, resposta: opcoes[correta - 1] });
  }
  return { tema, perguntas: validarPerguntas(perguntas, tema), origem: "manual" };
}

function resetarGerados(banco, tema = "") {
  if (tema) {
    const encontrado = buscarTemaNoBanco(banco, tema);
    if (!encontrado) {
      throw new Error(`Categoria "${tema}" não encontrada no banco.`);
    }
    banco[encontrado].forEach(p => { p.gerado = "N"; });
    salvarBanco(banco);
    console.log(`Campo "gerado" resetado para "N" na categoria "${encontrado}" (${banco[encontrado].length} perguntas).`);
    return;
  }

  let total = 0;
  for (const lista of Object.values(banco)) {
    lista.forEach(p => {
      p.gerado = "N";
      total++;
    });
  }
  salvarBanco(banco);
  console.log(`Campo "gerado" resetado para "N" em todas as categorias (${total} perguntas).`);
}

function salvarPerguntas(perguntas) {
  const json = JSON.stringify(perguntas, null, 2).replace(/\n/g, "\r\n");
  fs.writeFileSync(ARQ_PERGUNTAS, json, "utf8");
}

function exibirResumo(tema, perguntas, origem) {
  console.log(`\nperguntas.json atualizado (${perguntas.length} perguntas | origem: ${origem}${tema ? ` | quiz: ${tema}` : ""}).`);
  perguntas.forEach((p, i) => {
    const cat = p.categoria ? `[${p.categoria}] ` : "";
    console.log(`  ${i + 1}. ${cat}${p.pergunta} -> [${p.resposta}]`);
  });
}

function lerArgs(argv) {
  const args = {
    tema: "",
    quantidade: 3,
    tempo: 20,
    aleatorio: false,
    manter: false,
    soGerar: false,
    manual: false,
    resetarGerados: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tema" && argv[i + 1]) args.tema = argv[++i].trim();
    else if (a === "--quantidade" && argv[i + 1]) args.quantidade = Math.max(1, Number(argv[++i]) || 3);
    else if (a === "--tempo" && argv[i + 1]) args.tempo = Math.max(3, Number(argv[++i]) || 20);
    else if (a === "--aleatorio") args.aleatorio = true;
    else if (a === "--manter") args.manter = true;
    else if (a === "--so-gerar") args.soGerar = true;
    else if (a === "--manual") args.manual = true;
    else if (a === "--resetar-gerados") args.resetarGerados = true;
  }
  return args;
}

async function modoInterativo(banco, args) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const temIA = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);
  const temas = Object.keys(banco);

  try {
    console.log("=== GERADOR E GRAVADOR DE QUIZ ===");
    console.log(`Pasta de saída dos vídeos: ${PASTA_VIDEOS}`);
    console.log(`Pasta de imagens de fundo: ${PASTA_BACKGROUND} (${listarImagensFundo().length} encontrada(s))`);
    console.log(`Geração por IA: ${temIA ? "ativa" : "opcional (defina GEMINI_API_KEY ou OPENAI_API_KEY no gravacao/.env)"}\n`);

    console.log("Escolha uma categoria:");
    temas.forEach((t, i) => {
      const s = contarStatus(banco[t]);
      console.log(`  ${i + 1}. ${t} (${s.naoGeradas} não geradas / ${s.total} total)`);
    });
    const optAleatorio = temas.length + 1;
    const optPersonalizado = temas.length + 2;
    const optManual = temas.length + 3;
    const optManter = temas.length + 4;
    console.log(`  ${optAleatorio}. Aleatório (mistura de categorias)`);
    console.log(`  ${optPersonalizado}. Categoria personalizada (${temIA ? "gera via IA" : "se houver chave de IA, gera automático; senão manual"})`);
    console.log(`  ${optManual}. Digitar perguntas manualmente`);
    console.log(`  ${optManter}. Manter perguntas.json atual e só gravar`);

    const escolha = Number((await rl.question("\nOpção [1]: ")).trim() || "1");
    const qtdResp = (await rl.question(`Quantidade de perguntas [${args.quantidade}]: `)).trim();
    const tempoResp = (await rl.question(`Tempo por pergunta em segundos [${args.tempo}]: `)).trim();
    if (qtdResp) args.quantidade = Math.max(1, Number(qtdResp) || 3);
    if (tempoResp) args.tempo = Math.max(3, Number(tempoResp) || 20);

    if (escolha === optManter) {
      return { manter: true, tema: "", tempo: args.tempo };
    }
    if (escolha === optManual) {
      const resultado = await cadastrarManualmente(rl, "", args.quantidade);
      return { ...resultado, tempo: args.tempo };
    }
    if (escolha === optAleatorio) {
      return { ...selecionarDoBanco(banco, "aleatorio", args.quantidade), tempo: args.tempo };
    }
    if (escolha === optPersonalizado) {
      const temaCustom = (await rl.question("Digite a categoria desejada: ")).trim();
      if (!temaCustom) return { ...selecionarDoBanco(banco, "aleatorio", args.quantidade), tempo: args.tempo };

      const viaIA = await gerarComIA(temaCustom, args.quantidade);
      if (viaIA) return { ...viaIA, tempo: args.tempo };

      const doBanco = selecionarDoBanco(banco, temaCustom, args.quantidade);
      if (doBanco) return { ...doBanco, tempo: args.tempo };

      console.log("\nSem chave de IA configurada para categoria inédita. Vamos cadastrar manualmente:");
      const resultado = await cadastrarManualmente(rl, temaCustom, args.quantidade);
      return { ...resultado, tempo: args.tempo };
    }

    const temaEscolhido = temas[escolha - 1] || temas[0];
    return { ...selecionarDoBanco(banco, temaEscolhido, args.quantidade), tempo: args.tempo };
  } finally {
    rl.close();
  }
}

async function main() {
  carregarEnvLocal();
  const args = lerArgs(process.argv.slice(2));
  const banco = carregarBanco();

  if (args.resetarGerados) {
    resetarGerados(banco, args.tema);
    return;
  }

  const modoDireto = args.manter || args.aleatorio || Boolean(args.tema) || args.manual;

  let resultado;
  if (args.manter) {
    console.log("Mantendo o perguntas.json atual.");
    resultado = { manter: true, tema: args.tema, tempo: args.tempo };
  } else if (args.manual) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      resultado = { ...(await cadastrarManualmente(rl, args.tema, args.quantidade)), tempo: args.tempo };
    } finally {
      rl.close();
    }
  } else if (modoDireto) {
    if (args.aleatorio) {
      resultado = { ...selecionarDoBanco(banco, "aleatorio", args.quantidade), tempo: args.tempo };
    } else {
      const viaIA = await gerarComIA(args.tema, args.quantidade);
      if (viaIA) {
        resultado = { ...viaIA, tempo: args.tempo };
      } else {
        const doBanco = selecionarDoBanco(banco, args.tema, args.quantidade);
        if (!doBanco) {
          throw new Error(
            `Categoria "${args.tema}" não encontrada no banco JSON. Use uma categoria existente (${Object.keys(banco).join(", ")}), --aleatorio, --manual ou configure GEMINI_API_KEY / OPENAI_API_KEY em gravacao/.env.`
          );
        }
        resultado = { ...doBanco, tempo: args.tempo };
      }
    }
  } else {
    resultado = await modoInterativo(banco, args);
  }

  if (!resultado.manter) {
    salvarPerguntas(resultado.perguntas);
    if (typeof resultado.aoSalvar === "function") {
      resultado.aoSalvar();
    }
    exibirResumo(resultado.tema, resultado.perguntas, resultado.origem);
  }

  if (args.soGerar) {
    console.log("\nModo --so-gerar concluído (gravação não executada).");
    return;
  }

  console.log("\nIniciando gravação do vídeo...");
  await gravar({ tema: resultado.tema || "", tempo: resultado.tempo || 20 });
}

main().catch(e => {
  console.error("\nErro:", e.message || e);
  process.exit(1);
});
