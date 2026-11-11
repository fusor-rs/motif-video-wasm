---
title: motif-video-wasm
short_description: Text and image to video on your own CPU
sdk: static
app_file: index.html
pinned: false
license: apache-2.0
models:
  - fusorlabs/motif-video-2b-web
  - Motif-Technologies/Motif-Video-2B
custom_headers:
  cross-origin-embedder-policy: require-corp
  cross-origin-opener-policy: same-origin
  cross-origin-resource-policy: cross-origin
---

Text and image to video with Motif Technologies'
[Motif-Video-2B](https://huggingface.co/Motif-Technologies/Motif-Video-2B), computed on your own
CPU in the browser: the model, compiled to WebAssembly with fusor-ai, downloads once and then runs
sealed from the network. Describe a clip, or start from a first image, and watch its first frame
form step by step, then play the clip back and download it as a WebM. Clips are 1280 × 736, the
only size the model generates, of 1 or 5 frames; a step takes about 95 s natively on an 8-core
Apple M4 Pro and no less in the browser, so 20 steps take over half an hour. It runs as two instances,
one for the text and image encoders and one for the video model, so each stays under the 4 GiB a
WebAssembly memory can hold; your prompt and your image never leave the page. The model is
Apache-2.0; its license ships beside the bundle as `model/LICENSE`. The page's code is MIT; its
source is [github.com/fusor-rs/motif-video-wasm](https://github.com/fusor-rs/motif-video-wasm).
