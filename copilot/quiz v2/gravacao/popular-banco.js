// Popula o banco-perguntas.json em lotes via IA (GEMINI_API_KEY ou OPENAI_API_KEY em gravacao/.env)
// até atingir a meta de perguntas únicas por categoria (padrão: 1000), todas com gerado: "N".
// Salva o arquivo após cada lote para que você possa interromper e retomar quando quiser.
//
// Exemplos de uso:
//   node popular-banco.js
//   node popular-banco.js --meta 1000 --tema "Astronomia"
//   node popular-banco.js --meta 1000 --lote 25
const fs = require("fs");
const path = require("path");
const { carregarBanco, salvarBanco } = require("./banco-perguntas");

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
    if (chave && !process.env[chave]) process.env[chave] = valor;
  }
}

function normalizar(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extrairJsonArray(texto) {
  const limpo = String(texto || "").replace(/```json|```/gi, "").trim();
  const inicio = limpo.indexOf("[");
  const fim = limpo.lastIndexOf("]");
  if (inicio === -1 || fim === -1 || fim <= inicio) {
    throw new Error("A resposta da IA não conteve um array JSON válido.");
  }
  return JSON.parse(limpo.slice(inicio, fim + 1));
}

async function solicitarLoteIA(categoria, qtd, exemplosEvitar) {
  const listaEvitar = exemplosEvitar.slice(-40).map(p => `- ${p}`).join("\n");
  const prompt = [
    `Gere exatamente ${qtd} perguntas ORIGINAIS e FACTUALMENTE CORRETAS de quiz em português do Brasil para a categoria "${categoria}".`,
    "Regras obrigatórias:",
    "- Responda APENAS com um array JSON válido, sem markdown nem texto extra.",
    '- Cada item deve ter exatamente as chaves: "pergunta", "opcoes", "resposta".',
    "- opcoes deve ter exatamente 4 alternativas curtas, distintas e plausíveis.",
    "- resposta deve ser idêntica (caractere por caractere) a uma das 4 opções.",
    "- Perguntas claras e curtas, ideais para vídeo vertical (Reels/Shorts/TikTok).",
    "- Varie subtemas, dificuldade e estilo; não repita perguntas nem faça variações óbvias.",
    listaEvitar ? `Evite repetir perguntas como estas:\n${listaEvitar}` : "",
  ].filter(Boolean).join("\n");

  if (process.env.GEMINI_API_KEY) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` +
      `?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.9 },
      }),
    });
    if (!resp.ok) throw new Error(`API Gemini retornou HTTP ${resp.status}.`);
    const dados = await resp.json();
    const texto = dados?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return extrairJsonArray(texto);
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
        temperature: 0.9,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!resp.ok) throw new Error(`API OpenAI retornou HTTP ${resp.status}.`);
    const dados = await resp.json();
    const texto = dados?.choices?.[0]?.message?.content || "";
    return extrairJsonArray(texto);
  }

  throw new Error(
    "Nenhuma chave de IA encontrada. Defina GEMINI_API_KEY ou OPENAI_API_KEY em gravacao/.env para popular 1000 perguntas reais por categoria."
  );
}

function validarItem(item) {
  const pergunta = String(item?.pergunta || "").trim();
  const opcoes = Array.isArray(item?.opcoes)
    ? [...new Set(item.opcoes.map(o => String(o).trim()).filter(Boolean))]
    : [];
  const resposta = String(item?.resposta || "").trim();
  if (!pergunta || opcoes.length !== 4 || !opcoes.includes(resposta)) return null;
  return { pergunta, opcoes, resposta, gerado: "N" };
}

function lerArgs(argv) {
  const args = { meta: 1000, lote: 25, tema: "" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--meta" && argv[i + 1]) args.meta = Math.max(1, Number(argv[++i]) || 1000);
    else if (argv[i] === "--lote" && argv[i + 1]) args.lote = Math.max(5, Math.min(50, Number(argv[++i]) || 25));
    else if (argv[i] === "--tema" && argv[i + 1]) args.tema = argv[++i].trim();
  }
  return args;
}

async function main() {
  carregarEnvLocal();
  if (!process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) {
    throw new Error(
      "Nenhuma chave de IA encontrada. Copie gravacao/.env.example para gravacao/.env e preencha GEMINI_API_KEY ou OPENAI_API_KEY."
    );
  }

  const args = lerArgs(process.argv.slice(2));
  const banco = carregarBanco();
  const categorias = args.tema
    ? Object.keys(banco).filter(c => normalizar(c) === normalizar(args.tema) || normalizar(c).includes(normalizar(args.tema)))
    : Object.keys(banco);

  if (!categorias.length) {
    throw new Error(`Categoria "${args.tema}" não encontrada em banco-perguntas.json.`);
  }

  console.log(`Meta: ${args.meta} perguntas por categoria | Lote: ${args.lote} | Provedor: ${process.env.GEMINI_API_KEY ? "Gemini" : "OpenAI"}`);

  for (const categoria of categorias) {
    const lista = banco[categoria];
    const vistas = new Set(lista.map(q => normalizar(q.pergunta)));
    let falhasSeguidas = 0;

    console.log(`\n=== ${categoria} (atual: ${lista.length} / ${args.meta}) ===`);

    while (lista.length < args.meta) {
      const faltam = args.meta - lista.length;
      const pedir = Math.min(args.lote, faltam);

      try {
        const brutas = await solicitarLoteIA(
          categoria,
          pedir,
          lista.map(q => q.pergunta)
        );
        let adicionadas = 0;
        for (const item of brutas) {
          const validado = validarItem(item);
          if (!validado) continue;
          const chave = normalizar(validado.pergunta);
          if (vistas.has(chave)) continue;
          vistas.add(chave);
          lista.push(validado);
          adicionadas++;
          if (lista.length >= args.meta) break;
        }
        salvarBanco(banco);
        console.log(`  +${adicionadas} nova(s) | Total ${categoria}: ${lista.length} / ${args.meta}`);
        falhasSeguidas = adicionadas === 0 ? falhasSeguidas + 1 : 0;
      } catch (erro) {
        falhasSeguidas++;
        console.error(`  Erro no lote (${falhasSeguidas}/5): ${erro.message}`);
        await new Promise(r => setTimeout(r, 3000));
      }

      if (falhasSeguidas >= 5) {
        console.error(`  Interrompendo "${categoria}" após 5 tentativas sem progresso (progresso já salvo).`);
        break;
      }
    }
  }

  console.log("\nConcluído! banco-perguntas.json atualizado.");
}

main().catch(e => {
  console.error("\nErro:", e.message || e);
  process.exit(1);
});
