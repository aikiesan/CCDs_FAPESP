"""Importa o inventário oficial dos CCDs publicado em https://ccd.fapesp.br/.

O portal lista os 115 Centros de Ciência para o Desenvolvimento em blocos por eixo temático
(um centro pode aparecer em mais de um eixo). Este módulo:

1. lê a página salva em `data/raw/ccd_portal/` (gitignored) e registra o SHA-256 em
   `data/raw/MANIFEST.csv`;
2. extrai um registro por centro (título, processo, pesquisador responsável, sede, site,
   eixos e instituições parceiras) e grava um retrato versionado em `research/<lote>/`;
3. confere a contagem por chamada contra a página /sobre (2019: 10, 2021: 19, 2023: 20,
   2024: 34, 2025: 32);
4. faz *merge* com `data/tables/`: o portal é a fonte oficial para nome, processo,
   responsável e chamada; campos descritivos do deep research são preservados.

Só órgãos públicos (secretarias estaduais e seus institutos, empresas e autarquias,
prefeituras, órgãos federais) viram `public_partners`. Universidades, empresas privadas e
organizações civis ficam no retrato do lote, sem `partner_id`. Decisões em
`docs/decisions/0004-importacao-portal-ccd.md`.
"""

from __future__ import annotations

import csv
import hashlib
import html
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd

from nexus.collect.deep_research import _merge, _read, _schema_fields, slugify
from nexus.config import Paths

DEFAULT_BATCH = "2026-12-ccd-portal"
PORTAL_URL = "https://ccd.fapesp.br/"
SOBRE_URL = "https://ccd.fapesp.br/sobre"
SOURCE_ID = "src_ccd_portal"
SOBRE_SOURCE_ID = "src_ccd_portal_sobre"

# Propostas selecionadas por chamada, segundo ccd.fapesp.br/sobre.
EXPECTED_PER_CALL = {2019: 10, 2021: 19, 2023: 20, 2024: 34, 2025: 32}

# Ano do processo -> ano da chamada. A chamada de 2021 contratou processos de 2021 a 2023.
PROCESS_YEAR_TO_CALL = {
    2020: 2019,
    2021: 2021,
    2022: 2021,
    2023: 2021,
    2024: 2023,
    2025: 2024,
    2026: 2025,
}

# Centros já presentes nas tabelas cujo processo não basta para o pareamento.
TITLE_TO_CENTER = {
    "Centro Paulista de Estudos em Biogás e Bioprodutos": "cp2b",
    "Centro Paulista de Planejamento Energético Integrado": "cpplei",
    "PROCARNE 60": "procarne_60",
}

# Rótulos curtos para títulos sem sigla (usados como `acronym` e base do `center_id`).
SHORT_LABELS = {
    "2026/04814-2": "CCD Saúde Única Agropecuária",
    "2025/07018-0": "CCD Biodiversidade Agrícola",
    "2025/07122-1": "CCD Resiliência Agrícola",
    "2021/11965-3": "CCD Manejo de Pragas",
    "2021/11968-2": "CCD Sanidade Animal",
    "2026/04903-5": "CCD Solos Arenosos",
    "2024/0109-7": "CCD Crescimento Urbano",
    "2026/04682-9": "CCD Comunicação Pública",
    "2025/07146-8": "CCD Infraestrutura Rodoviária",
    "2025/07114-9": "CCD Cidades Resilientes",
    "2025/07142-2#hidrovias": "CCD Hidrovias Urbanas",
    "2025/07159-2": "CCD Resiliência Urbana",
    "2024/01116-7": "CCD Educação Básica",
    "2026/04965-0": "CCD IA Generativa na Avaliação",
    "2024/01101-0": "CCD Políticas Educacionais",
    "2026/04990-5": "CCD NF-e",
    "2026/04992-8": "CCD Orientações PGE",
    "2025/07078-2": "CCD Esporte Paralímpico",
    "2024/01115-0": "CCD Carbono Neutro",
    "2021/11762-5": "CCD Segurança Hídrica e Alimentar",
    "2025/07154-0": "ARO-HCFMUSP",
    "2021/11872-5": "CCD Xenotransplante",
    "2026/04714-8": "CCD Políticas para o Álcool",
    "2021/11936-3": "CCD Biofármacos",
    "2026/04939-0": "CCD Gênero e Substâncias Psicoativas",
    "2024/01468-0": "CCD Cuidados Paliativos",
    "2020/07065-4": "CCD Radioligantes PSMA",
    "2025/07092-5": "CCD Saúde Mental Música",
    "2026/04958-4": "CCD Agricultura Tropical",
    "2021/11955-8": "CCD Sanidade na Piscicultura",
    "2020/06830-9": "Pescado para Saúde",
    "2020/06950-4": "CCD Conhecimento ao Vivo",
    "2025/07179-3": "CCD Captura de CO2",
    "2026/04962-1#sustenta": "CCD Sustenta Saúde",
    "2021/11959-3": "FGV Cidades",
    "2024/01114-4": "CID-SP Emergências",
    "2025/07151-1": "CEMPAS",
    "2021/11905-0": "InovaHC",
}

LABEL_RE = re.compile(
    r"^(Pesquisador(?:a)? responsável|Instituição-sede|Processo FAPESP|Site|"
    r"Institui\w+\s*(?:e\s*empresas\s+)?parceiras?)\s*:\s*(.*)$"
)
BULLET_RE = re.compile(r"^[•◦·▪\-–]\s*")


# --------------------------------------------------------------------------------------
# Órgãos públicos
# --------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Body:
    name: str
    acronym: str
    type: str
    level: str
    parent_id: str = ""


