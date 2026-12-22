#!/usr/bin/env python3
"""Read GPT-OSS's model file once at the lowest priority, so the first F5 after login loads in seconds (the file sits in
the page cache, which the system gives back the moment anything needs the memory). Skipped when memory is tight."""
import glob, os, sys, time

files = glob.glob(os.path.expanduser('~/.cache/huggingface/hub/models--ggml-org--gpt-oss-20b-GGUF/snapshots/*/*.gguf'))
if not files:
    sys.exit(0)
path = os.path.realpath(files[0])
size = os.path.getsize(path)
avail = 0
with open('/proc/meminfo') as f:
    for line in f:
        if line.startswith('MemAvailable:'):
            avail = int(line.split()[1]) * 1024
if avail < size + 1.5 * 2 ** 30:          # it would push out files that are in use: leave it
    print(f'prewarm skipped: {avail / 2**30:.1f} GB available', file=sys.stderr)
    sys.exit(0)
t = time.time()
with open(path, 'rb', buffering=0) as f:
    while f.read(16 * 2 ** 20):
        pass
print(f'prewarm: {size / 2**30:.1f} GB read in {time.time() - t:.0f} s', file=sys.stderr)
