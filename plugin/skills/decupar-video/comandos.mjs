// Os comandos da skill `decupar-video`: ver, cortar e mandar os clipes de uma tarefa do DeckDoo.
//
// Sem dependências: só módulos `node:` e o `ffmpeg`/`ffprobe` (os que o preparo baixou ou os do PATH). A saída de
// cada comando é um JSON no stdout; o progresso e os erros vão para o stderr. Os que falam com o DeckDoo usam o
// passe que `tarefa <numero> --codigo <codigo>` trocou e guardou, e que nunca é impresso. Com `--tarefa`, os
// demorados avisam o andamento sozinhos e param se a pessoa cancelar a tarefa no DeckDoo.
//
// O que é exportado além do `main` serve a uma ferramenta interna do DeckDoo.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, open, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import {
  fileTime,
  findCuts,
  layoutSheets,
  planGallery,
  scoreReader,
  sheetTimes,
  toTakes,
} from "./tomadas.mjs";

export const RIGHTS = ["own", "ai_generated", "licensed", "cc", "reference_only"];
const CONTENT_TYPES = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };
const MIN_PIECE_SECONDS = 1;
/** O que o `videos` tenta abrir; o ffprobe é quem diz se dá para ler. */
const VIDEO_EXTENSIONS =
  ".mp4 .mov .m4v .mkv .webm .avi .mts .m2ts .ts .mxf .mpg .mpeg .wmv .3gp .braw".split(" ");
/** A pasta de trabalho dentro da pasta da pessoa: o `videos` não entra nela. */
const WORK_FOLDER = "_deckdoo";
/** Quantos programas ao mesmo tempo nas tarefas curtas (medir um arquivo, tirar um quadro). */
const PARALLEL = 4;
/** De quanto em quanto tempo um comando demorado dá notícia. A tela chama de quieta após 5 min. */
const HEARTBEAT_MS = Number(process.env.DECKDOO_BATIDA_MS) || 60_000;
/** Pixels por segundo que o `preparar` processa, com folga: só para estimar o tempo dele. */
const PREPARE_PIXELS_PER_SECOND = 400e6;

export class CliError extends Error {
  constructor(message, code = null) {
    super(message);
    this.code = code;
  }
}

export const log = (text) => process.stderr.write(`${text}\n`);
/** Os campos que são caminhos: saem com `/`, que serve no Windows e não se perde num terminal. */
const PATH_KEYS = ["arquivo", "leve", "listaDeTomadas", "imagem", "pasta", "apagada"];
const withSlashes = (key, value) =>
  path.sep === "\\" && PATH_KEYS.includes(key) && typeof value === "string"
    ? value.replaceAll("\\", "/")
    : value;
/** JSON que se lê sem gastar linha à toa: listas e objetos sem nada dentro ficam numa linha só. */
const compact = (value) =>
  JSON.stringify(value, withSlashes, 2).replace(/\[[^[\]{}]*\]|\{[^[\]{}]*\}/g, (part) =>
    part.replace(/\n\s*/g, " "),
  );
export const out = (value) => process.stdout.write(`${compact(value)}\n`);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const round = (n, digits = 3) => Number(n.toFixed(digits));

/** `fn` em cada item, até `PARALLEL` por vez, na ordem de entrada. */
async function mapPool(items, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return results;
}

/* ---------------- Argumentos ---------------- */

/** `--opcao valor` e posicionais; qualquer `--opcao` fora de `allowed` é erro. */
export function parseArgs(argv, allowed) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const name = token.slice(2);
    if (!allowed.includes(name)) throw new CliError(`Opção desconhecida: --${name}`);
    const value = argv[++i];
    if (value === undefined) throw new CliError(`A opção --${name} pede um valor.`);
    options[name] = value;
  }
  return { positional, options };
}

export function requireOption(options, name) {
  if (!options[name]) throw new CliError(`Falta a opção --${name}.`);
  return options[name];
}

export function numberOption(options, name, fallback) {
  if (options[name] === undefined) return fallback;
  const n = Number(options[name]);
  if (!Number.isFinite(n) || n <= 0)
    throw new CliError(`--${name} precisa ser um número maior que 0.`);
  return n;
}

/* ---------------- ffmpeg e ffprobe ---------------- */

/** Onde o preparo (`preparo/`) guardou os programas que baixou, ou `null` se usa os do computador. */
let downloaded;
function downloadedFolder() {
  if (downloaded !== undefined) return downloaded;
  try {
    downloaded = readFileSync(path.join(dataFolder(), "programas.txt"), "utf8").trim() || null;
  } catch {
    downloaded = null;
  }
  return downloaded;
}

/** O programa que o preparo baixou ou, se ele não está lá, o do PATH. */
function locate(program) {
  const folder = downloadedFolder();
  if (folder === null || !["ffmpeg", "ffprobe"].includes(program)) return program;
  const file = path.join(folder, process.platform === "win32" ? `${program}.exe` : program);
  return existsSync(file) ? file : program;
}

/** O sistema não achou o programa ou não deixou abrir: foi apagado, bloqueado, ou nunca existiu. */
const CANNOT_OPEN = ["ENOENT", "EACCES", "EPERM", "UNKNOWN"];

/** Encerra o programa em curso quando a tarefa fecha no DeckDoo (`withTask`). */
const stop = new AbortController();

/**
 * Roda um programa sem shell; devolve o stdout, ou lança com o fim do stderr. Com `onText`, o
 * stdout vai sendo entregue e não fica na memória.
 */
export function run(program, args, onText = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(locate(program), args, {
      stdio: ["ignore", "pipe", "pipe"],
      signal: stop.signal,
    });
    const stdout = [];
    const stderr = [];
    if (onText) child.stdout.setEncoding("utf8").on("data", onText);
    else child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", (err) => {
      if (stop.signal.aborted) return reject(stop.signal.reason);
      reject(
        new CliError(
          `Não consegui rodar ${program}: ${err.message}`,
          CANNOT_OPEN.includes(err.code) ? "TOOL_MISSING" : null,
        ),
      );
    });
    child.on("close", (status) => {
      if (stop.signal.aborted) return reject(stop.signal.reason);
      const text = Buffer.concat(stdout).toString("utf8");
      if (status === 0) return resolve(text);
      const tail = Buffer.concat(stderr).toString("utf8").trim().split("\n").slice(-6).join("\n");
      reject(new CliError(`${program} saiu com código ${status}.\n${tail}`));
    });
  });
}

