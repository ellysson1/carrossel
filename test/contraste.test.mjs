/* O slide pode nascer bonito e ilegível. Este teste mede, pelo pixel, o
   contraste de cada texto contra o que está atrás dele — em todos os tipos,
   em todos os fundos do plano, e também quando o autor troca a cor do fundo
   à mão. Foi aí que apareceu o defeito: a classe fundo-* carrega o jogo de
   tokens claro/escuro (trilho das barras, acento, caixa do número grande), e
   ela não acompanhava a cor escolhida — trilho escuro sobre fundo escuro
   some. Mínimos do WCAG AA: 4,5:1 no texto corrido, 3:1 a partir de 24px. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { RAIZ, brand, layout, CSS_SLIDES, logoDataUrl } from "../src/nucleo.js";

const EXEMPLO = path.join(RAIZ, "examples", "todos-os-tipos.json");

const ALVOS = [
  [".titulo", "título"], [".capa-titulo", "título da capa"], [".texto", "texto"],
  [".corpo", "corpo"], [".lista li", "item da lista"], [".p-titulo", "passo"],
  [".p-texto", "texto do passo"], [".barra-topo", "rótulo da barra"],
  [".metrica .unidade", "unidade"], [".metrica .valor", "número grande"],
  [".tese-texto", "tese"], [".hl", "palavra marcada"], [".faixa", "faixa"],
  [".gancho", "gancho"], [".cta-caixa", "caixa da chamada"], [".passos .n", "número do passo"],
  [".cta-acao", "chamada"], [".fonte", "fonte"], [".ftr .num", "número"]
];

function luminancia([r, g, b]) {
  const l = [r, g, b].map((x) => {
    x /= 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
}

function razao(a, b) {
  const la = luminancia(a), lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test("todo texto do slide se lê sobre o fundo", { concurrency: false }, async (t) => {
  const carrossel = JSON.parse(fs.readFileSync(EXEMPLO, "utf8"));
  const exe = ["/opt/pw-browsers/chromium", process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
  const navegador = await chromium.launch(exe ? { executablePath: exe } : {});
  try {
    const pagina = await navegador.newPage({
      viewport: { width: brand.formato.largura, height: brand.formato.altura }
    });

    // cada caso: o slide do exemplo, com e sem cor de fundo escolhida à mão
    const casos = [];
    for (const slide of carrossel.slides) {
      for (const cor of [null, "#0D2B5E", "#FFF7E0", "#1A4A9C", "#F4F5F7"]) {
        casos.push(cor ? { ...slide, cores: { ...(slide.cores || {}), fundo: cor } } : slide);
      }
    }

    const html = layout.renderDeck({ ...carrossel, slides: casos }, {
      handle: brand.handle,
      cabecalho: brand.cabecalho,
      logo: logoDataUrl(),
      seloTexto: (brand.selo && brand.selo.texto) || "NC",
      destaque: brand.destaque || {},
      imagem: () => null
    });

    await pagina.setContent(
      `<!doctype html><meta charset="utf-8"><style>${CSS_SLIDES}</style>` +
      `<body style="margin:0">${html}</body>`
    );
    await pagina.evaluate(() => document.fonts.ready);

    const medidas = await pagina.evaluate((alvos) => {
      const corDe = (txt) => {
        const m = /rgba?\((\d+), (\d+), (\d+)/.exec(txt);
        return m ? [+m[1], +m[2], +m[3]] : null;
      };
      const fora = [];
      document.querySelectorAll(".slide").forEach((slide, i) => {
        alvos.forEach(([sel, nome]) => {
          slide.querySelectorAll(sel).forEach((el) => {
            // O que está atrás do texto não é o fundo do slide: é a pilha de
            // camadas até ele. Trilho da barra, caixa amarela e faixa de
            // marcação ficam no meio, muitas com alfa. Medir contra o fundo
            // opaco mais próximo pula essas camadas — e foi assim que um
            // slide ilegível passou no teste. Aqui as camadas são empilhadas
            // e compostas, de baixo para cima.
            const camadas = [];
            let no = el, base = null;
            while (no && no !== document.body) {
              const cs2 = getComputedStyle(no);
              const bg = cs2.backgroundColor;
              const img = cs2.backgroundImage;
              // faixa de marcação e caixas pintadas com degradê de uma cor só:
              // o que vale é a cor do degradê, não o fundo por baixo dela
              if (img && img !== "none") {
                const g = /rgba?\((\d+), (\d+), (\d+)/.exec(img);
                if (g) { base = [+g[1], +g[2], +g[3]]; break; }
              }
              const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(bg);
              if (m) {
                const a = m[4] === undefined ? 1 : parseFloat(m[4]);
                if (a > 0.995) { base = [+m[1], +m[2], +m[3]]; break; }
                if (a > 0) camadas.push([+m[1], +m[2], +m[3], a]);
              }
              no = no.parentElement;
            }
            if (!base || slide.classList.contains("fundo-foto")) return;
            // compõe de baixo para cima: a camada mais interna é a última
            let atras = base;
            for (let k = camadas.length - 1; k >= 0; k--) {
              const c = camadas[k];
              atras = [0, 1, 2].map((i) => Math.round(c[i] * c[3] + atras[i] * (1 - c[3])));
            }
            const cs = getComputedStyle(el);
            fora.push({
              slide: i, nome, classe: slide.className,
              texto: corDe(cs.color), atras, tam: parseFloat(cs.fontSize)
            });
          });
        });
      });
      return fora;
    }, ALVOS);

    assert.ok(medidas.length > 50, `mediu pouco: ${medidas.length} elementos`);

    const ruins = medidas
      .filter((m) => m.texto)
      .map((m) => ({ ...m, r: razao(m.texto, m.atras), minimo: m.tam >= 24 ? 3 : 4.5 }))
      .filter((m) => m.r < m.minimo);

    assert.deepEqual(
      ruins.map((m) => `${m.nome} em ${m.classe}: ${m.r.toFixed(2)}:1 (mín ${m.minimo})`),
      [],
      "texto ilegível no slide"
    );

    // A razão de contraste não enxerga cinza: #8894AD sobre o marinho dá
    // 4,52:1, passa na régua e lê mal assim mesmo. A marca proíbe cinza sobre
    // azul-escuro, e é essa proibição que este trecho cobra.
    const paraHex = ([r, g, b]) =>
      "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();

    const cinzentos = medidas
      .filter((m) => m.texto && layout.fundoEscuro(paraHex(m.atras)) && layout.semCor(paraHex(m.texto)))
      .map((m) => `${m.nome} em ${m.classe}: ${paraHex(m.texto)} sobre ${paraHex(m.atras)}`);

    assert.deepEqual([...new Set(cinzentos)], [], "cinza sobre fundo escuro");
  } finally {
    await navegador.close();
  }
});
