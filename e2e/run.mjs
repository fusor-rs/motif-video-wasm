// End-to-end run in headless Chrome, in a fresh profile, of both cases: text to video and image
// to video.
//
// 1. Open the page and make the text case's reference: the same build's single-threaded runtime in
//    Node (`scripts/node-smoke.mjs`) generates the clip for the page's own request: its prompt,
//    negative prompt and guidance, at the e2e's size, frames, steps and seed.
// 2. Press Generate while the model is still loading: the request is queued and runs the moment
//    both bundles are ready. Check that a preview was drawn before the frames, that the clip has
//    every frame, that each frame is a picture (varied across the canvas), that the frames equal
//    the reference's byte for byte, that the WebM download exists, and that nothing was
//    requested after the model was ready.
// 3. Generate the text case, then attach the checkpoint's `assets/i2v_sample.jpg` as the first
//    image and generate the image case; for each, check as in step 2. The reference of the image
//    case is made from the same RGBA the page decoded.
// 4. Reload: the revisit must load every part from OPFS.
//
//   PORT=8791 node e2e/run.mjs --build web-threaded [--threads 8]
//   node e2e/run.mjs --build web-threaded --url https://example.org   # a deployed page
//
// `--build` is the page's runtime, `web-threaded` or `web-threaded-relaxed`; the reference runs
// its single-threaded twin, `web-single` or `web-single-relaxed` (`just runtimes`), on dist/model.
// `--deadline-minutes` is how long the page may take to load and to generate (60 by default; the
// first visit of a deployed page downloads the model). Results (JSON, the reference's and the
// page's RGBA frames, one after another, and a screenshot) go to e2e/results/<timestamp>-*, or to
// `--out <dir>`.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetched, flags, run, STAMP } from '../vendor/fusor-ai/packages/e2e/kit.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const values = flags({ 'deadline-minutes': { type: 'string', default: '60' } });
const DEADLINE_MS = Number(values['deadline-minutes']) * 60 * 1000;
// The only size the model generates; 2 steps draw a preview between them.
const SIZE = { width: 1280, height: 736 };
const FRAMES = 5;
const STEPS = 2;
const SEED = 42;
const IMAGE = join(ROOT, '.cache/checkpoint/assets/i2v_sample.jpg');
const IMAGE_PROMPT = 'Three friends stride through a sun-bleached meadow as a warm breeze ripples the tall dry grass around their legs.';
const CHANNELS = 4;
// A frame's pixels spread over more than this standard deviation (0 to 255).
const MIN_SPREAD = 20;

// The page's state machine is `main[data-phase]`: loading, ready, generating, broken.
const settled = () => /^(ready|broken)$/.test(document.querySelector('main')?.dataset.phase ?? '');
const loadedOrBroken = () => document.querySelector('main')?.dataset.loaded === 'true' || document.querySelector('main')?.dataset.phase === 'broken';

/** In the page: the canvas's size, its distinct colours and the spread of its pixels. */
function inspectCanvas() {
  const canvas = document.querySelector('#picture');
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const colours = new Set();
  let sum = 0;
  let squares = 0;
  for (let at = 0; at < data.length; at += 4) {
    colours.add((data[at] << 16) | (data[at + 1] << 8) | data[at + 2]);
    const grey = (data[at] + data[at + 1] + data[at + 2]) / 3;
    sum += grey;
    squares += grey * grey;
  }
  const pixels = data.length / 4;
  return { width: canvas.width, height: canvas.height, colours: colours.size, spread: Math.sqrt(squares / pixels - (sum / pixels) ** 2) };
}

/** In the page: shows frame `index` of the clip, then the canvas's RGBA pixels, base64-encoded. */
async function frameAt(index) {
  const slider = document.querySelector('#frame');
  slider.value = index;
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const canvas = document.querySelector('#picture');
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  // Spread in slices: one call takes only so many arguments.
  const SLICE = 0x8000;
  let binary = '';
  for (let at = 0; at < data.length; at += SLICE) binary += String.fromCharCode(...data.subarray(at, at + SLICE));
  return btoa(binary);
}

/** In the page: the type and size of the file the download link holds. */
async function downloaded() {
  const blob = await (await fetch(document.querySelector('#download').href)).blob();
  return { type: blob.type, size: blob.size };
}

/** The bytes in which two buffers differ, those past the shorter one included. */
function differing(actual, expected) {
  let count = Math.abs(actual.length - expected.length);
  for (let at = 0; at < Math.min(actual.length, expected.length); at++) count += actual[at] !== expected[at];
  return count;
}