const ffmpeg = (args) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

/** `30000/1001` em número; 0 quando o ffprobe não sabe (`0/0`). */
function rate(text) {
  const [a, b = 1] = String(text ?? "0")
    .split("/")
    .map(Number);
  return b > 0 && Number.isFinite(a / b) ? a / b : 0;
}

/** Duração, tamanho como aparece na tela (com a rotação do celular aplicada), ritmo e codec. */
export async function probe(file) {
  const raw = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate" +
      ":stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate",
    "-of",
    "json",
    file,
  ]);
  const info = JSON.parse(raw);
  // Uma capa de música também é uma faixa de vídeo; não conta.
  const video = (info.streams ?? []).find(
    (s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1,
  );
  const duration = Number(info.format?.duration);
  if (!video || !Number.isFinite(duration) || duration <= 0) {
    throw new CliError(
      `${file} não parece um vídeo (o ffprobe não achou imagem ou duração).`,
      "NO_PICTURE",
    );
  }
  const rotation = Number(
    video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ??
      video.tags?.rotate ??
      0,
  );
  const turned = Math.abs(rotation) % 180 === 90;
  const fps = rate(video.avg_frame_rate) || rate(video.r_frame_rate);
  return {
    duration,
    width: (turned ? video.height : video.width) ?? null,
    height: (turned ? video.width : video.height) ?? null,
    codec: video.codec_name ?? null,
    fps,
    // Gravação de tela e de celular: os quadros não têm intervalo fixo.
    variableRate: fps === 0 || Math.abs(rate(video.r_frame_rate) - fps) / fps > 0.02,
  };
}

export async function requireFile(file) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new CliError(`Arquivo não encontrado: ${file}`);
  return path.resolve(file);
}

/* ---------------- videos ---------------- */

/** Os vídeos de uma pasta e das de dentro, na ordem do nome. */
async function listVideos(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  const found = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
    if (entry.name.startsWith(".") || entry.name === WORK_FOLDER || entry.name === "node_modules")
      continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await listVideos(full)));
    else if (VIDEO_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) found.push(full);
  }
  return found;
}

/**
 * Os vídeos de uma linha de comando: arquivos soltos, ou uma pasta. Cada um tem o número da ordem,
 * que na pasta é o mesmo que o `videos` mostra. `many` diz que os tempos precisam do número.
 */
async function resolveVideos(positional) {
  const [first] = positional;
  if (positional.length === 1 && (await stat(first).catch(() => null))?.isDirectory()) {
    const files = await listVideos(path.resolve(first));
    if (files.length === 0) throw new CliError(`Nenhum vídeo em ${path.resolve(first)}.`);
    return { many: true, videos: files.map((file, i) => ({ numero: i + 1, file })) };
  }
  const videos = [];
  for (const file of positional) {
    videos.push({ numero: videos.length + 1, file: await requireFile(file) });
  }
  return { many: videos.length > 1, videos };
}

/** De qual vídeo é o pedaço `item` (`3:61.5-70`); com um vídeo só, o número é dispensável. */
function videoOf(item, { many, videos }, where) {
  if (!many && item?.video === undefined) return videos[0];
  if (item?.video === undefined) {
    throw new CliError(`${where}: diga de qual vídeo é, com o número na frente: 3:61.5-70.`);
  }
  const video = videos.find((candidate) => candidate.numero === item.video);
  if (!video) throw new CliError(`${where}: não há o vídeo ${item.video}.`);
  return video;
}

async function cmdVideos(argv) {
  const { positional } = parseArgs(argv, []);
  const [target] = positional;
  if (!target || positional.length > 1) throw new CliError("Uso: videos <pasta>");
  const folder = path.resolve(target);
  if (!(await stat(folder).catch(() => null))?.isDirectory()) {
    throw new CliError(`Pasta não encontrada: ${folder}`);
  }
  const files = await listVideos(folder);
  // Um arquivo que não abre não para os outros: vai para `ignorados`, com o motivo.
  const skipped = [];
  const read = await mapPool(files, async (file, index) => {
    const numero = index + 1;
    try {
      const info = await probe(file);
      return {
        numero,
        arquivo: file,
        duracaoSeg: round(info.duration),
        bytes: (await stat(file)).size,
        largura: info.width,
        altura: info.height,
        quadrosPorSeg: round(info.fps, 2),
        codec: info.codec,
        // Quanto o `preparar` deve levar, para decidir se ele vale a pena.
        preparoSeg: Math.ceil(
          (info.width * info.height * (info.fps || 30) * info.duration) / PREPARE_PIXELS_PER_SECOND,
        ),
      };
    } catch (err) {
      if (err.code === "TOOL_MISSING") throw err;
      skipped.push({
        numero,
        arquivo: file,
        motivo: err.code === "NO_PICTURE" ? "sem imagem" : "não abre (corrompido ou formato novo)",
      });
      return null;
    }
  });
  const videos = read.filter(Boolean);
  out({
    pasta: folder,
    videos,
    ignorados: skipped.sort((a, b) => a.numero - b.numero),
    duracaoTotalSeg: round(videos.reduce((sum, v) => sum + v.duracaoSeg, 0)),
    preparoTotalSeg: videos.reduce((sum, v) => sum + v.preparoSeg, 0),
    bytesTotal: videos.reduce((sum, v) => sum + v.bytes, 0),
  });
}

/* ---------------- preparar ---------------- */

/**
 * Uma passada no original: o vídeo leve (480 px no lado maior, os mesmos quadros e tempos) e a
 * lista de tomadas. Os cortes são procurados no ritmo original, com a imagem já reduzida: a 15
 * quadros por segundo a regra perdia 6 dos 62 cortes da sonda.
 */