BODIES: dict[str, Body] = {
    # Estado de SP: secretarias e órgãos centrais
    "saa": Body(
        "Secretaria de Agricultura e Abastecimento do Estado de São Paulo",
        "SAA",
        "secretaria",
        "estadual",
    ),
    "semil": Body(
        "Secretaria de Meio Ambiente, Infraestrutura e Logística do Estado de São Paulo",
        "SEMIL",
        "secretaria",
        "estadual",
    ),
    "ses": Body("Secretaria de Estado da Saúde de São Paulo", "SES", "secretaria", "estadual"),
    "ssp": Body(
        "Secretaria da Segurança Pública do Estado de São Paulo", "SSP", "secretaria", "estadual"
    ),
    "seduc": Body(
        "Secretaria da Educação do Estado de São Paulo", "SEDUC", "secretaria", "estadual"
    ),
    "sduh": Body(
        "Secretaria de Desenvolvimento Urbano e Habitação do Estado de São Paulo",
        "SDUH",
        "secretaria",
        "estadual",
    ),
    "sedpcd": Body(
        "Secretaria dos Direitos da Pessoa com Deficiência do Estado de São Paulo",
        "SEDPcD",
        "secretaria",
        "estadual",
    ),
    "sds": Body(
        "Secretaria de Desenvolvimento Social do Estado de São Paulo",
        "SDS",
        "secretaria",
        "estadual",
    ),
    "scti": Body(
        "Secretaria de Ciência, Tecnologia e Inovação do Estado de São Paulo",
        "SCTI",
        "secretaria",
        "estadual",
    ),
    "sde": Body(
        "Secretaria de Desenvolvimento Econômico do Estado de São Paulo",
        "SDE",
        "secretaria",
        "estadual",
    ),
    "sceic": Body(
        "Secretaria da Cultura, Economia e Indústria Criativas do Estado de São Paulo",
        "SCEIC",
        "secretaria",
        "estadual",
    ),
    "sggd": Body(
        "Secretaria de Gestão e Governo Digital do Estado de São Paulo",
        "SGGD",
        "secretaria",
        "estadual",
    ),
    "sg_sp": Body("Secretaria de Governo do Estado de São Paulo", "SG", "secretaria", "estadual"),
    "sefaz_sp": Body(
        "Secretaria da Fazenda e Planejamento do Estado de São Paulo",
        "SEFAZ",
        "secretaria",
        "estadual",
    ),
    "casa_civil_sp": Body(
        "Casa Civil do Estado de São Paulo", "Casa Civil", "secretaria", "estadual"
    ),
    "casa_militar_sp": Body(
        "Casa Militar do Estado de São Paulo", "Casa Militar", "secretaria", "estadual"
    ),
    "vice_gov_sp": Body(
        "Gabinete do Vice-Governador do Estado de São Paulo",
        "Vice-Governadoria",
        "outro",
        "estadual",
    ),
    "pge_sp": Body("Procuradoria Geral do Estado de São Paulo", "PGE", "outro", "estadual"),
    "cge_sp": Body("Controladoria Geral do Estado de São Paulo", "CGE", "outro", "estadual"),
    "tce_sp": Body("Tribunal de Contas do Estado de São Paulo", "TCE-SP", "outro", "estadual"),
    # Vinculadas da SAA
    "apta": Body(
        "Agência Paulista de Tecnologia dos Agronegócios", "APTA", "agência", "estadual", "saa"
    ),
    "iac": Body("Instituto Agronômico", "IAC", "instituto de pesquisa", "estadual", "saa"),
    "ib_sp": Body("Instituto Biológico", "IB", "instituto de pesquisa", "estadual", "saa"),
    "iz": Body("Instituto de Zootecnia", "IZ", "instituto de pesquisa", "estadual", "saa"),
    "ipesca": Body("Instituto de Pesca", "IP", "instituto de pesquisa", "estadual", "saa"),
    "ital": Body(
        "Instituto de Tecnologia de Alimentos", "Ital", "instituto de pesquisa", "estadual", "saa"
    ),
    "iea_sp": Body(
        "Instituto de Economia Agrícola", "IEA", "instituto de pesquisa", "estadual", "saa"
    ),
    "cati": Body(
        "Coordenadoria de Desenvolvimento Rural Sustentável (antiga CATI)",
        "CDRS/CATI",
        "outro",
        "estadual",
        "saa",
    ),
    "cda_sp": Body("Coordenadoria de Defesa Agropecuária", "CDA", "outro", "estadual", "saa"),
    # Vinculadas da SEMIL
    "ipa": Body(
        "Instituto de Pesquisas Ambientais", "IPA", "instituto de pesquisa", "estadual", "semil"
    ),
    "ff": Body("Fundação Florestal do Estado de São Paulo", "FF", "fundação", "estadual", "semil"),
    "cetesb": Body(
        "Companhia Ambiental do Estado de São Paulo", "CETESB", "agência", "estadual", "semil"
    ),
    "daee": Body(
        "Departamento de Águas e Energia Elétrica (atual SP Águas)",
        "DAEE",
        "autarquia",
        "estadual",
        "semil",
    ),
    # Vinculadas da SES
    "butantan": Body("Instituto Butantan", "Butantan", "instituto de pesquisa", "estadual", "ses"),
    "ial": Body("Instituto Adolfo Lutz", "IAL", "instituto de pesquisa", "estadual", "ses"),
    "iier": Body("Instituto de Infectologia Emílio Ribas", "IIER", "autarquia", "estadual", "ses"),
    "fosp": Body("Fundação Oncocentro de São Paulo", "FOSP", "fundação", "estadual", "ses"),
    "pasteur_sp": Body("Instituto Pasteur", "Pasteur", "instituto de pesquisa", "estadual", "ses"),
    "hcfmusp": Body(
        "Hospital das Clínicas da Faculdade de Medicina da USP",
        "HCFMUSP",
        "autarquia",
        "estadual",
        "ses",
    ),
    "hcfmrp": Body(
        "Hospital das Clínicas da Faculdade de Medicina de Ribeirão Preto da USP",
        "HCFMRP",
        "autarquia",
        "estadual",
        "ses",
    ),
    "hcfmb": Body(
        "Hospital das Clínicas da Faculdade de Medicina de Botucatu",
        "HCFMB",
        "autarquia",
        "estadual",
        "ses",
    ),
    # Demais vinculadas estaduais
    "cdhu": Body(
        "Companhia de Desenvolvimento Habitacional e Urbano do Estado de São Paulo",
        "CDHU",
        "empresa",
        "estadual",
        "sduh",
    ),
    "ipt": Body(
        "Instituto de Pesquisas Tecnológicas do Estado de São Paulo",
        "IPT",
        "instituto de pesquisa",
        "estadual",
    ),
    "seade": Body("Fundação Sistema Estadual de Análise de Dados", "Seade", "fundação", "estadual"),
    "ceetps": Body(
        "Centro Estadual de Educação Tecnológica Paula Souza", "CEETPS", "autarquia", "estadual"
    ),
    "univesp": Body(
        "Universidade Virtual do Estado de São Paulo", "Univesp", "universidade", "estadual"
    ),
    "prodesp": Body(
        "Companhia de Processamento de Dados do Estado de São Paulo",
        "Prodesp",
        "empresa",
        "estadual",
    ),
    "cptm": Body("Companhia Paulista de Trens Metropolitanos", "CPTM", "empresa", "estadual"),
    "metro_sp": Body("Companhia do Metropolitano de São Paulo", "Metrô", "empresa", "estadual"),
    "der_sp": Body(
        "Departamento de Estradas de Rodagem do Estado de São Paulo", "DER", "autarquia", "estadual"
    ),
    "artesp": Body(
        "Agência Reguladora de Serviços Públicos Delegados de Transporte do Estado de São Paulo",
        "ARTESP",
        "agência",
        "estadual",
    ),
    "arsesp": Body(
        "Agência Reguladora de Serviços Públicos do Estado de São Paulo",
        "ARSESP",
        "agência",
        "estadual",
    ),
    "agemcamp": Body("Agência Metropolitana de Campinas", "Agemcamp", "autarquia", "estadual"),
    "agem_sorocaba": Body(
        "Agência Metropolitana de Sorocaba", "Agem Sorocaba", "autarquia", "estadual"
    ),
    "fpa": Body("Fundação Padre Anchieta", "FPA", "fundação", "estadual"),
    "sp_parcerias": Body("Companhia Paulista de Parcerias", "SP Parcerias", "empresa", "estadual"),
    "sabesp": Body(
        "Companhia de Saneamento Básico do Estado de São Paulo", "SABESP", "empresa", "privado"
    ),
    # Federais
    "mapa": Body("Ministério da Agricultura e Pecuária", "MAPA", "ministério", "federal"),
    "embrapa": Body(
        "Empresa Brasileira de Pesquisa Agropecuária", "Embrapa", "empresa", "federal", "mapa"
    ),
    "mcti": Body("Ministério da Ciência, Tecnologia e Inovação", "MCTI", "ministério", "federal"),
    "cemaden": Body(
        "Centro Nacional de Monitoramento e Alertas de Desastres Naturais",
        "CEMADEN",
        "instituto de pesquisa",
        "federal",
        "mcti",
    ),
    "inpe": Body(
        "Instituto Nacional de Pesquisas Espaciais",
        "INPE",
        "instituto de pesquisa",
        "federal",
        "mcti",
    ),
    "cti_ra": Body(
        "Centro de Tecnologia da Informação Renato Archer",
        "CTI",
        "instituto de pesquisa",
        "federal",
        "mcti",
    ),
    "ipen": Body(
        "Instituto de Pesquisas Energéticas e Nucleares", "IPEN", "instituto de pesquisa", "federal"
    ),
    "mcid": Body("Ministério das Cidades", "MCID", "ministério", "federal"),
    "mme": Body("Ministério de Minas e Energia", "MME", "ministério", "federal"),
    "midr": Body(
        "Ministério da Integração e do Desenvolvimento Regional", "MIDR", "ministério", "federal"
    ),
    "dnit": Body(
        "Departamento Nacional de Infraestrutura de Transportes", "DNIT", "autarquia", "federal"
    ),
    "antt": Body("Agência Nacional de Transportes Terrestres", "ANTT", "agência", "federal"),
    "enbpar": Body(
        "Empresa Brasileira de Participações em Energia Nuclear e Binacional (Procel)",
        "ENBPar",
        "empresa",
        "federal",
        "mme",
    ),
    # Municipais e de outros entes
    "pmsp": Body("Prefeitura do Município de São Paulo", "PMSP", "prefeitura", "municipal"),
    "tcm_sp": Body("Tribunal de Contas do Município de São Paulo", "TCMSP", "outro", "municipal"),
    "pm_birigui": Body("Prefeitura Municipal de Birigui", "", "prefeitura", "municipal"),
    "pm_campinas": Body("Prefeitura Municipal de Campinas", "", "prefeitura", "municipal"),
    "pm_conchal": Body("Prefeitura Municipal de Conchal", "", "prefeitura", "municipal"),
    "pm_cordeiropolis": Body(
        "Prefeitura Municipal de Cordeirópolis", "", "prefeitura", "municipal"
    ),
    "pm_itatiba": Body("Prefeitura Municipal de Itatiba", "", "prefeitura", "municipal"),
    "pm_leme": Body("Prefeitura Municipal de Leme", "", "prefeitura", "municipal"),
    "pm_pirassununga": Body("Prefeitura Municipal de Pirassununga", "", "prefeitura", "municipal"),
    "pm_pompeia": Body("Prefeitura Municipal de Pompéia", "", "prefeitura", "municipal"),
    "pm_rio_claro": Body("Prefeitura Municipal de Rio Claro", "", "prefeitura", "municipal"),
    "pm_santa_gertrudes": Body(
        "Prefeitura Municipal de Santa Gertrudes", "", "prefeitura", "municipal"
    ),
    "pm_santo_andre": Body("Prefeitura Municipal de Santo André", "", "prefeitura", "municipal"),
    "pm_santos": Body("Prefeitura Municipal de Santos", "", "prefeitura", "municipal"),
    "pm_sao_carlos": Body("Prefeitura Municipal de São Carlos", "", "prefeitura", "municipal"),
    "pm_sao_jose_dos_campos": Body(
        "Prefeitura Municipal de São José dos Campos", "", "prefeitura", "municipal"
    ),
    "pm_sao_vicente": Body("Prefeitura Municipal de São Vicente", "", "prefeitura", "municipal"),
    "pm_tupa": Body("Prefeitura Municipal de Tupã", "", "prefeitura", "municipal"),
    "pm_valinhos": Body("Prefeitura Municipal de Valinhos", "", "prefeitura", "municipal"),
    "pm_vinhedo": Body("Prefeitura Municipal de Vinhedo", "", "prefeitura", "municipal"),
    "consorcio_abc": Body(
        "Consórcio Intermunicipal Grande ABC", "Consórcio ABC", "outro", "municipal"
    ),
    "pm_porto_alegre": Body(
        "Prefeitura Municipal de Porto Alegre (RS)", "", "prefeitura", "municipal"
    ),
    "pm_extrema": Body("Prefeitura Municipal de Extrema (MG)", "", "prefeitura", "municipal"),
    "gov_rs": Body("Governo do Estado do Rio Grande do Sul", "RS", "outro", "estadual"),
}

