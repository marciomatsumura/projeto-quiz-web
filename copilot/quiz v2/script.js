let quizData = [];
let currentQuestion = 0;
let score = 0;
let timeLeft = 20;
let timer = null;

const questionEl = document.getElementById("question");
const optionsEl = document.getElementById("options");
const timerEl = document.getElementById("timer");
const infoEl = document.getElementById("info");
const progressBar = document.getElementById("progressBar");

/* =======================
   VOZES
======================= */

let vozesDisponiveis = [];
let vozSelecionada = null;

function carregarListaVozes() {

    const select =
        document.getElementById("voiceSelect");

    if (!select) return;

    const vozes =
        speechSynthesis.getVoices();

    if (!vozes.length) return;

    vozesDisponiveis =
        vozes.filter(
            voz =>
                voz.lang.toLowerCase() === "pt-br"
        );

    select.innerHTML = "";

    vozesDisponiveis.forEach(
        (voz, index) => {

            const option =
                document.createElement("option");

            option.value = index;
            option.textContent = voz.name;

            select.appendChild(option);

            if (
                voz.name
                    .toLowerCase()
                    .includes("francisca")
            ) {

                option.selected = true;
                vozSelecionada = voz;
            }
        }
    );

    console.log(
        "Vozes PT-BR carregadas:",
        vozesDisponiveis
    );
}

speechSynthesis.onvoiceschanged =
    carregarListaVozes;

window.addEventListener(
    "load",
    () => {

        setTimeout(
            carregarListaVozes,
            500
        );

        setTimeout(
            carregarListaVozes,
            1500
        );

        setTimeout(
            carregarListaVozes,
            3000
        );
    }
);

function falar(texto) {

    speechSynthesis.cancel();

    const fala =
        new SpeechSynthesisUtterance(texto);

    fala.lang = "pt-BR";
    fala.rate = 0.95;
    fala.pitch = 1;
    fala.volume = 1;

    if (vozSelecionada) {
        fala.voice =
            vozSelecionada;
    }

    speechSynthesis.speak(fala);
}

/* =======================
   TESTAR VOZ
======================= */

document
    .getElementById("testVoiceBtn")
    ?.addEventListener("click", () => {

        const indice =
            document.getElementById(
                "voiceSelect"
            ).value;

        vozSelecionada =
            vozesDisponiveis[indice];

        falar(
            "Olá. Eu sou a voz utilizada neste quiz."
        );
    });

/* =======================
   PERGUNTAS
======================= */

async function carregarPerguntas() {

    try {

        const response =
            await fetch("perguntas.json");

        quizData =
            await response.json();

        loadQuestion();

    } catch (erro) {

        console.error(erro);

        questionEl.innerHTML =
            "Erro ao carregar perguntas";

        infoEl.innerHTML =
            "Utilize localhost para executar o projeto";
    }
}

/* =======================
   QUIZ
======================= */

function loadQuestion() {

    clearInterval(timer);

    if (
        currentQuestion >=
        quizData.length
    ) {

        finalizarQuiz();
        return;
    }

    const q =
        quizData[currentQuestion];

    questionEl.textContent =
        q.pergunta;

    optionsEl.innerHTML = "";

    infoEl.textContent = "";

    q.opcoes.forEach(opcao => {

        const btn =
            document.createElement("button");

        btn.className =
            "option";

        btn.textContent =
            opcao;

        btn.onclick = () => {

            responder(opcao);

        };

        optionsEl.appendChild(btn);

    });

    startTimer();

    setTimeout(() => {

        falar(
            q.pergunta +
            ". Opção um. " + q.opcoes[0] +
            ". Opção dois. " + q.opcoes[1] +
            ". Opção três. " + q.opcoes[2] +
            ". Opção quatro. " + q.opcoes[3]
        );

    }, 500);
}

function startTimer() {

    timeLeft = 20;

    timerEl.textContent =
        timeLeft;

    progressBar.style.width =
        "100%";

    timer = setInterval(() => {

        timeLeft--;

        timerEl.textContent =
            timeLeft;

        progressBar.style.width =
            (timeLeft / 20) * 100 + "%";

        if (timeLeft <= 0) {

            clearInterval(timer);

            mostrarRespostaCorreta();
        }

    }, 1000);
}

function responder(opcaoEscolhida) {

    clearInterval(timer);

    const pergunta =
        quizData[currentQuestion];

    const botoes =
        document.querySelectorAll(".option");

    botoes.forEach(botao => {

        botao.disabled = true;

        if (
            botao.textContent ===
            pergunta.resposta
        ) {

            botao.classList.add(
                "correct"
            );
        }

        if (
            botao.textContent ===
            opcaoEscolhida &&
            opcaoEscolhida !==
            pergunta.resposta
        ) {

            botao.classList.add(
                "wrong"
            );
        }

    });

    if (
        opcaoEscolhida ===
        pergunta.resposta
    ) {

        score++;

        infoEl.textContent =
            "✅ Correto";

        falar(
            "Resposta correta"
        );

    } else {

        infoEl.textContent =
            "❌ Resposta incorreta";

        falar(
            "Resposta incorreta. A correta é " +
            pergunta.resposta
        );
    }

    setTimeout(() => {

        currentQuestion++;

        loadQuestion();

    }, 3000);
}

function mostrarRespostaCorreta() {

    const pergunta =
        quizData[currentQuestion];

    const botoes =
        document.querySelectorAll(".option");

    botoes.forEach(botao => {

        botao.disabled = true;

        if (
            botao.textContent ===
            pergunta.resposta
        ) {

            botao.classList.add(
                "correct"
            );
        }

    });

    infoEl.textContent =
        "⏳ Tempo esgotado";

    falar(
        "Tempo esgotado. A resposta correta é " +
        pergunta.resposta
    );

    setTimeout(() => {

        currentQuestion++;

        loadQuestion();

    }, 4000);
}

function finalizarQuiz() {

    clearInterval(timer);

   /* questionEl.innerHTML =
        `🏆 Você acertou ${score} de ${quizData.length}`;*/

    optionsEl.innerHTML = "";

  /*  infoEl.innerHTML =*/
        '<button id="reiniciar" class="option">Jogar novamente</button>';

    falar(
        `Fim do quiz. Quantas você acertou?`
        /*`Fim do quiz. Você acertou ${score} de ${quizData.length}`*/
    );

    document
        .getElementById(
            "reiniciar"
        )
        .addEventListener(
            "click",
            () => {

                currentQuestion = 0;
                score = 0;

                loadQuestion();
            }
        );
}

/* =======================
   INICIAR
======================= */

document
    .getElementById("startBtn")
    .addEventListener(
        "click",
        async () => {

            const indice =
                document.getElementById(
                    "voiceSelect"
                ).value;

            vozSelecionada =
                vozesDisponiveis[indice];

            speechSynthesis.speak(
                new SpeechSynthesisUtterance(" ")
            );

            document
                .getElementById(
                    "startScreen"
                )
                .style.display = "none";

            document
                .getElementById(
                    "quizArea"
                )
                .style.display = "block";

            setTimeout(() => {

              carregarPerguntas();

            }, 2000);
        }
    );
	
document.addEventListener("keydown", (event) => {

    if (
        event.key === "Enter" &&
        document.getElementById("startScreen").style.display !== "none"
    ) {

        document
            .getElementById("startBtn")
            .click();
    }

});	