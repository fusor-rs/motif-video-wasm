# Motif-Video-2B in the browser: text to video, or image to video from a first frame. `just ui`
# builds everything, the models included, and serves the page; `just build` then `just serve` do
# the same in two steps.

import 'vendor/fusor-ai/just/product.just'

name := "motif-video"
# Each runtime instance's shared memory may grow to all of wasm32's 4 GiB: the text instance's
# T5Gemma2 and SigLIP, or the video instance's transformer with its rows, then the decoder's strips.
export MAX_MEMORY := "4294967296"
checkpoint := env_var_or_default("CHECKPOINT", ".cache/checkpoint")
profile := env_var_or_default("PROFILE", "mix")
model_f32 := "dist/model-f32"
goldens := "fixtures/goldens"
# The reference the goldens come from (vendor/fusor-ai/models/motif-video/reference): diffusers'
# and transformers' Motif-Video and T5Gemma2 modules under pinned packages.
reference := "uv run --no-project --python 3.12 --with torch==2.14.1 --with torchvision==0.29.1 --with diffusers==0.41.0 --with transformers==5.19.0 --with accelerate==1.15.0 --with safetensors==0.8.0 --with numpy==2.5.4 --with pillow==12.3.0 python -I"

host:
    bash -n scripts/fetch-checkpoint.sh
    for file in app/web/app.js app/engine/text.js app/engine/video.js scripts/node-smoke.mjs scripts/site-bundle.mjs scripts/render-images.mjs e2e/run.mjs; do node --check "$file" || exit 1; done

# Checks the pinned checkpoint (17.3 GB, sha256, downloading what is missing), then compiles the
# text and video bundles into dist/model, the license beside them.
model: native
    scripts/fetch-checkpoint.sh {{checkpoint}}
    rm -rf {{model}}
    target/release/motif-video compile {{checkpoint}} {{model}} --profile {{profile}}
    cp {{checkpoint}}/LICENSE {{model}}/LICENSE

# Try it on localhost. The bundles and the runtimes are rebuilt every time (incremental, seconds
# when nothing changed), so they always come from the same fusor-ai.
ui: model runtimes page serve

# The shipped and the f32 bundles, one checkpoint file at a time, each deleted once its last bundle
# is written: the 17.3 GB of weights beside the 20 GB of bundles do not fit this machine's disk
# (fetch-checkpoint.sh downloads them again when a recipe needs them).
bundles: native
    scripts/fetch-checkpoint.sh {{checkpoint}}
    rm -rf {{model}} {{model_f32}}
    target/release/motif-video compile {{checkpoint}} {{model}} --bundle text --profile {{profile}}
    target/release/motif-video compile {{checkpoint}} {{model_f32}} --bundle text --profile f32
    rm {{checkpoint}}/text_encoder/model.safetensors
    target/release/motif-video compile {{checkpoint}} {{model}} --bundle video --profile {{profile}}
    target/release/motif-video compile {{checkpoint}} {{model_f32}} --bundle video --profile f32
    rm {{checkpoint}}/transformer/diffusion_pytorch_model.safetensors {{checkpoint}}/vae/diffusion_pytorch_model.safetensors
    cp {{checkpoint}}/LICENSE {{model}}/LICENSE

# Every stage against the reference's goldens, with the f32 bundles (`just bundles` first).
parity: native
    test -f {{goldens}}/golden_f32_t2v.safetensors -a -f {{goldens}}/golden_f32_i2v.safetensors || just goldens
    test -d {{model_f32}}/text -a -d {{model_f32}}/video || just bundles
    target/release/motif-video parity {{model_f32}} {{goldens}}

# Golden tensors from the reference in f32 on the CPU (a few minutes).
goldens:
    scripts/fetch-checkpoint.sh {{checkpoint}}
    mkdir -p {{goldens}}
    {{reference}} {{fusor_ai}}/models/motif-video/reference/dump.py {{checkpoint}} {{goldens}}

# A video with the native CLI: `just generate --prompt "a red fox in the snow" --frames 5`.
generate *arguments: model
    target/release/motif-video generate {{model}} {{arguments}}

bench: model
    target/release/motif-video bench {{model}}

images:
    cd vendor/fusor-ai/packages/e2e && npm ci --no-audit --no-fund --silent && npx playwright install chromium
    node scripts/render-images.mjs

site: runtimes page
    rm -rf target/site
    mkdir -p target/site
    cp -R {{app}}/dist/. target/site/
    find target/site -name '.fusor-*.json' -delete
    for bundle in text video; do node scripts/site-bundle.mjs {{model}}/$bundle target/site/model/$bundle || exit 1; done
    cp {{model}}/LICENSE target/site/model/

# The Space holds at most 1 GB, so it gets the page, the runtimes and the license, and the page
# loads the bundles from the model repo fusorlabs/motif-video-2b-web (`just deploy-model`). The
# Space is created as a static Space first: creating it with the upload makes a Gradio Space,
# which Hugging Face refuses for a free organization.
# The site to the Hugging Face Space fusorlabs/motif-video-wasm, configured by space/README.md.
deploy-space: site
    #!/usr/bin/env bash
    set -euo pipefail
    rm -rf target/space
    rsync -a --exclude /model target/site/ target/space/
    rsync -a --include '*/' --include 'LICENSE*' --exclude '*' target/site/model/ target/space/model/
    cp space/README.md target/space/
    uv run --no-project --with huggingface_hub==0.36.2 python - target/space <<'PY'
    import sys
    from huggingface_hub import HfApi

    api = HfApi()
    api.create_repo("fusorlabs/motif-video-wasm", repo_type="space", space_sdk="static", exist_ok=True)
    api.upload_folder(
        repo_id="fusorlabs/motif-video-wasm",
        repo_type="space",
        folder_path=sys.argv[1],
        delete_patterns="*",
        commit_message="Deploy motif-video-wasm {{version}}",
    )
    PY

# Deploy them before the Space whenever a bundle changes: a runtime only loads a bundle compiled
# with the same fusor-ai.
# The site's two bundles, with space/MODEL.md as their card, to the model repo
# fusorlabs/motif-video-2b-web.
deploy-model: site
    #!/usr/bin/env bash
    set -euo pipefail
    cp space/MODEL.md target/site/model/README.md
    uv run --no-project --with huggingface_hub==0.36.2 python - target/site/model <<'PY'
    import sys
    from huggingface_hub import HfApi

    api = HfApi()
    api.create_repo("fusorlabs/motif-video-2b-web", exist_ok=True)
    api.upload_folder(
        repo_id="fusorlabs/motif-video-2b-web",
        folder_path=sys.argv[1],
        delete_patterns="*",
        commit_message="Deploy the motif-video-wasm {{version}} bundles",
    )
    PY

# No fixed inputs: the e2e takes its references from the same build's single-threaded runtime in
# Node; its first image is the checkpoint's own `assets/i2v_sample.jpg`, decoded by the page's
# browser.
fixtures:
