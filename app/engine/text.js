// The text encoder's home: T5Gemma2 and SigLIP in a module Worker with their own runtime instance
// and memory (a wasm32 memory holds them or the video model, not both). It turns each prompt into
// T5Gemma2's states and a first image into its frame and SigLIP's states, which the page hands to
// the video worker.
//
// Load: fusor-ai's worker kit (`dist/host/worker.js`) starts the best runtime build and streams
// every part of the bundle into it; the runtime checks each part's size and BLAKE3.

import { engine, load, post, requestsSinceReady, serve } from './dist/host/worker.js';

serve({
  load: ({ modelUrl, threads, build }) =>
    load({
      modelUrl,
      threads,
      build,
      glueName: 'motif_video_runtime',
      className: 'TextRuntime',
      cacheName: 'motif-video-text',
      distUrl: new URL('./dist/', import.meta.url),
      onRuntime: (started) => post({ type: 'runtime', build: started.build.name, threads: started.threads }),
      onReady: (progress) => post({ type: 'ready', ...progress }),
    }),
  encode: ({ job, prompt, negative, image, width, height }) => {
    const t0 = performance.now();
    const states = { prompt: engine.rt.encode(prompt), negative: engine.rt.encode(negative) };
    const textMs = performance.now() - t0;
    const transfer = [states.prompt.buffer, states.negative.buffer];
    let first = null;
    if (image) {
      const frame = engine.glue.first_frame(image.rgba, image.width, width, height);
      first = { frame, states: engine.rt.embed_frame(frame, width, height) };
      transfer.push(first.frame.buffer, first.states.buffer);
    }
    const visionMs = performance.now() - t0 - textMs;
    post({ type: 'encoded', job, ...states, image: first, textMs, visionMs, networkRequests: requestsSinceReady() }, transfer);
  },
});