# (padrão sobre o texto em ASCII minúsculo, partner_id). A primeira regra que casa vence,
# por isso unidades vinculadas vêm antes das secretarias a que pertencem.
PARTNER_RULES: list[tuple[str, str]] = [
    # federais que citam termos estaduais
    (r"laboratorio federal de defesa|ceplac", "mapa"),
    (r"embrapa", "embrapa"),
    (r"cemaden", "cemaden"),
    (r"pesquisas espaciais", "inpe"),
    (r"renato archer", "cti_ra"),
    (r"energeticas e nucleares|\bipen\b", "ipen"),
    (r"ministerio das cidades", "mcid"),
    (r"ministerio de minas e energia", "mme"),
    (r"integracao e do desenvolvimento regional", "midr"),
    (r"nacional de infraestrutura de transportes", "dnit"),
    (r"transportes terrestres", "antt"),
    (r"enbpar", "enbpar"),
    # municipais
    (r"tribunal de contas do municipio", "tcm_sp"),
    (r"^hospital municipal", "pmsp"),  # hospitais municipais da capital citados no portal
    (
        r"verde e (do )?meio ambiente (de sao paulo|da cidade)|svma|smvma|spurbanismo|"
        r"prefeitura (municipal )?de sao paulo",
        "pmsp",
    ),
    (
        r"(prefeitura|secretaria municipal).*campinas|^secretaria municipal de campinas$",
        "pm_campinas",
    ),
    (r"santo andre|/pmsa\b", "pm_santo_andre"),
    (r"/pmrc\b|prefeitura municipal de rio claro|educacao de rio claro", "pm_rio_claro"),
    (r"/pmsg\b|santa gertrudes", "pm_santa_gertrudes"),
    (r"/pmsc\b|prefeitura municipal de sao carlos", "pm_sao_carlos"),
    (r"pirassununga", "pm_pirassununga"),
    (r"itatiba", "pm_itatiba"),
    (r"valinhos", "pm_valinhos"),
    (r"vinhedo", "pm_vinhedo"),
    (r"(secretaria municipal|secretaria de meio ambiente) de santos", "pm_santos"),
    (r"prefeitura (municipal )?de sao jose dos campos", "pm_sao_jose_dos_campos"),
    (r"prefeitura municipal de birigui", "pm_birigui"),
    (r"prefeitura municipal de conchal", "pm_conchal"),
    (r"prefeitura municipal de cordeiropolis", "pm_cordeiropolis"),
    (r"prefeitura municipal de leme", "pm_leme"),
    (r"prefeitura municipal de pompeia", "pm_pompeia"),
    (r"prefeitura municipal de sao vicente", "pm_sao_vicente"),
    (r"prefeitura municipal de tupa", "pm_tupa"),
    (r"prefeitura de porto alegre", "pm_porto_alegre"),
    (r"prefeitura de extrema", "pm_extrema"),
    (r"governo do estado do rio grande do sul", "gov_rs"),
    (r"consorcio intermunicipal do abc", "consorcio_abc"),
    # vinculadas estaduais
    (r"instituto agronomico|/iac/", "iac"),
    (r"instituto biologico", "ib_sp"),
    (r"instituto de zootecnia", "iz"),
    (r"instituto de pesca\b", "ipesca"),
    (r"tecnologia de alimentos|\bital\b|cetea", "ital"),
    (r"instituto de economia agricola", "iea_sp"),
    (r"\bapta\b|descentralizacao do desenvolvimento", "apta"),
    (r"\bcati\b|assistencia tecnica integral|desenvolvimento rural sustentavel", "cati"),
    (r"coordenadoria de defesa agropecuaria", "cda_sp"),
    (r"cetesb|companhia ambiental", "cetesb"),
    (r"sabesp", "sabesp"),
    (r"daee|aguas e energia eletrica", "daee"),
    (r"instituto de pesquisas ambientais", "ipa"),
    (r"fundacao florestal", "ff"),
    (r"estradas de rodagem", "der_sp"),
    (r"butantan", "butantan"),
    (r"adolfo lutz", "ial"),
    (r"emilio ribas", "iier"),
    (r"oncocentro", "fosp"),
    (r"instituto pasteur", "pasteur_sp"),
    (r"hospital das clinicas.*ribeirao preto", "hcfmrp"),
    (r"hospital das clinicas.*botucatu", "hcfmb"),
    (r"hospital das clinicas", "hcfmusp"),
    (r"cdhu|desenvolvimento habitacional e urbano", "cdhu"),
    (r"pesquisas tecnologicas|\(ipt\)", "ipt"),
    (r"seade", "seade"),
    (r"ceetps|\bfatec\b", "ceetps"),
    (r"univesp", "univesp"),
    (r"prodesp|processamento de dados do estado", "prodesp"),
    (r"cptm|trens metropolitanos", "cptm"),
    (r"metropolitano de sao paulo", "metro_sp"),
    (r"delegados de transporte", "artesp"),
    (r"arsesp|servicos publicos do estado de sao paulo/", "arsesp"),
    (r"agencia metropolitana de campinas", "agemcamp"),
    (r"agencia metropolitana de sorocaba", "agem_sorocaba"),
    (r"padre anchieta", "fpa"),
    (r"sp parcerias", "sp_parcerias"),
    # secretarias e órgãos centrais
    (r"^saa$|agricultura e abastecimento|saasp", "saa"),
    (r"semil|meio ambiente, infraestrutura", "semil"),
    (
        r"^ses$|secretaria (estadual )?da saude|secretaria de saude sp|sssp"
        r"|centro de controle de doencas",
        "ses",
    ),
    (r"^ssp$|seguranca publica", "ssp"),
    (r"^seduc$|secretaria (estadual )?da educacao|/sesp\b|diretoria de ensino", "seduc"),
    (r"^sduh$|desenvolvimento urbano e habitacao", "sduh"),
    (r"^sdpd$|sedpcd|direitos da pessoa com deficiencia", "sedpcd"),
    (r"\bseds\b|desenvolvimento social", "sds"),
    (r"^scti$|ciencia,? tecnologia e inovacao (de sao paulo|sp)", "scti"),
    (r"desenvolvimento economico sp", "sde"),
    (r"^sceic$|cultura, economia e industria criativas", "sceic"),
    (r"^sggd$", "sggd"),
    (r"secretaria estadual de governo", "sg_sp"),
    (r"fazenda e planejamento", "sefaz_sp"),
    (r"casa civil|analise governamental", "casa_civil_sp"),
    (r"casa militar", "casa_militar_sp"),
    (r"vice-governador", "vice_gov_sp"),
    (r"^pge$|procuradoria geral do estado", "pge_sp"),
    (r"^cge$", "cge_sp"),
    (r"tribunal de contas do estado", "tce_sp"),
]
_COMPILED_RULES = [(re.compile(p), pid) for p, pid in PARTNER_RULES]


