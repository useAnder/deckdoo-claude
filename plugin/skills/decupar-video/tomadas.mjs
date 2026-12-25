// As contas da decupagem, sem ffmpeg: achar os cortes a partir da pontuação de cena de cada quadro
// e escolher que quadros entram nas folhas. Os números vêm de um teste com vídeos de verdade.

/**
 * Um quadro é corte quando a pontuação dele é de pelo menos `MIN`, é a maior entre os `REACH`
 * vizinhos de cada lado e passa de `RATIO` vezes a média deles. A regra é relativa porque o corte
 * entre dois planos escuros pontua pouco: um valor fixo de 0,3 perdia 19 dos 62 cortes da sonda.
 */
const MIN = 0.08;
const RATIO = 4;
const REACH = 3;
/** Piso da média dos vizinhos: numa imagem parada ela é zero, e tudo pareceria um pico. */
const FLOOR = 0.003;

const round = (n, digits = 3) => Number(n.toFixed(digits));

/**
 * Lê a saída do filtro `metadata=print` aos poucos. Devolve `push(texto)` e `frames`, a lista de
 * `{ t, score }` de cada quadro, em segundos.
 */
export function scoreReader() {
  const frames = [];
  let rest = "";
  let t = null;
  return {
    frames,
    push(text) {
      const lines = (rest + text).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        const time = /pts_time:(-?[\d.]+)/.exec(line);
        if (time) {
          t = Number(time[1]);
          continue;
        }
        const score = /lavfi\.scene_score=([\d.]+)/.exec(line);
        if (score && t !== null) frames.push({ t, score: Number(score[1]) });
      }
    },
  };
}

/**
 * Os tempos em que uma tomada nova começa, sem o início do vídeo. O segundo quadro fica de fora: a
 * pontuação é a mudança em relação à mudança anterior, que ele não tem, e todo vídeo que começa em
 * movimento ganharia uma tomada falsa de um quadro.
 */
export function findCuts(frames) {
  const cuts = [];
  for (let i = 2; i < frames.length; i++) {
    const { t, score } = frames[i];
    if (score < MIN) continue;
    let sum = 0;
    let count = 0;
    let peak = true;
    for (let k = Math.max(0, i - REACH); k <= Math.min(frames.length - 1, i + REACH); k++) {
      if (k === i) continue;
      if (frames[k].score > score) peak = false;
      sum += frames[k].score;
      count += 1;
    }
    if (peak && score >= RATIO * Math.max(sum / count, FLOOR)) cuts.push(t);
  }
  return cuts;
}

/** As tomadas numeradas, do início ao fim do vídeo; o fim de uma é o começo da outra. */
export function toTakes(cuts, duration) {
  const edges = [0, ...cuts.filter((t) => t > 0 && t < duration), duration];
  return edges.slice(0, -1).map((start, i) => ({
    numero: i + 1,
    inicioSeg: round(start),
    fimSeg: round(edges[i + 1]),
  }));
}

/**
 * Os tempos dos quadros de uma tomada: `count` espalhados, longe das bordas, ou um a cada
 * `every` segundos quando ela é longa (uma gravação bruta costuma ser uma tomada só).
 */
export function sheetTimes(take, count = 3, every = 10) {
  const { inicioSeg: start, fimSeg: end } = take;
  const length = end - start;
  const n = Math.max(count, Math.ceil(length / every));
  if (n === 1) return [round(start + length / 2, 2)];
  // Numa tomada curta, a folga da borda é 12% dela. Numa gravação longa isso esconderia minutos: a
  // folga é no máximo meio intervalo.
  const pad = Math.min(0.12 * length, every / 2);
  return Array.from({ length: n }, (_, k) =>
    round(start + pad + ((length - 2 * pad) * k) / (n - 1), 2),
  );
}

/**
 * Distribui os quadros das tomadas em folhas de `columns` × `rows`. Uma tomada começa sempre numa
 * coluna múltipla de `group` e não se parte entre folhas, a não ser que não caiba numa folha só.
 * `null` é um lugar vazio.
 */
export function layoutSheets(takes, { columns, rows, group }) {
  const size = columns * rows;
  const sheets = [];
  let cells = [];
  const flush = () => {
    if (cells.length > 0) sheets.push(cells);
    cells = [];
  };
  for (const take of takes) {
    const need = Math.ceil(take.tempos.length / group) * group;
    if (cells.length > 0 && need <= size && cells.length + need > size) flush();
    take.tempos.forEach((t, k) => {
      if (cells.length === size) flush();
      cells.push({ numero: take.numero, t, first: k === 0, take });
    });
    while (cells.length % group !== 0) cells.push(null);
  }
  flush();
  return sheets;
}

/** De quantos em quantos segundos dá para tirar um quadro quando se olha uma pasta inteira. */
const STEPS = [5, 6, 8, 10, 15, 20, 30, 45, 60, 90, 120];

/**
 * As folhas de muitos vídeos juntos, em no máximo `max`: o intervalo entre os quadros cresce até
 * caber. Cada vídeo tem pelo menos três quadros, então vídeo demais passa do teto mesmo assim.
 */
export function planGallery(videos, layout, max) {
  let plan = null;
  for (const every of STEPS) {
    const takes = videos.map((video) => ({ ...video, tempos: sheetTimes(video, 3, every) }));
    plan = { every, sheets: layoutSheets(takes, layout) };
    if (plan.sheets.length <= max) break;
  }
  return plan;
}

/** Um tempo no nome do arquivo, na ordem alfabética do tempo: 12,4 s vira `012.4`. */
export const fileTime = (seconds) => seconds.toFixed(1).padStart(5, "0");
