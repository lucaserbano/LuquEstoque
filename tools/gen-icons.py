#!/usr/bin/env python3
"""Gera os icones do PWA a partir de Logo_LuquEstoque.png.

Uso:  python3 tools/gen-icons.py

A arte-fonte ja e quadrada e opaca sobre preto, entao os icones normais sao
apenas redimensionamentos. O icone maskable precisa de folga extra: o Android
recorta ate ~20% de cada borda, e sem a folga as pontas da capsula somem.
"""

from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "Logo_LuquEstoque.png"
OUT = ROOT / "icons"

# Preto puro, igual ao fundo da propria arte. Usar o --bg do app (#050505)
# aqui deixa uma emenda quadrada visivel em volta da arte no icone maskable.
BG = (0, 0, 0, 255)

# Fracao da largura do canvas ocupada pela arte no icone maskable.
# 0.76 deixa 12% de folga por lado, dentro da safe zone exigida pelo Android.
MASKABLE_SCALE = 0.76


def flatten(img):
    """Achata sobre BG. A fonte atual e opaca, mas nao custa garantir:
    icone de home screen com alpha vira sujeira no iOS."""
    base = Image.new("RGBA", img.size, BG)
    return Image.alpha_composite(base, img)


def plain(src, size, path):
    src.resize((size, size), Image.LANCZOS).convert("RGB").save(path)
    print(f"  {path.relative_to(ROOT)}  {size}x{size}")


def maskable(src, size, path):
    art = round(size * MASKABLE_SCALE)
    canvas = Image.new("RGBA", (size, size), BG)
    offset = (size - art) // 2
    canvas.paste(src.resize((art, art), Image.LANCZOS), (offset, offset))
    canvas.convert("RGB").save(path)
    print(f"  {path.relative_to(ROOT)}  {size}x{size} (safe zone {MASKABLE_SCALE:.0%})")


def main():
    src = flatten(Image.open(SOURCE).convert("RGBA"))
    w, h = src.size
    if w != h:
        raise SystemExit(f"esperava arte quadrada, veio {w}x{h}")

    OUT.mkdir(exist_ok=True)
    print(f"fonte: {SOURCE.name} ({w}x{h})")

    plain(src, 192, OUT / "icon-192.png")
    plain(src, 512, OUT / "icon-512.png")
    plain(src, 180, OUT / "apple-touch-icon-180.png")
    maskable(src, 512, OUT / "icon-maskable-512.png")

    # Marca usada dentro do app, no cabecalho.
    plain(src, 128, OUT / "logo.png")


if __name__ == "__main__":
    main()