def ascii_lower(value: str) -> str:
    norm = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    return norm.lower().strip()


def split_partner_item(item: str) -> list[str]:
    """Separa itens compostos ('SEMIL e SGGD', 'X/PMC, Y/PMRC') e limpa pontuação final."""
    marked = re.sub(r"(/[A-Z0-9]{2,15}),\s*", lambda m: m.group(1) + "|", item)
    parts = re.split(r"\||\s+e\s+(?=[A-Z]{3,}|Tribunal)", marked)
    return [p.strip().rstrip(",;. ").strip() for p in parts if p and p.strip(",;. ")]


def match_partner(item: str) -> str:
    """Devolve o `partner_id` do órgão público citado, ou vazio se não for órgão público."""
    key = ascii_lower(item)
    for pattern, pid in _COMPILED_RULES:
        if pattern.search(key):
            return pid
    return ""


# --------------------------------------------------------------------------------------
# Parser
# --------------------------------------------------------------------------------------


@dataclass
class PortalCenter:
    title: str
    categories: list[str] = field(default_factory=list)
    coordinator: str = ""
    host: str = ""
    process_raw: str = ""
    site: str = ""
    partner_format: str = ""  # "curto" (Instituição parceira: X) ou "lista"
    partners: list[str] = field(default_factory=list)
    description: str = ""

    @property
    def process(self) -> str:
        m = re.fullmatch(r"(\d{2}|\d{4})/(\d{5})-(\d)", self.process_raw)
        if not m:
            return ""
        year = m.group(1) if len(m.group(1)) == 4 else f"20{m.group(1)}"
        return f"{year}/{m.group(2)}-{m.group(3)}"

    @property
    def process_year(self) -> int | None:
        m = re.match(r"(\d{2}|\d{4})/", self.process_raw)
        if not m:
            return None
        year = m.group(1)
        return int(year if len(year) == 4 else f"20{year}")

    @property
    def call_year(self) -> int | None:
        return PROCESS_YEAR_TO_CALL.get(self.process_year) if self.process_year else None


