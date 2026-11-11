// Runs a single-threaded wasm runtime build in Node against both bundles: the text runtime, in a
// worker thread (its own module instance and memory), encodes the prompt and the negative prompt
// and, with a first image, prepares its frame and SigLIP's states; the video runtime generates a
// clip step by step, previewing each step and decoding strip by strip, and the time of each stage
// is printed. Fails if a preview is missing, the frame count is wrong or a frame is blank.
// With `--out`, every frame's RGBA is written to that file, one after another. The request's
// fields are options (the e2e run takes its reference from here); the first image is an RGBA
// file `--image` of `--image-width` pixels (the e2e's, decoded by its browser) or `--gradient` (a
// synthetic 320 × 192 gradient, the integration smoke's). The model generates 1280 × 736 only.
//
//   node scripts/node-smoke.mjs dist/model --build web-single [--steps 2] [--out clip.rgba]
//     [--prompt text] [--negative text] [--width 1280] [--height 736] [--frames 5]
//     [--guidance 8] [--seed 7] [--image first.rgba --image-width 1280 | --gradient]

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const PROMPT = 'A lighthouse on a rocky coast at sunset, waves crashing, cinematic';
// The model card's negative prompt: the default when none is given.
const NEGATIVE = 'text overlay, graphic overlay, watermark, logo, subtitles, timestamp, broadcast graphics, UI elements, random letters, frozen pose, rigid, static expression, jerky motion, mechanical motion, discontinuous motion, flat framing, depthless, dull lighting, monotone, crushed shadows, blown-out highlights, shifting background, fading background, poor continuity, identity drift, deformation, flickering, ghosting, smearing, duplication, mutated proportions, inconsistent clothing, flat colors, desaturated, tonally compressed, poor background separation, exposure shift, uneven brightness, color balance shift';
const CHUNK = 8 << 20;
const RGBA = 4;
const MIN_COLOURS = 2;
const GRADIENT = { width: 320, height: 192 };
const BYTE = 255;

const seconds = (since) => ((performance.now() - since) / 1000).toFixed(2);

/** The class `className` of the runtime build, with the bundle at `bundle` pushed into it. */
async function load(className, bundle, build) {
  const dist = new URL(`../app/engine/dist/${build}/`, import.meta.url);
  const glue = await import(new URL('motif_video_runtime.js', dist));
  glue.initSync({ module: readFileSync(new URL('motif_video_runtime_bg.wasm', dist)) });
  const t0 = performance.now();
  const manifest = readFileSync(join(bundle, 'manifest.json'), 'utf8');
  const runtime = new glue[className](manifest);
  let ready = false;
  JSON.parse(manifest).parts.forEach((part, index) => {
    const bytes = readFileSync(join(bundle, part.file));
    for (let offset = 0; offset < bytes.length; offset += CHUNK) runtime.write_part(index, bytes.subarray(offset, offset + CHUNK));
    ready = runtime.end_part(index);
  });
  if (!ready) throw new Error(`${className} not ready after every part`);
  console.log(`${build} ${className}: load ${seconds(t0)}s`);
  return { glue, runtime };
}

/** The RGBA pixels of a synthetic first image: red and green ramps over a mid blue. */
function gradient() {
  const { width, height } = GRADIENT;
  const rgba = new Uint8Array(width * height * RGBA);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = [Math.round((x * BYTE) / (width - 1)), Math.round((y * BYTE) / (height - 1)), 128, BYTE];
      rgba.set(pixel, (y * width + x) * RGBA);
    }
  }
  return { rgba, width };
}

/**
 * In the worker thread: the states of the prompt and of the negative prompt and, with a first
 * image, its frame at the request's size and SigLIP's states of it.
 */