async function prepareVideo(file, folder) {
  const info = await probe(file);
  await mkdir(folder, { recursive: true });
  const light = path.join(folder, "leve.mp4");
  const reader = scoreReader();
  await run(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      file,
      "-map",
      "0:V:0",
      "-vf",
      `${fitFilter(480)},select='gte(scene,0)',metadata=print:file=-`,
      "-fps_mode",
      "passthrough",
      "-map_metadata",
      "-1",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "28",
      "-g",
      "15",
      "-pix_fmt",
      "yuv420p",
      light,
    ],
    reader.push,
  );
  reader.push("\n");
  if (reader.frames.length === 0) throw new CliError(`${file}: o ffmpeg não leu nenhum quadro.`);
  const takes = toTakes(findCuts(reader.frames), info.duration);
  const list = path.join(folder, "tomadas.json");
  await writeFile(list, `${compact(takes)}\n`);
  return {
    arquivo: file,
    leve: light,
    duracaoSeg: round(info.duration),
    listaDeTomadas: list,
    tomadas: takes,
  };
}

async function cmdPreparar(argv) {
  const { positional, options } = parseArgs(argv, ["saida", "tarefa", "marca"]);
  if (positional.length === 0) {
    throw new CliError(
      "Uso: preparar <video...> --saida <pasta> [--tarefa <taskId> --marca <brandId>]",
    );
  }
  const root = path.resolve(requireOption(options, "saida"));
  const files = [];
  for (const file of positional) files.push(await requireFile(file));
  const videos = [];
  const failed = [];
  await withTask(options, "reading", files.length, async (advance) => {
    for (const [index, file] of files.entries()) {
      log(`Preparando ${index + 1}/${files.length}: ${path.basename(file)}`);
      const name = slug(path.basename(file, path.extname(file))) || "video";
      const folder = path.join(root, `${String(index + 1).padStart(2, "0")}-${name}`);
      try {
        videos.push(await prepareVideo(file, folder));
      } catch (err) {
        // Um vídeo que não se lê não para os outros.
        if (stop.signal.aborted || files.length === 1) throw err;
        failed.push({ arquivo: file, motivo: err.message.split("\n")[0] });
      }
      await advance(index + 1);
    }
  });
  out({ videos, falharam: failed });
}

/* ---------------- folhas ---------------- */

/** O arquivo de fonte do `drawtext`, ou `null` sem ele (a folha sai sem os tempos escritos). */
async function findLabelFont() {
  const filters = await run("ffmpeg", ["-hide_banner", "-filters"]).catch(() => "");
  if (!/\bdrawtext\b/.test(filters)) return null;
  const candidates = [
    "C:/Windows/Fonts/arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ];
  for (const font of candidates) {
    if (!(await stat(font).catch(() => null))) continue;
    // Prova com um quadro de cor: o filtro existe, mas a fonte pode não carregar.
    const ok = await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:d=0.1",
      "-vf",
      `drawtext=fontfile='${filterPath(font)}':text=0:fontsize=12:fontcolor=white`,
      "-frames:v",
      "1",
      "-f",
      "null",
      "-",
    ])
      .then(() => true)
      .catch(() => false);
    if (ok) return font;
  }
  return null;
}

/** Caminho dentro de um filtro do ffmpeg: o `:` do disco precisa de escape. */
const filterPath = (file) => file.replace(/\\/g, "/").replace(/:/g, "\\:");

/** Reduz para caber em `side` no lado maior, sem nunca aumentar, com os dois lados pares. */
const fitFilter = (side) =>
  `scale='if(gte(iw,ih),trunc(min(iw,${side})/2)*2,-2)':'if(gte(iw,ih),-2,trunc(min(ih,${side})/2)*2)'`;

/** O texto no canto do quadro; sem fonte, nada. */
const labelFilter = (font, text, color = "white") =>
  font
    ? `,drawtext=fontfile='${filterPath(font)}':text='${text}':x=5:y=5:fontsize=17:` +
      `fontcolor=${color}:box=1:boxcolor=black@0.7:boxborderw=4`
    : "";

/** Um quadro no tempo `t`. No fim do arquivo pode não haver quadro depois dele: recua um pouco. */
async function grabFrame(file, t, filter, target) {
  for (const back of [0, 0.15, 0.5, 1.5]) {
    await ffmpeg([
      "-ss",
      String(round(Math.max(0, t - back))),
      "-i",
      file,
      "-map",
      "0:V:0",
      "-frames:v",
      "1",
      "-vf",
      filter,
      "-q:v",
      "3",
      target,
    ]);
    if (await stat(target).catch(() => null)) return;
  }
  throw new CliError(`Não consegui tirar um quadro em ${t}s de ${file}.`);
}

/**
 * As tomadas do `--tomadas`: a lista do `preparar`, ou uma escolhida por quem olhou as folhas. Com
 * vários vídeos, a tomada leva o número do vídeo.
 */
async function readTakes(raw, only, source) {
  const parsed = await readJson(raw, "tomadas");
  let list = Array.isArray(parsed) ? parsed : parsed?.tomadas;
  if (!Array.isArray(list) || list.length === 0) throw new CliError("--tomadas está vazio.");
  if (only !== undefined) {
    const wanted = only.split(",").map(Number);
    const missing = wanted.filter((n) => !list.some((item) => item?.numero === n));
    if (missing.length > 0) throw new CliError(`--so: não há a tomada ${missing.join(", ")}.`);
    list = list.filter((item) => wanted.includes(item.numero));
  }
  const takes = [];
  for (const [index, item] of list.entries()) {
    const where = `Tomada ${index + 1}`;
    const video = videoOf(item, source, where);
    video.info ??= await probe(video.file);
    const { duration } = video.info;
    const inicioSeg = Number(item?.inicioSeg);
    const fimSeg = Number(item?.fimSeg);
    if (!(inicioSeg >= 0 && fimSeg > inicioSeg && inicioSeg < duration)) {
      throw new CliError(`${where}: inicioSeg e fimSeg não formam um pedaço do vídeo.`);
    }
    takes.push({
      numero: source.many ? video.numero : (item.numero ?? index + 1),
      file: video.file,
      inicioSeg,
      fimSeg: Math.min(fimSeg, duration),
    });
  }
  return takes;
}

