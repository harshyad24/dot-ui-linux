#!/bin/bash
# Downloads the AI models Studio uses (about 250 MB) into ~/models. Safe to run again: existing files are kept.
#   subject:  isnet-general-use (rembg, Apache-2.0)
#   select:   MobileSAM encoder + decoder (Acly/MobileSAM, Apache-2.0)
#   eraser:   LaMa (Carve/LaMa-ONNX, Apache-2.0)
#   upscale:  Real-ESRGAN General x4v3 (tamnvcc/Real-ESRGAN-General-x4v3_float, BSD-3-Clause)
set -euo pipefail
M="$HOME/models"
mkdir -p "$M/studio" "$M/rembg"
get() {  # URL DEST
    if [ -s "$2" ]; then echo "  = $(basename "$2") (already there)"; return; fi
    echo "  ↓ $(basename "$2")"
    curl -fL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"
}
HF=https://huggingface.co
get "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx" "$M/rembg/isnet-general-use.onnx"
get "$HF/Acly/MobileSAM/resolve/main/mobile_sam_image_encoder.onnx"            "$M/studio/sam_encoder.onnx"
get "$HF/Acly/MobileSAM/resolve/main/sam_mask_decoder_single.onnx"             "$M/studio/sam_decoder.onnx"
get "$HF/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"                          "$M/studio/lama_fp32.onnx"
get "$HF/tamnvcc/Real-ESRGAN-General-x4v3_float/resolve/main/onnx/model.onnx"  "$M/studio/esrgan_general_x4v3.onnx"
echo "Done. Studio's AI tools also need Lumi's Python venv (~/dot-ui/ghost/.venv with onnxruntime, numpy, Pillow)."
