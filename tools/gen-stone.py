#!/usr/bin/env python3
"""Gera a textura de ardosia do tema pedra, a partir de img/ardosia-origem.jpeg.

Uso:  python3 tools/gen-stone.py

Historico util, porque as duas tentativas anteriores erraram em direcoes
opostas:

1. Comprimir a luminancia da foto inteira para uma faixa escura. Esmagou o
   contraste local junto e a pedra virou preto chapado no aparelho.
2. Reconstruir o relevo com passa-banda e ganho alto. Trouxe a textura de
   volta, mas grossa demais: parecia rocha lascada, nao ardosia polida.

A fonte atual ja tem o carater certo — micro-granulado denso com riscos finos,
macro liso. Entao aqui nao ha filtro nenhum: so um ganho linear que traz o
topo da faixa para o TETO permitido. Escalar preserva a razao entre grao e
fundo, ou seja, preserva o carater da foto; so a torna mais escura.

O corte usa percentil, nao o maximo: a foto tem alguns pontos claros isolados
que sozinhos puxariam a escala inteira para baixo e lavariam a textura.
"""

from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "img" / "ardosia-origem.jpeg"
OUT = ROOT / "img" / "ardosia.webp"

LARGURA = 1200
QUALIDADE = 82          # grao fino sofre com compressao agressiva

PERCENTIL = 99.5        # acima disso sao pontos isolados; podem ser cortados

# Teto absoluto. NAO e escolha estetica: e o ponto mais claro que a pedra pode
# ter para o texto ainda passar em 4.5:1 sobre ela. Resolvido numericamente;
# subir isso quebra o contraste do tema inteiro. Ver tools/check-contraste.mjs.
TETO = 54


def main():
    im = Image.open(SOURCE).convert("L")
    altura = round(im.height * LARGURA / im.width)
    im = im.resize((LARGURA, altura), Image.LANCZOS)

    hist = im.histogram()
    total = sum(hist)
    acumulado = 0
    corte = 255
    for valor, n in enumerate(hist):
        acumulado += n
        if acumulado >= total * PERCENTIL / 100:
            corte = max(1, valor)
            break

    ganho = TETO / corte
    im = im.point(lambda v: min(TETO, round(v * ganho)))

    im.convert("RGB").save(OUT, "WEBP", quality=QUALIDADE, method=6)

    piso, teto = im.getextrema()
    peso = OUT.stat().st_size
    print(f"{OUT.relative_to(ROOT)}  {LARGURA}x{altura}  {peso / 1024:.0f} KB")
    print(f"percentil {PERCENTIL} da fonte: {corte}  ->  ganho {ganho:.2f}")
    print(f"luminancia final: {piso}..{teto}  (teto permitido {TETO})")


if __name__ == "__main__":
    main()