/** In the page: the file's pixels as the page decodes a first image, RGBA base64-encoded, and its width. */
async function decoded(bytesBase64) {
  const bytes = Uint8Array.from(atob(bytesBase64), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
  context.drawImage(bitmap, 0, 0);
  const { data, width } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  // Spread in slices: one call takes only so many arguments.
  const SLICE = 0x8000;
  let binary = '';
  for (let at = 0; at < data.length; at += SLICE) binary += String.fromCharCode(...data.subarray(at, at + SLICE));
  return { rgba: btoa(binary), width };
}

/** The frames of `request` from the single-threaded twin of the page's build in Node, in `file`. */
function makeReference(request, file, extra) {
  if (!values.build) throw new Error('pass --build web-threaded or web-threaded-relaxed: the reference is its single-threaded twin');
  const settings = Object.entries(request).flatMap(([field, value]) => [`--${field}`, String(value)]);
  const smoke = join(ROOT, 'scripts/node-smoke.mjs');
  const build = values.build.replace('threaded', 'single');
  execFileSync(process.execPath, [smoke, join(ROOT, 'dist/model'), '--build', build, '--out', file, ...settings, ...extra], { stdio: 'inherit' });
}

const launch = {
  root: ROOT,
  name: 'motif-video',
  values,
  fields: { steps: STEPS, frames: FRAMES, size: `${SIZE.width}x${SIZE.height}` },
};

/** Sets the form's `id` input to `value`, as typing it does. */
function fill(page, id, value) {
  return page.$eval(`#${id}`, (input, text) => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, String(value));
}

/**
 * Starts `name`'s case in the page: makes the reference clip of `request` (plus `extra`, the reference's own options, such as its first image), sets the form and presses
 * Generate.
 */
async function requestCase(name, { page, runDir, results }, { request, extra = [] }) {
  makeReference({ ...request, steps: STEPS }, join(runDir, `${STAMP}-reference-${name}.rgba`), extra);
  results.cases[name] = { loadedAtClick: (await page.getAttribute('main', 'data-loaded')) === 'true' };
  await fill(page, 'prompt', request.prompt);
  for (const [id, value] of [['frames', FRAMES], ['steps', STEPS], ['seed', SEED]]) await fill(page, id, value);
  await page.click('#generate');
}

/** Waits for `name`'s generation to finish and checks its clip against the reference's. */
async function checkCase(name, { page, runDir, results, check }) {
  const found = results.cases[name];
  await page.waitForFunction(() => document.querySelector('main')?.dataset.phase === 'generating', null, { timeout: DEADLINE_MS, polling: 100 });
  await page.waitForFunction(() => Number(document.querySelector('#steps-done')?.value) > 0, null, { timeout: DEADLINE_MS, polling: 250 });
  found.preview = await page.evaluate(inspectCanvas);
  await page.waitForFunction(settled, null, { timeout: DEADLINE_MS, polling: 500 });
  found.status = await page.textContent('#status');
  const tiles = ['time', 'per-step', 'steps-count', 'size', 'requests'];
  found.metrics = Object.fromEntries(await Promise.all(tiles.map(async (id) => [id, await page.textContent(`#${id}`)])));
  found.download = await page.evaluate(downloaded);
  if ((await page.textContent('#play')) === 'Pause') await page.click('#play');
  const clip = [];
  found.frames = [];
  for (let index = 0; index < FRAMES; index++) {
    clip.push(Buffer.from(await page.evaluate(frameAt, index), 'base64'));
    found.frames.push(await page.evaluate(inspectCanvas));
  }
  const video = Buffer.concat(clip);
  writeFileSync(join(runDir, `${STAMP}-video-${name}.rgba`), video);
  found.differingBytes = differing(video, readFileSync(join(runDir, `${STAMP}-reference-${name}.rgba`)));
  await page.screenshot({ path: join(runDir, `${STAMP}-video-${name}.png`), fullPage: true });
  const frameBytes = SIZE.width * SIZE.height * CHANNELS;
  check(found.status === 'Done.', `${name}: generated (Generate pressed while ${found.loadedAtClick ? 'loaded' : 'loading'}): ${found.metrics.time}, ${found.metrics['per-step']} per step, ${found.metrics.size}`);
  check(found.preview.colours > 1, `${name}: a preview before the frames (${found.preview.width}×${found.preview.height}, ${found.preview.colours} colours)`);
  check(video.length === FRAMES * frameBytes && found.frames.every((frame) => frame.width === SIZE.width && frame.height === SIZE.height), `${name}: ${FRAMES} frames of ${SIZE.width}×${SIZE.height}`);
  check(found.frames.every((frame) => frame.spread > MIN_SPREAD), `${name}: every frame is a picture: spread ${found.frames.map((frame) => frame.spread.toFixed(1)).join(', ')}`);
  check(found.differingBytes === 0, `${name}: the frames equal the single-threaded runtime's in Node: ${found.differingBytes} bytes differ`);
  check(found.download.type === 'video/webm' && found.download.size > 0, `${name}: the download is ${found.download.type}, ${found.download.size} bytes`);
}

await run(launch, async (context) => {
  const { page, requests, query, base, runDir, results, check, revisit } = context;
  const t0 = Date.now();
  await page.goto(`${base}/${query}`);
  await page.waitForSelector('main[data-phase]');
  results.cases = {};
  const request = {
    prompt: await page.inputValue('#prompt'),
    negative: await page.inputValue('#negative'),
    width: SIZE.width,
    height: SIZE.height,
    frames: FRAMES,
    guidance: await page.inputValue('#guidance'),
    seed: SEED,
  };
  await requestCase('t2v', context, { request });
  await page.waitForFunction(loadedOrBroken, null, { timeout: DEADLINE_MS, polling: 250 });
  results.loadMs = Date.now() - t0;
  const requestsAtReady = requests.length;
  await checkCase('t2v', context);
  results.runtime = await page.textContent('#runtime');

  await page.setInputFiles('#image', IMAGE);
  await page.waitForSelector('#remove-image');
  const first = await page.evaluate(decoded, readFileSync(IMAGE).toString('base64'));
  const firstFile = join(runDir, `${STAMP}-first-image.rgba`);
  writeFileSync(firstFile, Buffer.from(first.rgba, 'base64'));
  const extra = ['--image', firstFile, '--image-width', String(first.width)];
  await requestCase('i2v', context, { request: { ...request, prompt: IMAGE_PROMPT }, extra });
  await checkCase('i2v', context);

  results.requestsWhileGenerating = fetched(requests, requestsAtReady);
  const counted = Object.values(results.cases).map((found) => found.metrics.requests);
  check(results.requestsWhileGenerating.length === 0 && counted.every((count) => count === '0'), `requests while generating: ${results.requestsWhileGenerating.length} seen, page counts ${counted.join(', ')}`);
  await revisit(loadedOrBroken, DEADLINE_MS);
});