def _html_to_lines(fragment: str) -> list[str]:
    fragment = re.sub(r"<br\s*/?>|</p>|</li>|</div>", "\n", fragment)
    fragment = re.sub(r"<[^>]+>", "", fragment)
    text = html.unescape(fragment).replace("\xa0", " ")
    return [re.sub(r"\s+", " ", line).strip() for line in text.splitlines() if line.strip()]


def _parse_body(center: PortalCenter, fragment: str) -> None:
    site = re.search(r"Site:\s*</strong>\s*<a[^>]+href=\"([^\"]+)\"", fragment)
    lines = _html_to_lines(fragment)
    in_partners = False
    desc: list[str] = []
    for line in lines:
        m = LABEL_RE.match(line)
        if m:
            label, value = m.group(1), m.group(2).strip()
            in_partners = False
            if label.startswith("Pesquisador"):
                center.coordinator = value
            elif label == "Instituição-sede":
                center.host = value
            elif label == "Processo FAPESP":
                center.process_raw = value.replace(" ", "")
            elif label == "Site":
                center.site = value
            else:
                in_partners = True
                center.partner_format = "curto" if value else "lista"
                if value:
                    center.partners.extend(split_partner_item(value))
            continue
        if in_partners and BULLET_RE.match(line):
            center.partners.extend(split_partner_item(BULLET_RE.sub("", line)))
            continue
        in_partners = False
        if not BULLET_RE.match(line):
            desc.append(line)
    if site:
        center.site = site.group(1).strip()
    center.description = " ".join(desc)


