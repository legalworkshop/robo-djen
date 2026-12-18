"""Gera extensao/icones/icone-{16,32,48,128}.png: quadrado arredondado azul petróleo com um sino claro."""
from pathlib import Path
from PIL import Image, ImageDraw

SAIDA = Path(__file__).resolve().parent.parent / "extensao" / "icones"
FUNDO = (18, 58, 74, 255)
SINO = (240, 247, 250, 255)
G = 1024  # tela de desenho, reduzida depois (suaviza as bordas)


def desenhar() -> Image.Image:
    img = Image.new("RGBA", (G, G), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, G - 1, G - 1), radius=int(G * 0.22), fill=FUNDO)
    cx = G // 2
    # corpo do sino: cúpula + saia aberta
    d.ellipse((cx - 250, 190, cx + 250, 690), fill=SINO)
    d.polygon([(cx - 250, 440), (cx + 250, 440), (cx + 330, 720), (cx - 330, 720)], fill=SINO)
    d.rounded_rectangle((cx - 360, 690, cx + 360, 770), radius=40, fill=SINO)
    # alça no topo e badalo
    d.ellipse((cx - 55, 135, cx + 55, 245), fill=SINO)
    d.ellipse((cx - 95, 760, cx + 95, 880), fill=SINO)
    return img


def main() -> None:
    SAIDA.mkdir(parents=True, exist_ok=True)
    base = desenhar()
    for t in (16, 32, 48, 128):
        base.resize((t, t), Image.LANCZOS).save(SAIDA / f"icone-{t}.png")
        print(f"icone-{t}.png")


if __name__ == "__main__":
    main()
