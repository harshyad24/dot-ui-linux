#!/usr/bin/env python3
"""Original dot-matrix weather icons for nothing-widgets (drawn for dot-ui-linux).

Icons are composed on an 11x11 grid from simple layers (sun, moon, cloud, rain,
snow, bolt). A front layer clears a one-dot gap around itself in the layers
behind it, so overlapping shapes stay readable. 'o' cells are dim (40 %).
Writes <name>-white.svg and <name>-dark.svg with the same size and viewBox as
the previous set, so they drop straight in.
Usage: gen.py OUTDIR
"""
import os
import sys

N = 11


def grid(art, ox=0, oy=0):
    """Text art -> {(x, y): char}, offset by (ox, oy)."""
    cells = {}
    for y, row in enumerate(art.strip('\n').split('\n')):
        for x, ch in enumerate(row):
            if ch in '#o':
                cells[(x + ox, y + oy)] = ch
    return cells


def compose(*layers):
    """Back to front. Each layer knocks out a 1-dot margin in what is behind it."""
    out = {}
    for layer in layers:
        layer, gap = layer if isinstance(layer, tuple) else (layer, True)
        halo = {(x + dx, y + dy) for (x, y) in layer for dx in (-1, 0, 1) for dy in (-1, 0, 1)} if gap else set(layer)
        out = {k: v for k, v in out.items() if k not in halo}
        out.update(layer)
    return {k: v for k, v in out.items() if 0 <= k[0] < N and 0 <= k[1] < N}


SUN = """
.....#.....
..#.....#..
...........
....###....
...#####...
#..#####..#
...#####...
....###....
...........
..#.....#..
.....#.....
"""

SMALL_SUN = """
...#...
#.....#
..###..
.#####.
.#####.
.#####.
..###..
"""

CLOUD = """
.....###...
..##.####..
.#########.
###########
###########
.#########.
"""

CLOUD4 = """
.....###...
..##.####..
.#########.
.#########.
"""

SMALL_CLOUD = """
...###..
.######.
########
########
.######.
"""

TINY_CLOUD = """
..###..
.#####.
#######
.#####.
"""

MOON = """
..####.
.###...
###....
###....
###....
.###...
..####.
"""

RAIN = """
.#...#...#.
...........
..#...#...#
...........
.#...#...#.
"""

SNOW = """
.#...#...#.
...o...o...
.#...#...#.
...o...o...
"""

BOLT = """
....##
...##.
..####
...##.
..##..
.#....
"""

ICONS = {
    'sunny': compose(grid(SUN)),
    'cloudy': compose(grid(CLOUD, 0, 3)),
    'partly_cloudy_day': compose(grid(SMALL_SUN, 4, 0), grid(SMALL_CLOUD, 0, 6)),
    'partly_cloudy_night': compose(grid(MOON, 1, 0), {(7, 2): 'o', (9, 4): 'o'}, grid(TINY_CLOUD, 4, 7)),
    'rain_or_mist': compose(grid(CLOUD, 0, 0), grid(RAIN, 0, 6)),
    'snow_fall': compose(grid(CLOUD, 0, 0), grid(SNOW, 0, 7)),
    'thunder': compose(grid(CLOUD4, 0, 0), (grid(BOLT, 2, 5), False)),
}

VB = 389.0
PITCH = VB / N
R = PITCH * 0.42


def svg(cells, colour):
    out = ["<?xml version='1.0' encoding='utf-8'?>",
           '<!-- dot-ui-linux original weather icon: drawn on an 11x11 dot grid -->',
           f'<svg xmlns="http://www.w3.org/2000/svg" width="73" height="73" viewBox="0 0 {VB:g} {VB:g}">']
    for (x, y), ch in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0])):
        cx, cy = (x + 0.5) * PITCH, (y + 0.5) * PITCH
        op = '' if ch == '#' else ' fill-opacity="0.4"'
        out.append(f'  <circle cx="{cx:.2f}" cy="{cy:.2f}" r="{R:.2f}" fill="{colour}"{op} />')
    out.append('</svg>')
    return '\n'.join(out) + '\n'


def main():
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    for name, cells in ICONS.items():
        for variant, colour in (('white', 'white'), ('dark', '#1a1a1a')):
            with open(os.path.join(outdir, f'{name}-{variant}.svg'), 'w') as f:
                f.write(svg(cells, colour))


if __name__ == '__main__':
    main()
