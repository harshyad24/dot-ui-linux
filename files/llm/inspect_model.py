from huggingface_hub import HfApi

repo = "openai/gpt-oss-20b"

api = HfApi()

info = api.model_info(
    repo,
    files_metadata=True
)

print("MODEL:", repo)
print("\nFILES:")

for file in info.siblings:
    size = getattr(file, "size", None)

    print(
        file.rfilename,
        f"{size / 1024**3:.2f} GB"
        if size else "Size unavailable"
    )
