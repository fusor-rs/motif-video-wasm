---
license: apache-2.0
base_model:
  - Motif-Technologies/Motif-Video-2B
pipeline_tag: text-to-video
library_name: fusor-ai
tags:
  - webassembly
  - wasm
  - on-device
  - text-to-video
  - image-to-video
---

# Motif-Video-2B, compiled for the browser

Motif Technologies' [Motif-Video-2B](https://huggingface.co/Motif-Technologies/Motif-Video-2B)
compiled into two [fusor-ai](https://github.com/fusor-rs/fusor-ai) bundles: the weights the
browser runtime of [motif-video-wasm](https://github.com/fusor-rs/motif-video-wasm) loads to turn
a prompt, or a prompt and a first image, into a video on the device's CPU. Try it in the Space
[fusorlabs/motif-video-wasm](https://huggingface.co/spaces/fusorlabs/motif-video-wasm).

- **Source:** `Motif-Technologies/Motif-Video-2B` at revision
  `6748a1f5861a859aca13b30a0c65dd6f9942ca35`, compiled with the `mix` profile into two bundles,
  because one WebAssembly memory holds at most 4 GiB:
  - `text/`: the T5Gemma2 text encoder (every large matrix 4-bit), the SigLIP image encoder (7-bit)
    and the tokenizer (2913 MB).
  - `video/`: the diffusion transformer and the autoencoder, every large matrix 7-bit (2413 MB).
    The few layers that read straight into or out of pixels stay in f32.
- **Format:** each `manifest.json` lists every tensor and part; each part is named by its BLAKE3
  hash, which the runtime checks as it loads.
- **Reproduce it:** `just model` in motif-video-wasm downloads the checkpoint and compiles the
  same bundles.

The runtime generates 1280 × 736 clips of 1 or 5 frames, the model's own size; at about 95 s a
step natively on an 8-core Apple M4 Pro, 20 steps take over half an hour.

This is not a PyTorch or safetensors checkpoint: it only loads in the motif-video-wasm runtime.

The model is Apache-2.0 ([LICENSE](LICENSE)).
