// Camada de leitura e persistência do banco de perguntas em JSON (banco-perguntas.json).
// Cada pergunta possui o campo "gerado": "N" (ainda não usada) ou "S" (já usada).
const fs = require("fs");
const path = require("path");

const ARQ_BANCO = path.join(__dirname, "banco-perguntas.json");

function normalizarFlagGerado(valor) {
  return String(valor || "N").trim().toUpperCase() === "S" ? "S" : "N";
}

function carregarBanco() {
  if (!fs.existsSync(ARQ_BANCO)) {
    throw new Error(`Banco de perguntas não encontrado: ${ARQ_BANCO}`);
  }
  const dados = JSON.parse(fs.readFileSync(ARQ_BANCO, "utf8"));
  for (const categoria of Object.keys(dados)) {
    if (!Array.isArray(dados[categoria])) {
      dados[categoria] = [];
      continue;
    }
    dados[categoria] = dados[categoria].map(item => ({
      pergunta: String(item.pergunta || "").trim(),
      opcoes: Array.isArray(item.opcoes) ? item.opcoes.map(o => String(o).trim()) : [],
      resposta: String(item.resposta || "").trim(),
      gerado: normalizarFlagGerado(item.gerado),
    }));
  }
  return dados;
}

function salvarBanco(banco) {
  const json = JSON.stringify(banco, null, 2).replace(/\n/g, "\r\n");
  fs.writeFileSync(ARQ_BANCO, json, "utf8");
}

function contarStatus(lista) {
  const total = lista.length;
  const naoGeradas = lista.filter(p => normalizarFlagGerado(p.gerado) !== "S").length;
  return { total, naoGeradas, geradas: total - naoGeradas };
}

module.exports = {
  ARQ_BANCO,
  carregarBanco,
  salvarBanco,
  contarStatus,
  normalizarFlagGerado,
};