/**
 * O tamanho de cada quadro e a grade da folha. Vídeos deitados e em pé podem vir juntos: a maioria
 * decide a grade, e o quadro entra inteiro nela, com faixas pretas.
 */
function sheetLayout(infos) {
  const upright = infos.filter((info) => info.width < info.height).length;
  const wide = upright * 2 <= infos.length;
  const { width, height } = infos.find((info) => info.width >= info.height === wide) ?? infos[0];
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return {
    cell: wide
      ? { w: 256, h: even((256 * height) / width) }
      : { w: even((256 * width) / height), h: 256 },
    grid: { columns: wide ? 6 : 12, rows: wide ? 8 : 4, group: 3 },
  };
}

/**
 * Desenha as folhas: em cada tomada, o número e o tempo dela no primeiro quadro, em amarelo, e o
 * tempo de cada um nos outros. `kind` diz de que é o número (`tomadas` ou `videos`), e `advance`
 * recebe quantas tomadas já apareceram inteiras.
 */
async function drawSheets(sheets, { cell, grid }, folder, kind, advance) {
  const font = await findLabelFont();
  if (!font) log("Aviso: sem drawtext/fonte nesta build do ffmpeg; as folhas saem sem os números.");
  await mkdir(folder, { recursive: true });
  const fit =
    `scale=${cell.w}:${cell.h}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
    `pad=${cell.w}:${cell.h}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
  const result = [];
  let finished = 0;
  for (const [index, cells] of sheets.entries()) {
    const work = path.join(folder, ".tmp-folhas");
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    try {
      await mapPool(cells, async (item, k) => {
        const target = path.join(work, `q${String(k + 1).padStart(3, "0")}.jpg`);
        if (item === null) {
          const blank = `color=c=black:s=${cell.w}x${cell.h}`;
          return ffmpeg(["-f", "lavfi", "-i", blank, "-frames:v", "1", target]);
        }
        const label = item.first
          ? labelFilter(
              font,
              `${item.numero}  ${item.take.inicioSeg.toFixed(2)}-${item.take.fimSeg.toFixed(2)}`,
              "yellow",
            )
          : labelFilter(font, `${item.t.toFixed(2)}`);
        await grabFrame(item.take.file, item.t, fit + label, target);
      });
      const image = path.join(folder, `tomadas-${String(index + 1).padStart(3, "0")}.jpg`);
      const rows = Math.ceil(cells.length / grid.columns);
      await ffmpeg([
        "-framerate",
        "1",
        "-i",
        path.join(work, "q%03d.jpg"),
        "-vf",
        `tile=${grid.columns}x${rows}:padding=4:margin=4:color=white`,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        image,
      ]);
      log(`Folha ${index + 1}/${sheets.length}`);
      result.push({
        imagem: image,
        [kind]: [...new Set(cells.filter(Boolean).map((item) => item.numero))],
      });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
    finished += cells.filter((item) => item !== null && item.t === item.take.tempos.at(-1)).length;
    await advance(finished);
  }
  return { temposNaImagem: font !== null, folhas: result };
}

/** Folhas das tomadas escolhidas, com `count` quadros cada: para achar as bordas e os defeitos. */
async function takeSheets(source, folder, options, count) {
  const takes = (await readTakes(options.tomadas, options.so, source)).map((take) => ({
    ...take,
    tempos: sheetTimes(take, count),
  }));
  const layout = sheetLayout(source.videos.map((video) => video.info).filter(Boolean));
  const sheets = layoutSheets(takes, layout.grid);
  await withTask(options, "choosing", takes.length, async (advance) => {
    out(await drawSheets(sheets, layout, folder, source.many ? "videos" : "tomadas", advance));
  });
}

/** Uma olhada em muitos vídeos de uma vez, direto dos originais e em poucas folhas. */
async function gallerySheets(source, folder, options) {
  const skipped = [];
  const takes = (
    await mapPool(source.videos, async ({ numero, file }) => {
      try {
        const info = await probe(file);
        return { numero, file, info, inicioSeg: 0, fimSeg: info.duration };
      } catch (err) {
        if (err.code === "TOOL_MISSING") throw err;
        skipped.push({ numero, arquivo: file, motivo: err.message.split("\n")[0] });
        return null;
      }
    })
  ).filter(Boolean);
  if (takes.length === 0) throw new CliError("Nenhum desses vídeos abre.");
  const layout = sheetLayout(takes.map((take) => take.info));
  const max = Math.round(numberOption(options, "maximo", 12));
  const { every, sheets } = planGallery(takes, layout.grid, max);
  await withTask(options, "reading", takes.length, async (advance) => {
    const drawn = await drawSheets(sheets, layout, folder, "videos", advance);
    out({ intervaloSeg: every, ...drawn, ignorados: skipped });
  });
}

async function cmdFolhas(argv) {
  const { positional, options } = parseArgs(argv, [
    "saida",
    "janela",
    "quadros",
    "tomadas",
    "so",
    "maximo",
    "tarefa",
    "marca",
  ]);
  if (positional.length === 0) {
    throw new CliError(
      "Uso: folhas <pasta|video...> --saida <pasta> [--maximo <folhas>=12]" +
        " | folhas <pasta|video...> --tomadas <lista> [--so <n,n>] [--quadros <n>=3]" +
        " | folhas <video> [--janela <seg>=60] [--quadros <n>=12]" +
        " (com [--tarefa <taskId> --marca <brandId>] nas duas primeiras)",
    );
  }
  const source = await resolveVideos(positional);
  const folder = path.resolve(requireOption(options, "saida"));
  if (options.tomadas !== undefined) {
    const count = Math.round(numberOption(options, "quadros", 3));
    return takeSheets(source, folder, options, Math.min(count, 48));
  }
  if (source.many) return gallerySheets(source, folder, options);
  const [{ file }] = source.videos;
  const windowSeconds = numberOption(options, "janela", 60);
  const count = Math.round(numberOption(options, "quadros", 12));
  const { duration } = await probe(file);
  const font = await findLabelFont();
  if (!font)
    log("Aviso: sem drawtext/fonte nesta build do ffmpeg; as folhas saem sem os tempos escritos.");

  await mkdir(folder, { recursive: true });
  const work = path.join(folder, ".tmp-folhas");
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });

  const sheets = [];
  try {
    const total = Math.ceil(duration / windowSeconds - 1e-9);
    for (let w = 0; w < total; w++) {
      const start = w * windowSeconds;
      const end = Math.min(start + windowSeconds, duration);
      // Um quadro no meio de cada fatia igual da janela.
      const times = Array.from({ length: count }, (_, k) =>
        round(start + ((k + 0.5) * (end - start)) / count, 2),
      );
      await mapPool(times, (t, k) =>
        grabFrame(
          file,
          t,
          `scale='if(gte(iw,ih),320,-2)':'if(gte(iw,ih),-2,320)'${labelFilter(font, `${t}s`)}`,
          path.join(work, `q${String(k + 1).padStart(3, "0")}.jpg`),
        ),
      );
      const columns = Math.min(count, 4);
      const rows = Math.ceil(count / columns);
      const image = path.join(folder, `folha-${String(w + 1).padStart(3, "0")}.jpg`);
      await ffmpeg([
        "-framerate",
        "1",
        "-i",
        path.join(work, "q%03d.jpg"),
        "-vf",
        `tile=${columns}x${rows}:padding=4:margin=4:color=black`,
        "-frames:v",
        "1",
        "-q:v",
        "3",
        image,
      ]);
      log(`Folha ${w + 1}/${total}: ${round(start, 2)}s a ${round(end, 2)}s`);
      sheets.push({
        imagem: image,
        inicioSeg: round(start, 2),
        fimSeg: round(end, 2),
        quadros: times,
      });
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  out({ duracaoSeg: round(duration), temposNaImagem: font !== null, folhas: sheets });
}

/* ---------------- cortar ---------------- */

const slug = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

/** Um pedaço escrito como tempo, com o número do vídeo na frente quando são vários. */
const PIECE = /^\s*(?:(\d+):)?([\d.]+)-([\d.]+)\s*$/;

/**
 * Uma lista de pedaços: tempos (`1.25-2.46,6-7.1`, ou `3:1.25-2.46` com vários vídeos), um JSON na
 * linha de comando ou o caminho de um arquivo JSON. Os tempos existem porque aspas de JSON se perdem
 * em alguns terminais do Windows.
 */
async function readJson(raw, name) {
  const parts = raw.split(",").map((part) => PIECE.exec(part));
  if (parts.every(Boolean)) {
    return parts.map(([, video, start, end]) => ({
      ...(video === undefined ? {} : { video: Number(video) }),
      inicioSeg: Number(start),
      fimSeg: Number(end),
    }));
  }
  try {
    return JSON.parse(/^\s*[[{]/.test(raw) ? raw : await readFile(raw, "utf8"));
  } catch {
    throw new CliError(
      `--${name} precisa ser tempos (1.25-2.46,6-7.1 ou 3:1.25-2.46), um JSON ou o caminho de um arquivo JSON.`,
    );
  }
}

async function cmdCortar(argv) {
  const { positional, options } = parseArgs(argv, ["pedacos", "saida", "lado", "tarefa", "marca"]);
  if (positional.length === 0) {
    throw new CliError(
      "Uso: cortar <pasta|video...> --pedacos <lista> --saida <pasta> [--lado <px>]" +
        " [--tarefa <taskId> --marca <brandId>]",
    );
  }
  const source = await resolveVideos(positional);
  const folder = path.resolve(requireOption(options, "saida"));
  const side = options.lado === undefined ? null : Math.round(numberOption(options, "lado", 0));
  const pieces = await readJson(requireOption(options, "pedacos"), "pedacos");
  if (!Array.isArray(pieces) || pieces.length === 0) throw new CliError("--pedacos está vazio.");

  // Dois vídeos com o mesmo nome em pastas diferentes: o número separa os cortes de cada um.
  const nameOf = (file) => slug(path.basename(file, path.extname(file))) || "video";
  const homonym = ({ numero, file }) =>
    source.videos.some((other) => other.numero !== numero && nameOf(other.file) === nameOf(file));
  const names = new Set();
  const plan = [];
  for (const [index, piece] of pieces.entries()) {
    const start = Number(piece?.inicioSeg);
    const end = Number(piece?.fimSeg);
    const where = `Pedaço ${index + 1}`;
    const video = videoOf(piece, source, where);
    video.info ??= await probe(video.file);
    const { duration, fps, variableRate } = video.info;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throw new CliError(`${where}: inicioSeg e fimSeg precisam ser números.`);
    }
    if (start < 0 || end > duration + 0.05) {
      throw new CliError(
        `${where}: ${start}s a ${end}s está fora do vídeo (dura ${round(duration)}s).`,
      );
    }
    if (end - start < MIN_PIECE_SECONDS - 0.001) {
      throw new CliError(`${where}: precisa de pelo menos ${MIN_PIECE_SECONDS}s (início < fim).`);
    }
    // Sem nome, o arquivo diz de onde veio e que momento é: quem recomeça uma tarefa lê isso.
    const base =
      (typeof piece.nome === "string" && slug(piece.nome)) ||
      `${nameOf(video.file)}${homonym(video) ? `-v${video.numero}` : ""}` +
        `_${fileTime(start)}-${fileTime(end)}`;
    if (names.has(base)) throw new CliError(`${where}: o nome "${base}" repete outro pedaço.`);
    names.add(base);
    const target = path.join(folder, `${base}.mp4`);
    plan.push({ file: video.file, fps, variableRate, start, end, target });
  }

  await mkdir(folder, { recursive: true });
  const files = [];
  await withTask(options, "cutting", plan.length, async (advance) => {
    for (const [index, item] of plan.entries()) {
      log(`Cortando ${index + 1}/${plan.length}: ${item.start}s a ${item.end}s`);
      // Os cortes são contados em quadros. O meio quadro de recuo faz o primeiro ser o do tempo
      // pedido, e o total exato não deixa entrar o primeiro da tomada seguinte. O `-ss` antes do
      // `-i` vai direto ao ponto (um corte aos 20 minutos cai de 12 s para menos de meio), e
      // continua exato, porque o trecho é recodificado.
      const { file, fps, variableRate } = item;
      const frames = Math.max(1, Math.round((item.end - item.start) * fps));
      const exact = variableRate
        ? ["-t", String(round(item.end - item.start))]
        : ["-t", String(round((frames + 0.4) / fps, 6)), "-frames:v", String(frames)];
      await ffmpeg([
        "-ss",
        String(variableRate ? item.start : round(Math.max(0, item.start - 0.5 / fps), 6)),
        "-i",
        file,
        "-map",
        "0:V:0",
        "-map",
        "0:a:0?",
        ...exact,
        // O arquivo do celular traz o lugar da gravação nos dados; o trecho não leva.
        "-map_metadata",
        "-1",
        ...(side === null ? [] : ["-vf", fitFilter(side)]),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        item.target,
      ]);
      const info = await probe(item.target);
      files.push({
        arquivo: item.target,
        inicioSeg: item.start,
        fimSeg: item.end,
        duracaoSeg: round(info.duration),
        bytes: (await stat(item.target)).size,
      });
      await advance(index + 1);
    }
  });
  out({ pedacos: files });
}

/* ---------------- O passe da tarefa ---------------- */

/** O DeckDoo de verdade. Em desenvolvimento, `DECKDOO_MCP_URL` aponta para outro. */
const PRODUCTION_URL = "https://studio.deckdoo.com/mcp";
const TASK_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** O que dizer à pessoa quando a tarefa não abre, ou para no meio. */
const COPY_AGAIN =
  'Peça à pessoa para clicar em "Copiar o texto" na tarefa, no DeckDoo, e colar aqui.';
const REFUSALS = {
  TASK_CODE_INVALID: `Este código já foi usado, venceu ou foi trocado por um mais novo. ${COPY_AGAIN}`,
  PASS_INVALID: `O acesso a esta tarefa venceu ou passou para outra conversa. ${COPY_AGAIN}`,
  TASK_CLOSED:
    "Esta tarefa já terminou ou foi cancelada. Para continuar, é preciso criar outra no DeckDoo.",
  PLUGIN_OUTDATED:
    "O DeckDoo instalado neste Claude está antigo para esta tarefa. É preciso instalar a versão nova;" +
    " o código continua valendo.",
  TOO_MANY_ATTEMPTS: `Houve muitas tentativas com código errado. Espere 10 minutos. ${COPY_AGAIN}`,
};

/** O passe em uso neste comando (`{ taskId, servidor, passe }`), ou `null`. */
let pass = null;

/** A pasta de dados do DeckDoo neste computador. O preparo grava nela; as duas contas são a mesma. */
function dataFolder() {
  return (
    process.env.DECKDOO_DADOS ||
    (process.platform === "win32"
      ? path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
          "DeckDoo",
        )
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Application Support", "DeckDoo")
        : path.join(
            process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"),
            "deckdoo",
          ))
  );
}

/**
 * Onde os passes ficam: na pasta de dados da pessoa, e não na dos vídeos, que pode estar num Drive
 * compartilhado.
 */
const passFolder = () => path.join(dataFolder(), "passes");

const passFile = (taskId) => path.join(passFolder(), `${taskId}.json`);

/** O código sem caixa, espaço ou traço, em hash: só para reconhecer um texto já usado. */
const codeMark = (code) =>
  createHash("sha256").update(code.toUpperCase().replace(/[\s-]/g, "")).digest("hex");

/** Os passes guardados que ainda valem, do que vence por último ao primeiro. Apaga os vencidos. */
async function savedPasses() {
  const names = await readdir(passFolder()).catch(() => []);
  const saved = [];
  for (const name of names) {
    const taskId = path.basename(name, ".json");
    if (!TASK_ID.test(taskId)) continue;
    try {
      const item = JSON.parse(await readFile(passFile(taskId), "utf8"));
      if (Date.parse(item.venceEm) > Date.now()) saved.push({ ...item, taskId });
      else await rm(passFile(taskId), { force: true });
    } catch {
      // arquivo pela metade: a troca de um código novo escreve por cima
    }
  }
  return saved.sort((a, b) => Date.parse(b.venceEm) - Date.parse(a.venceEm));
}

async function pluginVersion() {
  const manifest = new URL("../../.claude-plugin/plugin.json", import.meta.url);
  try {
    return String(JSON.parse(await readFile(manifest, "utf8")).version ?? "");
  } catch {
    return "";
  }
}

/** Troca o código pelo passe, guarda-o e o deixa em uso. Só o servidor sabe se o código vale. */
async function tradeCode(number, code, servidor) {
  let res;
  try {
    res = await fetch(new URL("/api/local-tasks/open", servidor), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ number, code, version: await pluginVersion() }),
    });
  } catch (err) {
    throw unreachable(servidor, err);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const refusal = body.code ?? null;
    throw new CliError(REFUSALS[refusal] ?? `O DeckDoo respondeu HTTP ${res.status}.`, refusal);
  }
  if (!TASK_ID.test(body.taskId ?? "") || !body.pass) {
    throw new CliError("O DeckDoo respondeu algo que este plugin não entende.");
  }
  const saved = {
    numero: number,
    codigo: codeMark(code),
    servidor,
    passe: body.pass,
    venceEm: body.expiresAt,
  };
  await mkdir(passFolder(), { recursive: true, mode: 0o700 });
  await writeFile(passFile(body.taskId), JSON.stringify(saved), { mode: 0o600 });
  pass = { ...saved, taskId: body.taskId };
}

