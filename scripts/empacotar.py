"""Empacota extensao/ em dist/robo-djen-<versao>.zip para envio às lojas.

Uso: python scripts/empacotar.py
Deixa de fora arquivos de teste, mapas e lixo de editor.
"""
import json
import sys
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
EXTENSAO = RAIZ / "extensao"
DIST = RAIZ / "dist"
IGNORAR_NOMES = {".DS_Store", "Thumbs.db"}
IGNORAR_SUFIXOS = (".map", ".test.js", ".spec.js", ".md", ".bak", "~")
IGNORAR_PASTAS = {"test", "tests", "fixtures", "__pycache__", "node_modules", ".git"}


def deve_ignorar(caminho: Path) -> bool:
    rel = caminho.relative_to(EXTENSAO)
    if any(parte in IGNORAR_PASTAS for parte in rel.parts[:-1]):
        return True
    nome = caminho.name
    return nome in IGNORAR_NOMES or nome.endswith(IGNORAR_SUFIXOS)


def main() -> int:
    manifesto = EXTENSAO / "manifest.json"
    if not manifesto.exists():
        print("manifest.json não encontrado em extensao/.", file=sys.stderr)
        return 1
    versao = json.loads(manifesto.read_text(encoding="utf-8"))["version"]
    DIST.mkdir(exist_ok=True)
    destino = DIST / f"robo-djen-{versao}.zip"
    if destino.exists():
        destino.unlink()
    arquivos = sorted(p for p in EXTENSAO.rglob("*") if p.is_file() and not deve_ignorar(p))
    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as z:
        for p in arquivos:
            z.write(p, p.relative_to(EXTENSAO).as_posix())
    print(f"{destino} ({len(arquivos)} arquivos)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
