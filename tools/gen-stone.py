#!/usr/bin/env python3
"""Gera a textura de ardosia do tema pedra, a partir de img/ardosia-origem.png.

Uso:  python3 tools/gen-stone.py

Nao basta encolher a foto. Um fundo fotografico tem luminancia variavel, e o
contraste do texto passaria a depender de em que parte da pedra a letra caiu —
o que destroi qualquer garantia de legibilidade. Entao a imagem e comprimida
para uma faixa escura e estreita: o grao continua visivel, mas o ponto mais
claro da pedra fica conhecido, e o contraste pode ser calculado contra ele.
"""

from pathlib import Path
from PIL import Image, ImageEnhance

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "img" / "ardosia-origem.png"
OUT = ROOT / "img" / "ardosia.webp"

LARGURA = 1400          # cobre com folga a tela fisica de um iPhone Pro Max
QUALIDADE = 72

# Faixa de luminancia final, em 0-255. O TETO nao e escolha estetica: e o
# ponto mais claro que a pedra pode ter para o texto ainda passar em 4.5:1
# sobre ela. Foi resolvido numericamente; subir esse valor quebra o contraste
# do tema inteiro. Ver o bloco do tema pedra em styles.css.
PISO, TETO = 20, 54


def main():
    im = Image.open(SOURCE).convert("RGB")
    altura = round(im.height * LARGURA / im.width)
    im = im.resize((LARGURA, altura), Image.LANCZOS)

    # Tira a cor: ardosia real e neutra, e sobra de azul brigaria com o minio.
    im = im.convert("L")

    # Suaviza o contraste antes de comprimir, para o grao nao virar mancha.
    im = ImageEnhance.Contrast(im).enhance(1.05)

    lo, hi = im.getextrema()
    span = max(1, hi - lo)
    faixa = TETO - PISO
    im = im.point(lambda v: PISO + round((v - lo) * faixa / span))

    im = im.convert("RGB")
    im.save(OUT, "WEBP", quality=QUALIDADE, method=6)

    final = im.convert("L").getextrema()
    peso = OUT.stat().st_size
    print(f"{OUT.relative_to(ROOT)}  {LARGURA}x{altura}  {peso / 1024:.0f} KB")
    print(f"luminancia final: {final[0]}..{final[1]} (alvo {PISO}..{TETO})")
    print(f"ponto mais claro da pedra: #{final[1]:02x}{final[1]:02x}{final[1]:02x}")


if __name__ == "__main__":
    main()