/* ---------------- MCP ---------------- */

const unreachable = (url, err) =>
  new CliError(
    `Não consegui falar com o DeckDoo (${new URL(url).host}). Confira a internet e tente de novo.` +
      ` (${err.cause?.code ?? err.message})`,
    "UNREACHABLE",
  );

/** Outro acesso, para fora de uma tarefa. O plugin do cliente nunca o define. */
let access = null;
export function useAccess(value) {
  access = value;
}

/** A quem se fala e com que credencial. */
export function mcpConfig() {
  if (pass) return { url: pass.servidor, key: pass.passe };
  if (access) return access;
  throw new CliError(
    `Este computador não tem acesso ao DeckDoo: falta o código da tarefa. ${COPY_AGAIN}`,
    "NO_ACCESS",
  );
}

/** A resposta do `/mcp`: JSON puro, ou SSE (`text/event-stream`) com a mensagem do mesmo `id`. */
function parseRpc(contentType, body, id) {
  if (!contentType.includes("text/event-stream")) return JSON.parse(body);
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    const message = JSON.parse(data);
    if (message.id === id && (message.result !== undefined || message.error !== undefined)) {
      return message;
    }
  }
  throw new CliError("A resposta SSE do /mcp veio sem a mensagem esperada.");
}

let nextRpcId = 1;