async function encode({ bundle, build, prompt: promptText, negative: negativeText, image, width, height }) {
  const { glue, runtime } = await load('TextRuntime', join(bundle, 'text'), build);
  const t0 = performance.now();
  const prompt = runtime.encode(promptText);
  const negative = runtime.encode(negativeText);
  const promptSeconds = seconds(t0);
  const transfer = [prompt.buffer, negative.buffer];
  let first = null;
  let imageSeconds = null;
  if (image) {
    const t1 = performance.now();
    const frame = glue.first_frame(image.rgba, image.width, width, height);
    first = { frame, states: runtime.embed_frame(frame, width, height) };
    transfer.push(first.frame.buffer, first.states.buffer);
    imageSeconds = seconds(t1);
  }
  parentPort.postMessage({ prompt, negative, image: first, seconds: promptSeconds, imageSeconds }, transfer);
}

/** The colours a frame has, up to `MIN_COLOURS`. */
function colours(frame) {
  const seen = new Set();
  for (let at = 0; at < frame.length && seen.size < MIN_COLOURS; at += RGBA) seen.add((frame[at] << 16) | (frame[at + 1] << 8) | frame[at + 2]);
  return seen.size;
}

async function generate() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      build: { type: 'string', default: 'web-single' },
      steps: { type: 'string', default: '2' },
      prompt: { type: 'string', default: PROMPT },
      negative: { type: 'string', default: NEGATIVE },
      width: { type: 'string', default: '1280' },
      height: { type: 'string', default: '736' },
      frames: { type: 'string', default: '5' },
      guidance: { type: 'string', default: '8' },
      seed: { type: 'string', default: '7' },
      image: { type: 'string' },
      'image-width': { type: 'string' },
      gradient: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  });
  const bundle = positionals[0] ?? 'dist/model';
  const image = values.gradient ? gradient() : values.image ? { rgba: readFileSync(values.image), width: Number(values['image-width']) } : null;
  const { build, prompt, negative, width, height } = values;
  const workerData = { bundle, build, prompt, negative, image, width: Number(width), height: Number(height) };
  const worker = new Worker(fileURLToPath(import.meta.url), { workerData });
  const states = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
  await worker.terminate();
  console.log(`  prompts: ${states.seconds}s`);
  if (states.image) console.log(`  image: ${states.imageSeconds}s`);

  const { runtime } = await load('VideoRuntime', join(bundle, 'video'), values.build);
  const request = Object.fromEntries(
    ['width', 'height', 'frames', 'steps', 'guidance', 'seed'].map((field) => [field, Number(values[field])]),
  );
  let t0 = performance.now();
  if (states.image) runtime.first_image(states.image.states, states.image.frame);
  const plan = JSON.parse(runtime.start(JSON.stringify(request), states.prompt, states.negative));
  console.log(`  start: ${seconds(t0)}s`);
  const frameBytes = plan.width * plan.height * RGBA;
  const frames = [];
  let failed = false;
  for (let done = false; !done; ) {
    t0 = performance.now();
    const progress = JSON.parse(runtime.step());
    done = progress.done;
    if (progress.decoded === 0) {
      const preview = progress.step < progress.steps ? runtime.preview() : null;
      failed ||= preview !== null && preview.length !== frameBytes;
      console.log(`  step ${progress.step}/${progress.steps}: ${seconds(t0)}s`);
    } else {
      const decoded = runtime.take_frames();
      for (let at = 0; at < decoded.length; at += frameBytes) frames.push(decoded.subarray(at, at + frameBytes));
      console.log(`  strips ${progress.decoded}/${progress.strips}: ${seconds(t0)}s`);
    }
  }
  if (values.out) writeFileSync(values.out, Buffer.concat(frames));
  const blank = frames.filter((frame) => colours(frame) < MIN_COLOURS).length;
  console.log(`  ${plan.width}×${plan.height}, ${frames.length} frames, ${blank} blank`);
  failed ||= frames.length !== plan.frames || blank > 0;
  if (failed) process.exit(1);
}

if (isMainThread) await generate();
else await encode(workerData);
