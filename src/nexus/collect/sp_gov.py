"""Esqueleto de coletor para documentos oficiais e secretarias do Governo de São Paulo.

Política de coleta:
- Verificar `robots.txt` via `nexus.collect.policy.PoliteSession`.
- Respeitar atraso mínimo (>= 2.0 s) entre requisições.
- Cachear documentos brutos em `data/raw/sp_gov/` (gitignored) e registrar no `MANIFEST.csv`.
"""

from __future__ import annotations

from nexus.collect.policy import PoliteSession  # noqa: F401
from nexus.config import REPO_URL, Paths


def collect_sp_gov(paths: Paths | None = None) -> None:
    """Coleta atos de reorganização administrativa, secretarias e programas do PPA-SP.

    TODO:
    - Mapear decretos estaduais de criação/reorganização de secretarias desde 2019.
    - Extrair programas do PPA-SP 2024-2027 para vincular a `public_problems.sp_ppa_program`.
    - Atualizar `public_partners.csv` preservando `former_names` e `current_name`.
    """
    _ = paths or Paths.from_root()
    _ = f"CCDs_FAPESP/0.1 ({REPO_URL})"
    raise NotImplementedError(
        "Coletor do Governo de SP ainda em fase de esqueleto; "
        "ver Issue #4 e política em src/nexus/collect/policy.py."
    )