def parse_portal(page: str) -> list[PortalCenter]:
    """Extrai um registro por centro, unindo as repetições entre eixos temáticos."""
    start = page.find("Conheça os")
    end = page.find("<h1>Notícias</h1>")
    page = page[start if start >= 0 else 0 : end if end >= 0 else len(page)]
    token = re.compile(
        r'<button class="accordion">(.*?)</button>'
        r'|<div class="descAccordion">(.*?)</div>\s*</button>\s*<div class="subpanel">(.*?)</div>'
        r"\s*(?=<button|</div>)",
        re.S,
    )
    category = ""
    centers: dict[str, PortalCenter] = {}
    for m in token.finditer(page):
        if m.group(1) is not None:
            category = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
            continue
        title = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", m.group(2)))).strip()
        if title not in centers:
            center = PortalCenter(title=title)
            _parse_body(center, m.group(3))
            centers[title] = center
        if category and category not in centers[title].categories:
            centers[title].categories.append(category)
    return list(centers.values())


def extract_acronym(title: str) -> str:
    """Encontra a sigla declarada no título, se houver."""
    patterns = [
        r"\(([^()]{2,30})\)\s*(?:/.*)?$",  # ... (CCD-SB100)
        r"^([^\s:][^:]{1,24}?) - ",  # Adapta - Centro ...
        r" - ([A-Za-zÀ-ú0-9\- ]{3,22})$",  # ... - C-Liga
        r"^([A-Z][\w\-]{2,20}): ",  # CF-MED: ...
        r": ([A-Z][\w\-]{2,20})$",  # ...: CCDIP-PcD
        r"\(([^()]{2,30})\)",  # sigla no meio do título
    ]
    for pattern in patterns:
        m = re.search(pattern, title)
        if not m:
            continue
        acr = re.sub(r"\s*-\s*", "-", m.group(1).strip())
        if acr.upper() in {"CCD", "SP"} or len(acr.split()) > 4:
            continue
        return acr
    return ""


# --------------------------------------------------------------------------------------
# Montagem das linhas
# --------------------------------------------------------------------------------------


def _existing_by_process(centers: pd.DataFrame) -> dict[str, str]:
    out: dict[str, str] = {}
    for _, row in centers.iterrows():
        for proc in re.findall(r"\d{4}/\d{5}-\d", row.get("fapesp_process", "")):
            out.setdefault(proc, row["center_id"])
    return out


def _short_label_key(center: PortalCenter, duplicates: set[str]) -> str:
    key = center.process or center.process_raw
    if key in duplicates:
        word = (
            "hidrovias"
            if "Hidrovias" in center.title
            else "sustenta"
            if "Sustenta" in center.title
            else ""
        )
        return f"{key}#{word}" if word else key
    return key


def assign_ids(portal: list[PortalCenter], existing: pd.DataFrame) -> list[dict[str, Any]]:
    """Associa cada centro do portal a um `center_id` (existente ou novo) e marca anomalias."""
    by_process = _existing_by_process(existing)
    by_title = (
        dict(zip(existing["name"], existing["center_id"], strict=True))
        if not existing.empty
        else {}
    )
    existing_ids = set(existing["center_id"]) if not existing.empty else set()
    counts = Counter(c.process for c in portal if c.process)
    duplicates = {p for p, n in counts.items() if n > 1}
    used: set[str] = set()
    out = []
    for center in portal:
        flags = []
        if not center.process:
            flags.append("processo malformado no portal")
        elif center.process_raw != center.process:
            flags.append("ano do processo com dois dígitos no portal")
        if center.process in duplicates:
            flags.append("processo repetido no portal")
        center_id = next(
            (cid for prefix, cid in TITLE_TO_CENTER.items() if center.title.startswith(prefix)), ""
        )
        if not center_id:
            center_id = by_title.get(center.title, "")
        if not center_id and center.process and center.process not in duplicates:
            center_id = by_process.get(center.process, "")
        acronym = extract_acronym(center.title)
        label = SHORT_LABELS.get(_short_label_key(center, duplicates)) or SHORT_LABELS.get(
            center.process_raw
        )
        acronym = label or acronym or ""
        matched = bool(center_id)
        if not acronym and not matched:
            raise ValueError(
                f"Centro sem sigla nem rótulo curto: {center.title!r} ({center.process_raw})"
            )
        if not center_id:
            center_id = slugify(acronym)
            if center_id in existing_ids or center_id in used:
                center_id = f"{center_id}_{(center.process_year or 0)}"
        if center_id in used:
            raise ValueError(f"center_id repetido no portal: {center_id}")
        used.add(center_id)
        out.append(
            {
                "center": center,
                "center_id": center_id,
                "acronym": acronym,
                "matched": matched,
                "flags": flags,
                "duplicate_process": center.process in duplicates,
                "doubtful": not center.process or center.process in duplicates,
            }
        )
    return out