/**
 * As partes sobem pelo endereço local em HTTPS, assinado por uma autoridade que só o sistema
 * conhece (a do Caddy). Sem isto o `fetch` para em `fetch failed`, a não ser com uma opção do Node
 * que ninguém teria ligado.
 */
function trustSystemCertificates() {
  if (!tls.getCACertificates || !tls.setDefaultCACertificates) return;
  const all = [...tls.getCACertificates("default"), ...tls.getCACertificates("system")];
  tls.setDefaultCACertificates([...new Set(all)]);
}

/** Chama uma ferramenta; devolve `{ data, text, isError }` sem lançar por `isError`. */
export async function callToolRaw(name, args) {
  const { url, key } = mcpConfig();
  const id = nextRpcId++;
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
  } catch (err) {
    throw unreachable(url, err);
  }
  const body = await res.text();
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok) {
    let code = null;
    try {
      code = JSON.parse(body).code ?? null;
    } catch {
      // corpo que não é JSON: fica só o status
    }
    // O passe morreu: guardá-lo só faria o próximo comando parar no mesmo lugar.
    if (code === "PASS_INVALID" && pass) await rm(passFile(pass.taskId), { force: true });
    throw new CliError(
      REFUSALS[code] ?? `O /mcp respondeu HTTP ${res.status}${code ? ` (${code})` : ""}.`,
      code,
    );
  }
  const message = parseRpc(contentType, body, id);
  if (message.error) {
    throw new CliError(
      `Erro JSON-RPC ${message.error.code}: ${message.error.message}`,
      "RPC_ERROR",
    );
  }
  const result = message.result ?? {};
  return {
    data: result.structuredContent ?? {},
    text: result.content?.[0]?.text ?? "",
    isError: result.isError === true,
  };
}

