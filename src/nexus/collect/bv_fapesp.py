"""Esqueleto de coletor para a Biblioteca Virtual da FAPESP (bv.fapesp.br).

Política de coleta:
- Verificar `robots.txt` via `nexus.collect.policy.PoliteSession`.
- Respeitar atraso mínimo (>= 2.0 s) entre requisições.
- Cachear HTML/JSON bruto apenas em `data/raw/bv_fapesp/` (gitignored) e registrar em
  `data/raw/MANIFEST.csv`, sem republicar páginas de terceiros no repositório.
"""

from __future__ import annotations

from nexus.collect.policy import PoliteSession  # noqa: F401
from nexus.config import REPO_URL, Paths


def collect_bv_fapesp(paths: Paths | None = None) -> None:
    """Coleta processos, coordenadores e auxílios vinculados na BV FAPESP.

    TODO:
    - Mapear URLs públicas de busca e páginas de processo em `https://bv.fapesp.br/`.
    - Extrair número do processo, vigência, instituição sede, pesquisador responsável e resumo.
    - Gravar resultados normalizados com `source_id` e `confidence = "confirmed"` em `centers.csv`.
    """
    _ = paths or Paths.from_root()
    _ = f"CCDs_FAPESP/0.1 ({REPO_URL})"
    raise NotImplementedError(
        "Coletor BV FAPESP ainda em fase de mapeamento; "
        "ver Issue #1-#3 e política em src/nexus/collect/policy.py."
    )