def check_call_counts(assigned: list[dict[str, Any]]) -> dict[int, int]:
    counts = Counter(a["center"].call_year for a in assigned)
    found = {year: counts.get(year, 0) for year in EXPECTED_PER_CALL}
    if found != EXPECTED_PER_CALL or sum(counts.values()) != sum(EXPECTED_PER_CALL.values()):
        raise ValueError(
            f"Contagem por chamada diverge de /sobre: {dict(counts)} != {EXPECTED_PER_CALL}"
        )
    return found


def _theme_id(category: str) -> str:
    return f"ccd_{slugify(category)}"


def _summary(description: str, limit: int = 600) -> str:
    """Primeiro trecho da descrição, sem o rótulo de lista que a encerra ('Linhas de pesquisa:')."""
    text = re.sub(r"\s*[^.:]*:$", "", description).strip()
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:") + " …"


def _status(start_year: int | None) -> str:
    if start_year is None:
        return "unknown"
    return "active" if start_year >= 2024 else "unknown"


def build_rows(
    portal: list[PortalCenter], existing_centers: pd.DataFrame, retrieved_at: str, raw_path: str
) -> dict[str, list[dict[str, Any]]]:
    assigned = assign_ids(portal, existing_centers)
    check_call_counts(assigned)
    existing = (
        {r["center_id"]: r for _, r in existing_centers.iterrows()}
        if not existing_centers.empty
        else {}
    )

    centers, themes, center_themes, partners, center_partners = [], {}, [], {}, []
    snapshot_centers, snapshot_partners = [], []
    for a in assigned:
        c: PortalCenter = a["center"]
        cid = a["center_id"]
        old = existing.get(cid, {})
        process = c.process
        if a["duplicate_process"] and old.get("fapesp_process"):
            process = old["fapesp_process"]  # mantém o processo curado quando o portal repete
        url = c.site if c.site.startswith("http") else ""
        row = {
            "center_id": cid,
            "acronym": old.get("acronym") or a["acronym"],
            "name": c.title,
            "program": "CCD",
            "host_institution": old.get("host_institution") or c.host,
            "host_unit": old.get("host_unit", ""),
            "city": old.get("city", ""),
            "start_date": old.get("start_date", ""),
            "end_date": old.get("end_date", ""),
            "start_year": old.get("start_year") or (c.process_year or ""),
            "end_year": old.get("end_year", ""),
            "call_year": c.call_year or "",
            "status": old.get("status") or _status(c.process_year),
            "fapesp_process": process or old.get("fapesp_process", ""),
            "url": url or old.get("url", ""),
            "coordinator": c.coordinator or old.get("coordinator", ""),
            "summary": old.get("summary") or _summary(c.description),
            "territorial_scope": old.get("territorial_scope", ""),
            "source_id": SOURCE_ID,
            "confidence": "probable" if a["doubtful"] else "confirmed",
        }
        centers.append(row)
        for cat in c.categories:
            tid = _theme_id(cat)
            themes[tid] = {
                "theme_id": tid,
                "label": f"{cat} (eixo do portal CCD)",
                "parent_id": "",
                "source_id": SOURCE_ID,
                "confidence": "confirmed",
            }
            center_themes.append(
                {
                    "center_id": cid,
                    "theme_id": tid,
                    "weight": 1.0,
                    "source_id": SOURCE_ID,
                    "confidence": "confirmed",
                }
            )
        seen: set[str] = set()
        for item in c.partners:
            pid = match_partner(item)
            snapshot_partners.append(
                {
                    "center_id": cid,
                    "fapesp_process": c.process_raw,
                    "partner_raw": item,
                    "partner_id": pid,
                    "formato": c.partner_format,
                }
            )
            if not pid or pid in seen:
                continue
            seen.add(pid)
            body = BODIES[pid]
            partners[pid] = {
                "partner_id": pid,
                "name": body.name,
                "acronym": body.acronym,
                "type": body.type,
                "level": body.level,
                "parent_id": body.parent_id,
                "source_id": SOURCE_ID,
                "confidence": "confirmed",
            }
            demand = c.partner_format == "curto" and c.call_year == 2025
            center_partners.append(
                {
                    "center_id": cid,
                    "partner_id": pid,
                    "role": "demandante" if demand else "a classificar",
                    "evidence": f'Portal CCD: "{item}"'
                    + (
                        " (formato 'Instituição parceira' da chamada 2025: órgão proponente)"
                        if demand
                        else ""
                    ),
                    "source_id": SOURCE_ID,
                    "confidence": "probable" if demand else "confirmed",
                }
            )
        snapshot_centers.append(
            {
                "center_id": cid,
                "ja_existia": "sim" if a["matched"] else "não",
                "titulo": c.title,
                "sigla": a["acronym"],
                "chamada": c.call_year or "",
                "processo_portal": c.process_raw,
                "processo_normalizado": c.process,
                "alertas": "; ".join(a["flags"]),
                "pesquisador_responsavel": c.coordinator,
                "instituicao_sede": c.host,
                "site": c.site,
                "eixos": "; ".join(c.categories),
                "formato_parceiros": c.partner_format,
            }
        )
    for pid in list(partners):
        parent = partners[pid]["parent_id"]
        while parent and parent not in partners:
            b = BODIES[parent]
            partners[parent] = {
                "partner_id": parent,
                "name": b.name,
                "acronym": b.acronym,
                "type": b.type,
                "level": b.level,
                "parent_id": b.parent_id,
                "source_id": SOURCE_ID,
                "confidence": "confirmed",
            }
            parent = b.parent_id
    sources = [
        {
            "source_id": SOURCE_ID,
            "url": PORTAL_URL,
            "title": "Portal CCD/FAPESP: Conheça os 115 Centros",
            "publisher": "FAPESP",
            "retrieved_at": retrieved_at,
            "raw_path": raw_path,
            "notes": "Inventário oficial dos CCDs por eixo temático: processo, pesquisador "
            "responsável, sede e instituições parceiras. Retrato normalizado em research/"
            + DEFAULT_BATCH
            + "/.",
        },
        {
            "source_id": SOBRE_SOURCE_ID,
            "url": SOBRE_URL,
            "title": "Portal CCD/FAPESP: Sobre (propostas selecionadas por chamada)",
            "publisher": "FAPESP",
            "retrieved_at": retrieved_at,
            "raw_path": raw_path.replace("ccd_portal_", "ccd_sobre_"),
            "notes": "Contagem oficial por chamada: 2019: 10; 2021: 19; 2023: 20; 2024: 34; "
            "2025: 32 (total 115).",
        },
    ]
    return {
        "sources": sources,
        "centers": centers,
        "themes": list(themes.values()),
        "center_themes": center_themes,
        "public_partners": list(partners.values()),
        "center_partners": center_partners,
        "_snapshot_centers": snapshot_centers,
        "_snapshot_partners": snapshot_partners,
    }