export async function callTool(name, args) {
  const result = await callToolRaw(name, args);
  if (result.isError) {
    const code = result.data.code ?? result.data.error ?? "TOOL_ERROR";
    throw new CliError(result.text || `A ferramenta ${name} recusou.`, code);
  }
  return result;
}

/* ---------------- tarefa e avisar ---------------- */

/** A tarefa fechou, não é desta conta ou passou para outra conversa: seguir não adianta. */
const TASK_GONE = ["TASK_CLOSED", "TASK_NOT_FOUND", "PASS_INVALID"];

/**
 * Roda `work` avisando o DeckDoo da etapa: no começo, a cada item (`advance`) e de minuto em minuto,
 * para a tela não dizer que o Claude sumiu no meio de um vídeo longo. Se a tarefa foi cancelada, o
 * trabalho para. Sem `--tarefa`, só roda. Aviso que falha por outro motivo não derruba o trabalho.
 */
async function withTask(options, step, total, work) {
  if (!options.tarefa) return work(async () => {});
  const brandId = requireOption(options, "marca");
  mcpConfig();
  let done = 0;
  const report = async () => {
    try {
      const args = { brandId, taskId: options.tarefa, step, done, total };
      await callTool("report_local_task", args);
    } catch (err) {
      if (TASK_GONE.includes(err.code)) return stop.abort(err);
      log(`Aviso: não consegui contar o andamento ao DeckDoo (${err.message}).`);
    }
  };
  const check = () => {
    if (stop.signal.aborted) throw stop.signal.reason;
  };
  await report();
  check();
  const beat = setInterval(() => void report(), HEARTBEAT_MS);
  try {
    await work(async (count) => {
      done = count;
      await report();
      check();
    });
  } finally {
    clearInterval(beat);
  }
}

/**
 * Abre a tarefa. O código vale uma vez: o mesmo texto colado de novo, ou o comando repetido, usa o passe
 * que ele já rendeu. Sem código, vale o passe guardado desse número.
 */
async function cmdTarefa(argv) {
  const { positional, options } = parseArgs(argv, ["codigo"]);
  const number = Number(positional[0]);
  if (positional.length !== 1 || !Number.isInteger(number) || number < 1) {
    throw new CliError("Uso: tarefa <numero> --codigo <codigo>");
  }
  // O endereço só muda para quem desenvolve o DeckDoo.
  const servidor = process.env.DECKDOO_MCP_URL || PRODUCTION_URL;
  const mark = options.codigo === undefined ? null : codeMark(options.codigo);
  pass =
    (await savedPasses()).find(
      (item) =>
        item.numero === number &&
        item.servidor === servidor &&
        (mark === null || item.codigo === mark),
    ) ?? null;
  if (!pass && options.codigo !== undefined) await tradeCode(number, options.codigo, servidor);
  const result = await callTool("get_local_task", { number });
  out(result.data);
}

async function cmdAvisar(argv) {
  const { options } = parseArgs(argv, [
    "tarefa",
    "marca",
    "etapa",
    "feitos",
    "total",
    "fim",
    "motivo",
    "recado",
  ]);
  const taskId = requireOption(options, "tarefa");
  const brandId = requireOption(options, "marca");
  if (Boolean(options.etapa) === Boolean(options.fim)) {
    throw new CliError(
      "Uso: avisar --tarefa <taskId> --marca <brandId>" +
        " (--etapa <reading|choosing|cutting|sending> [--feitos <n> --total <n>]" +
        " | --fim <delivered|failed> [--motivo <código>]) [--recado <texto>]",
    );
  }
  const count = (name) => {
    if (options[name] === undefined) return {};
    const n = Number(options[name]);
    if (!Number.isInteger(n) || n < 0) throw new CliError(`--${name} precisa ser um número.`);
    return { [name === "feitos" ? "done" : "total"]: n };
  };
  const result = await callTool("report_local_task", {
    brandId,
    taskId,
    ...(options.etapa ? { step: options.etapa } : { outcome: options.fim }),
    ...count("feitos"),
    ...count("total"),
    ...(options.motivo ? { failure: options.motivo } : {}),
    ...(options.recado ? { note: options.recado } : {}),
  });
  out(result.data);
}

