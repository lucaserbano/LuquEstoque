#!/usr/bin/env python3
"""Gera a textura de ardosia do tema pedra, a partir de img/ardosia-origem.png.

Uso:  python3 tools/gen-stone.py

A primeira versao comprimia a luminancia da foto inteira para uma faixa escura.
Funcionou para o contraste e falhou para o olho: comprimir globalmente esmaga
tambem o contraste LOCAL, e no aparelho a pedra virou preto chapado.

Aqui a imagem e separada em duas partes. O relevo (passa-alta: a foto menos
uma versao borrada dela) carrega o grao e e reaplicado com ganho. A iluminacao
de fundo (passa-baixa) e descartada quase toda e substituida por uma base
escura constante. Assim o fundo pode ser tao escuro quanto se queira sem que o
grao desapareca junto, e o teto de luminancia continua conhecido — que e o que
sustenta a garantia de contraste do tema.
"""

from pathlib import Path
from PIL import Image, ImageFilter, ImageStat

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "img" / "ardosia-origem.png"
OUT = ROOT / "img" / "ardosia.webp"

LARGURA = 1000          # basta para um telefone; a textura e difusa
QUALIDADE = 72

BASE = 22               # cinza de fundo, em 0-255
GANHO = 3.0             # amplificacao do relevo
RAIO_FINO = 1.4         # corta ruido de sensor, que nao e grao de pedra
RAIO_GROSSO = 24        # separa o grao da iluminacao ampla da foto
RESTO_ILUMINACAO = 0.16 # quanto da variacao ampla da foto sobrevive

# Teto absoluto. NAO e escolha estetica: e o ponto mais claro que a pedra pode
# ter para o texto ainda passar em 4.5:1 sobre ela. Resolvido numericamente;
# subir isso quebra o contraste do tema inteiro. Ver tools/check-contraste.mjs.
TETO = 54


def main():
    im = Image.open(SOURCE).convert("L")
    altura = round(im.height * LARGURA / im.width)
    im = im.resize((LARGURA, altura), Image.LANCZOS)

    # Passa-BANDA, nao passa-alta: o passa-alta puro amplifica o ruido de
    # sensor da foto, que nao e grao de pedra, nao parece pedra e ainda por
    # cima e incompressivel — a textura chegou a 345 KB assim.
    fina = im.filter(ImageFilter.GaussianBlur(RAIO_FINO))
    borrada = im.filter(ImageFilter.GaussianBlur(RAIO_GROSSO))
    media = ImageStat.Stat(borrada).mean[0]

    pf, pb = fina.load(), borrada.load()
    saida = Image.new("L", im.size)
    ps = saida.load()

    piso, teto = 255, 0
    for y in range(im.height):
        for x in range(im.width):
            relevo = pf[x, y] - pb[x, y]              # grao, em torno de zero
            amplo = (pb[x, y] - media) * RESTO_ILUMINACAO
            v = BASE + relevo * GANHO + amplo
            v = 0 if v < 0 else (TETO if v > TETO else int(v))
            ps[x, y] = v
            piso = min(piso, v)
            teto = max(teto, v)

    saida.convert("RGB").save(OUT, "WEBP", quality=QUALIDADE, method=6)

    peso = OUT.stat().st_size
    print(f"{OUT.relative_to(ROOT)}  {LARGURA}x{altura}  {peso / 1024:.0f} KB")
    print(f"luminancia: {piso}..{teto}  (teto permitido {TETO})")
    print(f"ponto mais claro da pedra: #{teto:02x}{teto:02x}{teto:02x}")


if __name__ == "__main__":
    main()