# --------------------------------------------------------------------------------------
# Escrita
# --------------------------------------------------------------------------------------


def _merge_center_partners(paths: Paths, new_rows: list[dict[str, Any]]) -> pd.DataFrame:
    """Upsert que nunca rebaixa um papel classificado e não duplica o par centro-órgão."""
    fields = _schema_fields(paths, "center_partners")
    path = paths.tables_dir / "center_partners.csv"
    existing = _read(path)
    rows = [{f: str(r.get(f, "")) for f in fields} for _, r in existing.iterrows()]
    for new in new_rows:
        rec = {f: "" if new.get(f) is None else str(new.get(f, "")) for f in fields}
        pair = [
            i
            for i, r in enumerate(rows)
            if r["center_id"] == rec["center_id"] and r["partner_id"] == rec["partner_id"]
        ]
        if any(rows[i]["role"] != "a classificar" for i in pair):
            continue  # papel já classificado (curadoria ou execução anterior) prevalece
        if pair:
            rows[pair[0]] = rec  # substitui no lugar, para que reexecuções não reordenem
            rows = [r for i, r in enumerate(rows) if i not in pair[1:]]
        else:
            rows.append(rec)
    df = pd.DataFrame(rows, columns=fields)
    df.to_csv(path, index=False, lineterminator="\n")
    return df


def _write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def record_manifest(paths: Paths, entries: list[tuple[str, str, Path]]) -> None:
    """Acrescenta (ou atualiza) linhas url/retrieved_at/sha256/path em data/raw/MANIFEST.csv.

    Como no coletor do OpenAlex, `path` é relativo a `data/raw/`.
    """
    manifest = paths.manifest_path
    rows = _read(manifest).to_dict("records") if manifest.exists() else []
    root = paths.raw_dir.resolve()
    for url, retrieved_at, file in entries:
        file = file.resolve()
        rel = file.relative_to(root).as_posix()
        rows = [r for r in rows if r.get("path") != rel]
        rows.append(
            {"url": url, "retrieved_at": retrieved_at, "sha256": _sha256(file), "path": rel}
        )
    _write_csv(manifest, sorted(rows, key=lambda r: r["path"]))


def latest_raw(paths: Paths, prefix: str = "ccd_portal_") -> Path:
    files = sorted((paths.raw_dir / "ccd_portal").glob(f"{prefix}*.html"))
    if not files:
        raise FileNotFoundError(
            "Nenhuma página do portal em data/raw/ccd_portal/. Salve https://ccd.fapesp.br/ como "
            "data/raw/ccd_portal/ccd_portal_AAAA-MM-DD.html."
        )
    return files[-1]


def import_ccd_portal(paths: Paths | None = None, html_path: Path | None = None) -> dict[str, Any]:
    """Importa a página do portal para `data/tables/` e grava o retrato em `research/`."""
    cfg = paths or Paths.from_root()
    raw = Path(html_path) if html_path else latest_raw(cfg)
    m = re.search(r"(\d{4}-\d{2}-\d{2})", raw.name)
    retrieved_at = m.group(1) if m else date.today().isoformat()
    inside_raw = raw.resolve().is_relative_to(cfg.raw_dir.resolve())
    root = cfg.root.resolve()
    raw_rel = (
        raw.resolve().relative_to(root).as_posix()
        if raw.resolve().is_relative_to(root)
        else raw.name
    )
    portal = parse_portal(raw.read_text(encoding="utf-8"))
    existing_centers = _read(cfg.tables_dir / "centers.csv")
    rows = build_rows(portal, existing_centers, retrieved_at, raw_rel)

    batch_dir = cfg.root / "research" / DEFAULT_BATCH
    _write_csv(batch_dir / "centros.csv", rows["_snapshot_centers"])
    _write_csv(batch_dir / "parceiros.csv", rows["_snapshot_partners"])

    if inside_raw:
        entries = [(PORTAL_URL, retrieved_at, raw)]
        sobre = raw.with_name(raw.name.replace("ccd_portal_", "ccd_sobre_"))
        if sobre.exists():
            entries.append((SOBRE_URL, retrieved_at, sobre))
        record_manifest(cfg, entries)

    counts: dict[str, Any] = {}
    modes = {"public_partners": "fill"}
    for resource in ["sources", "public_partners", "centers", "themes", "center_themes"]:
        df = _merge(cfg, resource, rows[resource], mode=modes.get(resource, "replace"))
        counts[resource] = int(len(df))
    counts["center_partners"] = int(len(_merge_center_partners(cfg, rows["center_partners"])))
    counts["portal_centers"] = len(portal)
    counts["portal_partner_mentions"] = len(rows["_snapshot_partners"])
    counts["portal_partner_mentions_mapped"] = sum(
        1 for r in rows["_snapshot_partners"] if r["partner_id"]
    )
    return counts
