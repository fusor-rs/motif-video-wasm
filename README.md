<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/banner-dark.png">
    <img src="assets/brand/banner.png" alt="fusor-ai × Motif-Video: motif-video" width="640">
  </picture>
</p>

# Text and image to video in the browser, on the CPU

Describe a clip, or start from a first image, and watch it take shape, made by [Motif-Video-2B](https://huggingface.co/Motif-Technologies/Motif-Video-2B), Motif Technologies' open video diffusion model, computed on your own device. No server, no API key, no GPU required, and once the model has loaded, nothing you type or choose leaves the page.

motif-video is the app around the model: a [fusor](https://github.com/fusor-rs/fusor) page, the browser runtimes and a native CLI. The model itself, compiled to WebAssembly, is built with [fusor-ai](https://github.com/fusor-rs/fusor-ai), the toolkit for AI runtimes in Rust and WebAssembly, from the published weights.

**In development · v0.1**: this is experimental software. See [status and known limitations](#status-and-known-limitations).

[Run it](#run-it-locally) · [How it works](#how-it-works) · [How fast is it](#how-fast-is-it) · [Status](#status-and-known-limitations)

## Run it locally

You need Rust 1.99 or newer, installed with [rustup](https://rustup.rs), Node.js 22 or newer, [`just`](https://github.com/casey/just) and [`uv`](https://docs.astral.sh/uv/) (which downloads the checkpoint). Then:

```sh
git clone --recurse-submodules https://github.com/fusor-rs/motif-video-wasm && cd motif-video-wasm
just ui
```

and open the address it prints. `just ui` installs the pinned tools, downloads the checkpoint at a pinned revision (17.3 GB, each file sha256-checked), compiles it into two bundles (2913 MB for the text and image encoders, 2413 MB for the video model), builds the browser runtimes and the page, and serves it on `http://localhost:8787` with the bundles beside it.

Write a prompt and press **Generate**, even while the model is still loading: the request waits and starts the moment the model is ready. Or choose a first image (PNG, JPEG or WebP) and the clip starts from it. After every step the page draws the first frame as that step predicts it; when the steps are done the decoder decodes the frames a strip of rows at a time, and the clip plays in a loop, ready to download as a WebM. The video is 1280 × 736, the only size the model generates. The negative prompt starts as the model card's; frames (1 or 5), steps (20 by default, the card recommends 50), guidance and the seed are yours to change, and the same seed and settings give the same clip. Every generation is measured live: the time, the seconds per step, the steps done, and the network requests since the model loaded, which stay at zero.

## More ways to run it

### Build everything from source

```sh
just build    # also downloads the checkpoint and compiles the bundles
just serve
```

`CHECKPOINT=<dir>` reuses a checkpoint you already have, and `PROFILE=f32` compiles the full-precision bundles that `just parity` checks against the reference.

### The CLI

The CLI generates a clip without a browser, as a folder of PNG frames:

```sh
target/release/motif-video generate dist/model --prompt "a red fox in the snow" --frames 5 --out fox
target/release/motif-video generate dist/model --prompt "three friends in a meadow" --image first.jpg --seed 7
```

`motif-video bench` times each stage and `motif-video parity` compares every stage with the reference's outputs.

## How it works

- **Two runtimes, two memories.** A WebAssembly memory holds at most 4 GiB, and the text encoder (T5Gemma2, about 3.9 billion parameters) with the image encoder (SigLIP) and the video model together do not fit in one. The page runs them as two instances in two workers; the encoders' output, the prompts' states and a first image's, crosses to the video instance as bytes through the page.
- **The text encoder in 4 bits, the rest in 7.** The bundles store T5Gemma2's large matrices in 4 bits and SigLIP's, the transformer's and the autoencoder's in 7, with a scale per 32 values (fusor-ai's `Q4b32` and `Q7b32`); the matrix multiply quantizes activations to int8 on the fly and adds up each group's products as integers.
- **The denoiser.** A dual-stream stage reads the video's patches and the text (and the image's states) side by side; single-stream stages follow, the last eight a decoder of the video rows alone. DPM-Solver++(2M) at the model's shifted flow-matching noise levels asks it for the velocity under the prompt and the negative prompt at every step, and adaptive projected guidance steers between them.
- **From an image.** The first image is resized to the video's size, encoded by the autoencoder into the first latent frame and read by SigLIP; its 4,096 rows join every block's sequence, so a step with an image takes longer.
- **One size, as the card makes it.** Motif-Video-2B generates 1280 × 736: its guidance bounds each latent frame's update by a norm set for that many pixels, and at smaller sizes the reference pipeline burns the picture just as this one would. The page and the CLI take no other size.
- **One stage's memory at a time.** At 1280 × 736 the transformer's activations (1.3 GB for 5 frames) and the decoder's do not fit a 4 GiB memory beside each other and the 2.4 GB bundle, so the video instance drops one stage's before it makes the next one's. 9 frames would need 1.9 GB for the transformer alone: 5 is the most.
- **Watch it form.** After every step the page decodes the first frame the step predicts. At the end the decoder turns the latents into frames, with causal 3-D convolutions that carry their history from one latent frame to the next. Its levels run over strips of 32 rows, each with the rows around it its convolutions read computed again, so 1.4 GB holds what the whole frame would need 13 GB for, and the frames equal the whole frame's decoding bit for bit.
- **Checked against the reference.** Every stage agrees with diffusers' and transformers' own modules in full precision, stage by stage on the reference's own inputs: the tokens and the noise levels identical, the first frame exact, the autoencoder's encoder within 1.6·10⁻⁵ (relative), the transformer's velocity within 6.2·10⁻³ for text to video and 8.6·10⁻³ from an image, the guidance within 4.2·10⁻⁷, the decoder within 3.4·10⁻⁴; SigLIP's states within 4.4·10⁻² and T5Gemma2's within 2.3·10⁻¹ (its f32 profile still holds the text matrices in 7 bits), and the sampler's latents after every step within 1.3·10⁻¹ and 1.6·10⁻¹, where quantized weights and the int8 attention compound.
- **Threads and SIMD where the browser has them.** The page picks one of four builds: worker threads when it is cross-origin isolated, relaxed SIMD when the engine supports it, plain SIMD128 everywhere else. The page's frames equal, byte for byte, those of the same build run single-threaded in Node, for text to video and for image to video.
- **Downloaded once, verified always.** The bundles stream in parts, each checked against its BLAKE3 hash, and stay in the browser's origin-private storage, so the next visit loads from this device in a few seconds.
- **Sealed.** The runtimes import no network, storage, clock or entropy capability; fusor-ai's import check proves it on every build. The page counts its network requests while it generates, and the count is zero.
- **A fusor page.** The form, the loading and the measurements are Rust signals with HTML templates; a small JavaScript module runs the engine workers, decodes the first image and draws on the canvas.

## How fast is it

Measured on an Apple M4 Pro, at the model's 1280 × 736, 5 frames:

- **Natively**, with eight threads, the CLI generates the model card's prompt in 20 steps in 2006 s (33 minutes): 3.8 s for both prompts, 92 to 107 s a step (both guidance branches) and 117 s to decode the frames in 23 strips. The card's 50 steps would take about 80 minutes.
- **Single-threaded in Node** (the SIMD128 build `just smoke` runs), a step takes about 36 minutes and decoding 44.
- **In Chrome** the page has not been timed at this size yet; expect a step to take no less than the native 95 s.

Both guidance branches run at every step, as in the reference; a guidance of 0 runs only the prompt's and takes half the time.

## Status and known limitations

motif-video is v0.1 and experimental.

### Platform status

| Platform or capability | Status |
| --- | --- |
| Chrome and Edge, threads and relaxed SIMD | Headless Chrome end-to-end check (`just e2e`): text to video and image to video, each generated, previewed, the frames equal to the same build in Node, the WebM, revisit |
| Browsers without relaxed SIMD (Safari, older Firefox) | SIMD128 builds, checked in Chrome with threads and in Node single-threaded (`just smoke`); not tested in those browsers |
| Native CLI (macOS on Apple silicon) | Built and measured; no release archives yet |
| Phones and small machines | Not supported: the two instances need about 8 GB of memory in one tab (an estimate from the memory arithmetic, not a measurement) |

**Not supported yet:**

- Any size but 1280 × 736, and more than 5 frames (9 do not fit a WebAssembly memory beside the bundle); a first image needs 5 frames.
- The first download is 5.3 GB.
- A clip takes over half an hour at the default 20 steps, even natively.
- Prompts are cut at 511 tokens, and the model takes no frame-rate or other conditioning beyond the prompts and the first image.
- A GPU backend.

The model is [Motif-Video-2B](https://huggingface.co/Motif-Technologies/Motif-Video-2B) by Motif Technologies, under the Apache-2.0 license; its license ships with the bundles as `model/LICENSE`.

## How is this different from Motif's own code?

Motif-Video's [model card](https://huggingface.co/Motif-Technologies/Motif-Video-2B) runs it with Python, diffusers and PyTorch, on GPUs. motif-video is a separate implementation on fusor-ai: the same weights and the same sampler's maths, its own kernels, checked stage by stage against the reference modules, running in the browser on the CPU. The noise and the first frame's latent sample come from fusor-ai's generator, not torch's, so a seed gives a different clip than the reference's. It is far slower than a GPU; it needs no GPU and no server.

## Contributing

motif-video is an open source project in early development. The page lives in `app/`; the runtimes and the CLI live in fusor-ai's `models/motif-video`; the model and its toolkit come from fusor-ai, its crates and browser scripts from the `vendor/fusor-ai` submodule. [AGENTS.md](AGENTS.md) is the code standard every change follows, and `just check` its check.

motif-video is built with the help of AI tools, mainly Claude Code, under the same rules the project asks of contributors.

## License

Licensed under the [MIT License](LICENSE).
