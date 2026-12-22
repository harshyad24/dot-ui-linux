#!/usr/bin/env python3
"""Read the text in a picture on this computer (RapidOCR, ONNX): prints JSON [{"t", "s", "box": [[x, y] ×4]}].
Runs in Lumi's venv; the daemon calls it for "scan a table into Calc". Nothing leaves the machine."""
import json, sys


def main(path):
    from rapidocr import RapidOCR
    eng = RapidOCR(params={'Global.log_level': 'error'}) if 'params' in RapidOCR.__init__.__code__.co_varnames else RapidOCR()
    r = eng(path)
    out = []
    for box, txt, sc in zip(r.boxes if r.boxes is not None else [], r.txts or [], r.scores or []):
        out.append({'t': txt, 's': round(float(sc), 3), 'box': [[round(float(x), 1), round(float(y), 1)] for x, y in box]})
    json.dump(out, sys.stdout, ensure_ascii=False)


if __name__ == '__main__':
    main(sys.argv[1])
