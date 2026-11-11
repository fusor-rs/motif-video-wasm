#!/usr/bin/env bash
# Checks what `motif-video compile` and the reference read in $1 against the pinned sha256s,
# downloading any file missing (17.3 GB in all): Motif-Technologies/Motif-Video-2B's text encoder,
# transformer, autoencoder, tokenizer, configs, model card and first-image sample, and the
# Apache-2.0 text the card licenses it under.
set -euo pipefail
DIR="$1"
REPO="Motif-Technologies/Motif-Video-2B"
REVISION="6748a1f5861a859aca13b30a0c65dd6f9942ca35"
LICENSE_URL="https://www.apache.org/licenses/LICENSE-2.0.txt"
FILES="
2957deadcb660bb6e411a88c4f8860c5972f7f4eb856ac520d2628d1e225359f  text_encoder/model.safetensors
debbfd838de51b57eea2f077ad1f5080e59b846af4346377531bbee892c4c48d  text_encoder/config.json
3220c5bec16e78ddf8e59c08fecdede7e8d31820cb5b3e69f17fed6a29a0b30c  tokenizer/tokenizer.json
e20ed2c2c1398cc0d008bcc972d5df38554b7a44e975479118dcc999183f6e91  tokenizer/tokenizer_config.json
3ecbfc72e943d6eebff547cd79da516c11cd5273ad8557183c1e9da0695c3541  transformer/diffusion_pytorch_model.safetensors
ae36bb6064de6a352611660cf09968b785e6566026c4ab380b8f32f1c74457ea  transformer/config.json
d6e524b3fffede1787a74e81b30976dce5400c4439ba64222168e607ed19e793  vae/diffusion_pytorch_model.safetensors
a2913889f8086b7afbc69db5e0f3dd0490d7f2ca6b13e4dbd3ff005662aa1c5d  vae/config.json
dfc7fba0096c3ae4a175f5ac5864567279a765e0aee60823da77b22bf5b69bc1  scheduler/scheduler_config.json
5a6f00be62908979e4ba14f844fc07dbf974492784d79e637a5f5ddc6a96f6d9  guider/guider_config.json
52cc0c8a1d34f8bc4b45494086f3cc36d5ed91a909fb31de9486602839a1f4e7  feature_extractor/preprocessor_config.json
00b8eb550ec9988567a56a9cde64389b2fc13923682f68d465bdc031b06385b1  model_index.json
1674499a52b24aa7a7742acf46d605433fd5802f34579b3411c7db4d8e976342  README.md
a3709a6989fc201b9c4332eadc30d34b365a41ef300f6bf5ecc1fdc40a7c8969  assets/i2v_sample.jpg
cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30  LICENSE
"
mkdir -p "$DIR"/{text_encoder,tokenizer,transformer,vae,scheduler,guider,feature_extractor,assets}
if [ ! -s "$DIR/LICENSE" ]; then
  echo "downloading LICENSE"
  curl -fsSL --retry 3 -o "$DIR/LICENSE.part" "$LICENSE_URL"
  mv "$DIR/LICENSE.part" "$DIR/LICENSE"
fi
missing=()
while read -r _ file; do
  if [ -n "$file" ] && [ ! -s "$DIR/$file" ]; then missing+=("$file"); fi
done <<< "$FILES"
# huggingface_hub with hf_xet downloads the 17 GB several times faster than one curl connection.
if [ "${#missing[@]}" -gt 0 ]; then
  uv run --no-project --with huggingface_hub==0.36.2 --with hf_xet==1.8.0 python -I - \
    "$REPO" "$REVISION" "$DIR" "${missing[@]}" <<'PY'
import sys
from huggingface_hub import hf_hub_download

repo, revision, directory, *files = sys.argv[1:]
for file in files:
    print(f"downloading {file}", flush=True)
    hf_hub_download(repo, file, revision=revision, local_dir=directory)
PY
fi
(cd "$DIR" && awk 'NF { print $1 "  " $2 }' <<< "$FILES" | shasum -a 256 -c --quiet -)
