const params = new URLSearchParams(window.location.search);
const TEMA = (params.get("tema") || "").trim();
const FUNDO_PARAM = (params.get("fundo") || "").trim();
const TEMPO_PERGUNTA = Math.max(3, Number(params.get("tempo")) || 20);
const AUTO_INICIAR = params.get("auto") !== "0";
const LETRAS = ["A", "B", "C", "D"];

let quizData = [];
let currentQuestion = 0;
let timeLeft = TEMPO_PERGUNTA;
let timer = null;
let vozSelecionada = null;
let iniciado = false;
let filaAtualId = 0;
let quizCategoriaUnica = "";

window.__quizFinalizado = false;
window.__vozAtual = "";
window.__fundoAtual = "background/fundo.jpg";
window.__falas = [];

const bgImageEl = document.getElementById("bgImage");
const introScreen = document.getElementById("introScreen");
const introThemeEl = document.getElementById("introTheme");
const quizArea = document.getElementById("quizArea");
const outroScreen = document.getElementById("outroScreen");
const themeBadge = document.getElementById("themeBadge");
const questionCounter = document.getElementById("questionCounter");
const timerLabelEl = document.getElementById("timerLabel");
const timerBadgeEl = document.getElementById("timerBadge");
const timerEl = document.getElementById("timer");
const progressBar = document.getElementById("progressBar");
const questionEl = document.getElementById("question");
const optionsEl = document.getElementById("options");
const infoEl = document.getElementById("info");
const stepDotsEl = document.getElementById("stepDots");

if (TEMA) {
    introThemeEl.textContent = TEMA;
    themeBadge.textContent = TEMA;
    themeBadge.hidden = false;
} else {
    introThemeEl.textContent = "Teste seus conhecimentos";
}

timerEl.textContent = TEMPO_PERGUNTA;

/* =======================
   IMAGEM DE FUNDO ALEATÓRIA
======================= */

function definirImagemFundo(caminhoRelativo) {
    if (!bgImageEl || !caminhoRelativo) return;
    const seguro = caminhoRelativo.replace(/"/g, "%22");
    bgImageEl.style.backgroundImage = `url("${seguro}")`;
    window.__fundoAtual = caminhoRelativo;
}

async function aplicarImagemFundo() {
    if (FUNDO_PARAM) {
        definirImagemFundo(FUNDO_PARAM);
        return;
    }

    try {
        const resp = await fetch("api/fundos", { cache: "no-store" });
        if (!resp.ok) return;
        const lista = await resp.json();
        if (!Array.isArray(lista) || !lista.length) return;

        let ultimo = "";
        try {
            ultimo = localStorage.getItem("quiz_ultimo_fundo") || "";
        } catch {
            ultimo = "";
        }

        const candidatas = lista.length > 1 ? lista.filter(nome => nome !== ultimo) : lista;
        const escolhida = candidatas[Math.floor(Math.random() * candidatas.length)];
        if (escolhida) {
            try {
                localStorage.setItem("quiz_ultimo_fundo", escolhida);
            } catch {
                // Ignora se armazenamento local estiver bloqueado
            }
            definirImagemFundo(`background/${encodeURIComponent(escolhida)}`);
        }
    } catch {
        // Mantém o background/fundo.jpg padrão do CSS
    }
}

/* =======================
   VOZ AUTOMÁTICA (PT-BR)
======================= */

function selecionarMelhorVoz() {
    const vozes = speechSynthesis.getVoices();
    if (!vozes.length) return null;

    const ptBR = vozes.filter(v => v.lang.toLowerCase() === "pt-br");
    const candidatas = ptBR.length ? ptBR : vozes.filter(v => v.lang.toLowerCase().startsWith("pt"));

    const escolhida =
        candidatas.find(v => v.name.toLowerCase().includes("francisca")) ||
        candidatas.find(v => v.name.toLowerCase().includes("antonio")) ||
        candidatas.find(v => v.name.toLowerCase().includes("thalita")) ||
        candidatas[0] ||
        null;

    if (escolhida) {
        vozSelecionada = escolhida;
        window.__vozAtual = escolhida.name;
    }

    return escolhida;
}

speechSynthesis.onvoiceschanged = selecionarMelhorVoz;

function falarFila(itens, aoTerminar) {
    const id = ++filaAtualId;
    try {
        speechSynthesis.cancel();
    } catch {
        // Ignora erro de cancelamento
    }

    let indice = 0;

    function proximo() {
        if (id !== filaAtualId) return;

        if (indice >= itens.length) {
            if (typeof aoTerminar === "function") aoTerminar();
            return;
        }

        const item = typeof itens[indice] === "string" ? { texto: itens[indice] } : itens[indice];
        indice++;

        if (typeof item.aoIniciar === "function") {
            item.aoIniciar();
        }

        window.__falas.push(item.texto);

        let avancou = false;
        let timeoutId = null;
        const avancar = () => {
            if (avancou || id !== filaAtualId) return;
            avancou = true;
            if (timeoutId) clearTimeout(timeoutId);
            const pausa = item.pausaDepois || 0;
            if (pausa > 0) setTimeout(proximo, pausa);
            else proximo();
        };

        // Timeout de segurança proporcional ao tamanho da frase
        const limiteMs = Math.max(4000, item.texto.length * 140);
        timeoutId = setTimeout(avancar, limiteMs);

        try {
            const fala = new SpeechSynthesisUtterance(item.texto);
            fala.lang = "pt-BR";
            fala.rate = 0.98;
            fala.pitch = 1;
            fala.volume = 1;

            if (!vozSelecionada) selecionarMelhorVoz();
            if (vozSelecionada) fala.voice = vozSelecionada;

            fala.onend = avancar;
            fala.onerror = avancar;

            speechSynthesis.speak(fala);
        } catch {
            clearTimeout(timeoutId);
            setTimeout(avancar, Math.max(1200, item.texto.length * 45));
        }
    }

    proximo();
}

/* =======================
   CENAS E INDICADORES
======================= */

function mostrarCena(cena) {
    introScreen.classList.remove("is-active");
    quizArea.classList.remove("is-active");
    outroScreen.classList.remove("is-active");

    void cena.offsetWidth;
    cena.classList.add("is-active");
}

function atualizarIndicadores(indiceAtivo) {
    stepDotsEl.innerHTML = "";
    quizData.forEach((_, idx) => {
        const dot = document.createElement("span");
        dot.className = "step-dot";
        if (idx < indiceAtivo) dot.classList.add("is-done");
        else if (idx === indiceAtivo) dot.classList.add("is-active");
        stepDotsEl.appendChild(dot);
    });
}

function destacarOpcaoFalada(indiceOpcao) {
    const cards = document.querySelectorAll(".option-card");
    cards.forEach((card, i) => {
        card.classList.toggle("is-speaking", i === indiceOpcao);
    });
}

function limparDestaqueFalado() {
    document.querySelectorAll(".option-card.is-speaking").forEach(card => {
        card.classList.remove("is-speaking");
    });
}

function aplicarEstadoEspera() {
    timerLabelEl.textContent = "OUÇA AS OPÇÕES";
    timerEl.textContent = TEMPO_PERGUNTA;
    timerBadgeEl.classList.remove("is-warning", "is-danger");
    timerBadgeEl.classList.add("is-waiting");
    progressBar.classList.remove("is-warning", "is-danger");
    progressBar.classList.add("is-waiting");
    progressBar.style.transition = "none";
    progressBar.style.width = "100%";
    void progressBar.offsetWidth;
}

function aplicarEstadoTempo(segundos) {
    timerBadgeEl.classList.remove("is-waiting", "is-warning", "is-danger");
    progressBar.classList.remove("is-waiting", "is-warning", "is-danger");

    const fracao = segundos / TEMPO_PERGUNTA;
    if (fracao <= 0.25) {
        timerBadgeEl.classList.add("is-danger");
        progressBar.classList.add("is-danger");
    } else if (fracao <= 0.5) {
        timerBadgeEl.classList.add("is-warning");
        progressBar.classList.add("is-warning");
    }
}

/* =======================
   PERGUNTAS
======================= */

async function carregarPerguntas() {
    const response = await fetch("perguntas.json", { cache: "no-store" });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    const dados = await response.json();
    if (!Array.isArray(dados) || !dados.length) {
        throw new Error("perguntas.json está vazio ou inválido.");
    }
    return dados;
}

function loadQuestion() {
    clearInterval(timer);

    if (currentQuestion >= quizData.length) {
        finalizarQuiz();
        return;
    }

    const q = quizData[currentQuestion];
    const categoriaAtual = (q.categoria || TEMA || "").trim();

    if (categoriaAtual) {
        themeBadge.textContent = categoriaAtual;
        themeBadge.hidden = false;
    } else {
        themeBadge.hidden = true;
    }

    questionCounter.hidden = false;
    questionCounter.textContent = `${currentQuestion + 1} / ${quizData.length}`;
    atualizarIndicadores(currentQuestion);

    questionEl.textContent = q.pergunta;
    infoEl.hidden = true;
    infoEl.textContent = "";

    optionsEl.innerHTML = "";
    q.opcoes.forEach((opcao, index) => {
        const card = document.createElement("div");
        card.className = "option-card";
        card.dataset.valor = opcao;

        const letra = document.createElement("span");
        letra.className = "option-letter";
        letra.textContent = LETRAS[index] || String(index + 1);

        const texto = document.createElement("span");
        texto.className = "option-text";
        texto.textContent = opcao;

        const check = document.createElement("span");
        check.className = "option-check";
        check.textContent = "✓";

        card.append(letra, texto, check);
        optionsEl.appendChild(card);
    });

    aplicarEstadoEspera();
    mostrarCena(quizArea);

    const fila = [];
    if (categoriaAtual && !quizCategoriaUnica) {
        fila.push({ texto: `Categoria: ${categoriaAtual}.`, pausaDepois: 250 });
    }
    fila.push({ texto: q.pergunta, pausaDepois: 300 });
    q.opcoes.forEach((op, i) => {
        fila.push({
            texto: `Letra ${LETRAS[i] || i + 1}. ${op}`,
            aoIniciar: () => destacarOpcaoFalada(i),
            pausaDepois: 200,
        });
    });

    setTimeout(() => {
        falarFila(fila, () => {
            limparDestaqueFalado();
            startTimer();
        });
    }, 350);
}

function startTimer() {
    clearInterval(timer);
    timeLeft = TEMPO_PERGUNTA;
    timerLabelEl.textContent = "RESPONDA EM";
    timerEl.textContent = timeLeft;
    aplicarEstadoTempo(timeLeft);

    progressBar.style.transition = "none";
    progressBar.style.width = "100%";
    void progressBar.offsetWidth;
    progressBar.style.transition = "width 1s linear, background 0.35s ease";

    timer = setInterval(() => {
        timeLeft--;
        const exibido = Math.max(0, timeLeft);
        timerEl.textContent = exibido;
        progressBar.style.width = `${(exibido / TEMPO_PERGUNTA) * 100}%`;
        aplicarEstadoTempo(exibido);

        if (timeLeft <= 0) {
            clearInterval(timer);
            mostrarRespostaCorreta();
        }
    }, 1000);
}

function mostrarRespostaCorreta() {
    limparDestaqueFalado();
    const pergunta = quizData[currentQuestion];
    const cards = document.querySelectorAll(".option-card");

    let letraCorreta = "";
    cards.forEach((card, index) => {
        if (card.dataset.valor === pergunta.resposta) {
            card.classList.add("correct");
            letraCorreta = LETRAS[index] || "";
        } else {
            card.classList.add("dimmed");
        }
    });

    timerLabelEl.textContent = "TEMPO ESGOTADO";
    infoEl.textContent = letraCorreta
        ? `Resposta correta: ${letraCorreta} — ${pergunta.resposta}`
        : `Resposta correta: ${pergunta.resposta}`;
    infoEl.hidden = false;

    const frase = letraCorreta
        ? `Tempo esgotado! A resposta correta é letra ${letraCorreta}, ${pergunta.resposta}.`
        : `Tempo esgotado! A resposta correta é ${pergunta.resposta}.`;

    falarFila([{ texto: frase, pausaDepois: 1500 }], () => {
        currentQuestion++;
        loadQuestion();
    });
}

function finalizarQuiz() {
    clearInterval(timer);
    questionCounter.hidden = true;
    atualizarIndicadores(quizData.length);
    mostrarCena(outroScreen);

    falarFila(
        [{ texto: "Fim do quiz! Quantas você acertou? Comente o seu resultado!", pausaDepois: 1200 }],
        () => {
            window.__quizFinalizado = true;
        }
    );
}

/* =======================
   INICIALIZAÇÃO
======================= */

async function iniciarQuiz() {
    if (iniciado) return;
    iniciado = true;
    window.__quizFinalizado = false;
    selecionarMelhorVoz();
    await aplicarImagemFundo();

    try {
        quizData = await carregarPerguntas();
    } catch (erro) {
        console.error(erro);
        introThemeEl.textContent = "Erro ao carregar perguntas.json";
        window.__quizFinalizado = true;
        return;
    }

    const categoriasDistintas = [
        ...new Set(quizData.map(q => (q.categoria || "").trim()).filter(Boolean)),
    ];

    let tituloIntro = TEMA || "Teste seus conhecimentos";
    let fraseIntro = TEMA
        ? `Quiz de ${TEMA}! Você consegue acertar todas?`
        : "Quiz! Você consegue acertar todas?";

    if (categoriasDistintas.length === 1) {
        quizCategoriaUnica = categoriasDistintas[0];
        tituloIntro = quizCategoriaUnica;
        themeBadge.textContent = quizCategoriaUnica;
        themeBadge.hidden = false;
        fraseIntro = `Quiz de ${quizCategoriaUnica}! Você consegue acertar todas?`;
    } else if (categoriasDistintas.length > 1) {
        quizCategoriaUnica = "";
        tituloIntro = TEMA || "Quiz Variado";
        fraseIntro = "Quiz variado com várias categorias! Você consegue acertar todas?";
    } else if (TEMA) {
        quizCategoriaUnica = TEMA;
    }

    introThemeEl.textContent = tituloIntro;
    atualizarIndicadores(-1);
    mostrarCena(introScreen);

    falarFila([{ texto: fraseIntro, pausaDepois: 600 }], () => {
        loadQuestion();
    });
}

window.__iniciarQuiz = iniciarQuiz;
window.__selecionarMelhorVoz = selecionarMelhorVoz;

window.addEventListener("load", async () => {
    selecionarMelhorVoz();
    await aplicarImagemFundo();
    if (AUTO_INICIAR) {
        setTimeout(iniciarQuiz, 900);
    }
});