/* ---------------- subir ---------------- */

async function putPart(url, bytes) {
  // A URL é assinada: a chave do MCP não vai junto.
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream" },
    body: bytes,
  });
  if (!res.ok) throw new CliError(`O envio de uma parte respondeu HTTP ${res.status}.`);
  const etag = res.headers.get("etag");
  if (!etag) throw new CliError("O envio de uma parte não devolveu o ETag.");
  return etag;
}

async function uploadFile(file, brandId, extra) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new CliError(`Arquivo não encontrado: ${file}`);
  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()];
  if (!contentType) {
    throw new CliError(
      `${path.basename(file)}: o DeckDoo aceita ${Object.keys(CONTENT_TYPES).join(", ")}. ` +
        "Converta o vídeo (o subcomando cortar já devolve .mp4).",
    );
  }
  const opened = await callTool("import_footage", {
    brandId,
    fileName: path.basename(file),
    contentType,
    bytes: info.size,
    rights: extra.rights,
    ...(extra.title ? { title: extra.title } : {}),
    ...(extra.origin ? { originUrl: extra.origin } : {}),
    ...(extra.taskId ? { taskId: extra.taskId } : {}),
  });
  const { importId, uploadId, partSize, parts } = opened.data;
  if (parts.length !== Math.ceil(info.size / partSize)) {
    throw new CliError(`O DeckDoo mandou ${parts.length} parte(s) para ${info.size} bytes.`);
  }

  const etags = [];
  const handle = await open(file, "r");
  try {
    for (const part of parts) {
      const buffer = Buffer.alloc(Math.min(partSize, info.size - (part.partNumber - 1) * partSize));
      const { bytesRead } = await handle.read(
        buffer,
        0,
        buffer.length,
        (part.partNumber - 1) * partSize,
      );
      if (bytesRead !== buffer.length)
        throw new CliError(`Leitura curta da parte ${part.partNumber}.`);
      log(`${path.basename(file)}: parte ${part.partNumber}/${parts.length}`);
      etags.push({
        partNumber: part.partNumber,
        etag: await putPart(new URL(part.url, mcpConfig().url).href, buffer),
      });
    }
  } finally {
    await handle.close();
  }
  const finished = await callTool("finish_footage_import", {
    brandId,
    importId,
    uploadId,
    parts: etags,
  });
  return {
    arquivo: file,
    importId,
    partes: parts.length,
    direitos: extra.rights,
    estado: finished.data.state ?? null,
  };
}

/** Manda os arquivos, um por vez. `extraOf(i)` diz os direitos, o título e a origem de cada um. */
export async function sendFiles(files, brandId, options, extraOf) {
  mcpConfig();
  const done = [];
  await withTask(options, "sending", files.length, async (advance) => {
    for (const [index, file] of files.entries()) {
      try {
        done.push(await uploadFile(path.resolve(file), brandId, extraOf(index)));
        await advance(index + 1);
      } catch (err) {
        if (done.length > 0) {
          log(`Já enviados antes do erro: ${done.map((d) => d.importId).join(", ")}`);
        }
        throw err;
      }
    }
  });
  return done;
}

async function cmdSubir(argv) {
  const { positional, options } = parseArgs(argv, ["marca", "tarefa"]);
  if (positional.length === 0) {
    throw new CliError("Uso: subir <arquivo...> --marca <brandId> --tarefa <taskId>");
  }
  const brandId = requireOption(options, "marca");
  const taskId = requireOption(options, "tarefa");
  // Valem os direitos que a pessoa declarou no DeckDoo, e o servidor ignora o que vai aqui.
  const done = await sendFiles(positional, brandId, options, () => ({
    rights: "reference_only",
    taskId,
  }));
  for (const sent of done) delete sent.direitos;
  out({ importacoes: done });
}

/* ---------------- limpar ---------------- */

/** Apaga uma pasta de trabalho. Só o que fica dentro de `_deckdoo`: nunca um arquivo da pessoa. */
async function cmdLimpar(argv) {
  const { positional } = parseArgs(argv, []);
  if (positional.length !== 1) throw new CliError("Uso: limpar <pasta de trabalho>");
  const folder = path.resolve(positional[0]);
  if (!folder.split(path.sep).includes(WORK_FOLDER)) {
    throw new CliError(`Só apago pastas de trabalho, dentro de ${WORK_FOLDER}.`);
  }
  await rm(folder, { recursive: true, force: true });
  // Se era a última, a pasta de cima vai junto; com algo dentro, o sistema recusa e ela fica.
  if (path.basename(path.dirname(folder)) === WORK_FOLDER) {
    await rmdir(path.dirname(folder)).catch(() => {});
  }
  out({ apagada: folder });
}

/* ---------------- Entrada ---------------- */

export const COMMANDS = {
  tarefa: cmdTarefa,
  videos: cmdVideos,
  preparar: cmdPreparar,
  folhas: cmdFolhas,
  cortar: cmdCortar,
  subir: cmdSubir,
  avisar: cmdAvisar,
  limpar: cmdLimpar,
};

async function runCommand(commands, [name, ...rest]) {
  const command = Object.hasOwn(commands, name ?? "") ? commands[name] : null;
  if (!command) throw new CliError(`Uso: <${Object.keys(commands).join("|")}> ...`);
  trustSystemCertificates();
  // Todo comando de uma tarefa leva `--tarefa <taskId>`: é por ele que se acha o passe guardado.
  const taskId = rest[rest.indexOf("--tarefa") + 1];
  if (rest.includes("--tarefa")) {
    pass = (await savedPasses()).find((item) => item.taskId === taskId) ?? null;
  }
  await command(rest);
}

export async function main(commands = COMMANDS) {
  try {
    await runCommand(commands, process.argv.slice(2));
  } catch (err) {
    const code = err instanceof CliError && err.code ? ` [${err.code}]` : "";
    process.stderr.write(`erro${code}: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
