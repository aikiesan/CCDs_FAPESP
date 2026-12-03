"""Esqueleto de coletor para páginas institucionais dos centros FAPESP.

Política de coleta:
- Verificar `robots.txt` via `nexus.collect.policy.PoliteSession`.
- Respeitar atraso mínimo (>= 2.0 s) por domínio.
- Cachear páginas brutas em `data/raw/center_sites/` (gitignored) e registrar SHA-256 em
  `data/raw/MANIFEST.csv`.
- Coletar apenas dados profissionais e públicos (sem e-mail pessoal, telefone ou CPF).
"""

from __future__ import annotations

from nexus.collect.policy import PoliteSession  # noqa: F401
from nexus.config import REPO_URL, Paths


def collect_center_sites(paths: Paths | None = None) -> None:
    """Extrai equipes públicas, parceiros e municípios declarados nos sites dos centros.

    TODO:
    - Ler URLs oficiais de `centers.csv` (`url` não vazio).
    - Extrair listas públicas de pesquisadores (nome, ORCID/Lattes quando público) e parceiros.
    - Extrair menções territoriais (municípios paulistas) e gravar em `center_territories.csv`.
    """
    _ = paths or Paths.from_root()
    _ = f"CCDs_FAPESP/0.1 ({REPO_URL})"
    raise NotImplementedError(
        "Coletor de sites dos centros ainda em fase de esqueleto; "
        "ver Issue #7 e política em src/nexus/collect/policy.py."
    )
