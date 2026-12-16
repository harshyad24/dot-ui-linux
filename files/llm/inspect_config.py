from huggingface_hub import hf_hub_download
import json

repo = "openai/gpt-oss-20b"

files = [
    "config.json",
    "original/config.json",
    "original/dtypes.json",
    "model.safetensors.index.json",
]

for filename in files:
    print("\n" + "=" * 60)
    print("FILE:", filename)
    print("=" * 60)

    try:
        path = hf_hub_download(
            repo_id=repo,
            filename=filename
        )

        with open(path, "r") as f:
            data = json.load(f)

        print(json.dumps(data, indent=2)[:12000])

    except Exception as e:
        print("ERROR:", e)
