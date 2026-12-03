"""Política compartilhada de coleta cortês, cache em data/raw/ e registro no MANIFEST.csv."""

from __future__ import annotations

import csv
import hashlib
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx

MANIFEST_FIELDS = ["url", "retrieved_at", "sha256", "path"]


class RobotsDisallowedError(RuntimeError):
    """Erro levantado quando o robots.txt bloqueia a URL solicitada."""


class PoliteSession:
    """Gerencia atraso entre requisições, verificação de robots.txt e cache bruto."""

    def __init__(
        self,
        raw_dir: Path,
        manifest_path: Path,
        user_agent: str,
        min_delay_seconds: float = 1.0,
        respect_robots: bool = True,
        client: httpx.Client | None = None,
    ) -> None:
        self.raw_dir = raw_dir
        self.manifest_path = manifest_path
        self.user_agent = user_agent
        self.min_delay_seconds = min_delay_seconds
        self.respect_robots = respect_robots
        self._last_request_ts = 0.0
        self._robots_cache: dict[str, RobotFileParser | None] = {}
        self._owns_client = client is None
        self.client = client or httpx.Client(
            headers={"User-Agent": user_agent},
            timeout=30.0,
            follow_redirects=True,
        )

    def close(self) -> None:
        if self._owns_client:
            self.client.close()

    def __enter__(self) -> PoliteSession:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request_ts
        if elapsed < self.min_delay_seconds:
            time.sleep(self.min_delay_seconds - elapsed)
        self._last_request_ts = time.monotonic()

    def can_fetch(self, url: str) -> bool:
        """Verifica permissão em robots.txt quando `respect_robots` está ativo."""
        if not self.respect_robots:
            return True
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin not in self._robots_cache:
            rp = RobotFileParser()
            robots_url = f"{origin}/robots.txt"
            try:
                resp = self.client.get(robots_url, timeout=10.0)
                if resp.status_code == 200:
                    rp.parse(resp.text.splitlines())
                    self._robots_cache[origin] = rp
                else:
                    self._robots_cache[origin] = None
            except httpx.HTTPError:
                self._robots_cache[origin] = None
        cached = self._robots_cache[origin]
        if cached is None:
            return True
        return cached.can_fetch(self.user_agent, url)

    def fetch_and_cache(
        self,
        url: str,
        rel_path: str,
        params: dict[str, str] | None = None,
    ) -> tuple[bytes, Path]:
        """Executa GET respeitando robots.txt e atraso, grava em data/raw/ e atualiza MANIFEST."""
        if not self.can_fetch(url):
            raise RobotsDisallowedError(f"Coleta bloqueada por robots.txt: {url}")

        self._throttle()
        response = self.client.get(url, params=params)
        response.raise_for_status()
        content = response.content

        target = self.raw_dir / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)

        digest = hashlib.sha256(content).hexdigest()
        retrieved_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        self._append_manifest(str(response.url), retrieved_at, digest, rel_path)
        return content, target

    def _append_manifest(self, url: str, retrieved_at: str, sha256: str, rel_path: str) -> None:
        self.manifest_path.parent.mkdir(parents=True, exist_ok=True)
        write_header = not self.manifest_path.exists() or self.manifest_path.stat().st_size == 0
        with self.manifest_path.open("a", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=MANIFEST_FIELDS)
            if write_header:
                writer.writeheader()
            writer.writerow(
                {
                    "url": url,
                    "retrieved_at": retrieved_at,
                    "sha256": sha256,
                    "path": rel_path.replace("\\", "/"),
                }
            )
