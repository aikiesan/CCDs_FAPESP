/**
 * Formas dos sete arquivos exportados por `nexus build` / `nexus networks` em viz/data/.
 * Campos que a exportação às vezes omite são opcionais; números chegam como number,
 * exceto onde o CSV de origem os mantém como texto (anos em centers.json).
 */

export type ProgramCode = "CCD" | "CEPID" | "CPA" | "CPE" | (string & {});
export type Confidence = "confirmed" | "probable" | "to_verify" | (string & {});
export type CenterStatus = "active" | "ended" | "planned" | "unknown" | (string & {});

/* ---------- summary.json ---------- */

export interface SummaryCounts {
  centers: number;
  public_partners: number;
  root_secretariats: number;
  public_problems: number;
  themes: number;
  municipalities: number;
  people: number;
  outputs: number;
  joint_projects: number;
  potential_edges: number;
  real_edges: number;
  gap_edges: number;
  priority_gap_edges: number;
}

export interface PortfolioTotals {
  researchers: number;
  fellowships_active: number;
  fellowships_ended: number;
  fellowships_total: number;
  subgrants_total: number;
}

export interface CallCount {
  call_year: number;
  count: number;
}

export interface TopSecretariat {
  partner_id: string;
  acronym: string;
  name: string;
  type: string;
  level: string;
  center_count: number;
}

export interface Summary {
  generated_at: string;
  has_unverified_records: boolean;
  counts: SummaryCounts;
  portfolio_totals?: PortfolioTotals;
  by_program?: Record<string, number>;
  by_confidence?: Record<string, number>;
  by_status?: Record<string, number>;
  ccd_calls?: CallCount[];
  top_secretariats?: TopSecretariat[];
}

/* ---------- centers.json ---------- */

export interface CenterPartner {
  partner_id: string;
  root_partner_id: string;
  root_acronym: string;
  acronym: string;
  name: string;
  role: string;
  evidence: string;
  confidence: Confidence;
}

export interface PartnerRef {
  partner_id: string;
  acronym: string;
  name: string;
}

export interface Problem {
  problem_id: string;
  label: string;
  domain: string;
  sdg: string;
  evidence?: string;
  confidence?: Confidence;
}

export interface ThemeRef {
  theme_id: string;
  label: string;
  weight: number;
}

export interface Territory {
  ibge_code: string;
  name: string;
  activity_type: string;
}

export interface Portfolio {
  total_researchers: number;
  linked_fellowships_active: number;
  linked_fellowships_ended: number;
  linked_subgrants_active: number;
  linked_subgrants_ended: number;
}

export interface RealNeighbor {
  center_id: string;
  acronym: string;
  program: ProgramCode;
  weight: number;
  shared_people: number;
  coauthored_outputs: number;
  joint_projects: number;
}

export interface GapNeighbor {
  center_id: string;
  acronym: string;
  program: ProgramCode;
  gap_score: number;
  potential_weight: number;
  real_weight: number;
  shared_themes: string;
  shared_partners: string;
}

export interface CenterOutput {
  output_id: string;
  title: string;
  /** sistema_implantado, plataforma_dados, nota_tecnica, protocolo_norma, capacitacao_gestores, plano_politica */
  type: string;
  /** Ano de entrega (ano inicial quando a fonte traz um intervalo). */
  year: number | null;
  confidence: Confidence;
}

export interface Center {
  center_id: string;
  acronym: string;
  name: string;
  program: ProgramCode;
  host_institution: string;
  host_unit: string;
  city: string;
  start_date: string;
  end_date: string;
  start_year: string;
  end_year: string;
  call_year: string;
  status: CenterStatus;
  fapesp_process: string;
  url: string;
  coordinator: string;
  summary: string;
  territorial_scope: string;
  source_id: string;
  confidence: Confidence;
  partners: CenterPartner[];
  root_secretariats: PartnerRef[];
  problems: Problem[];
  outputs?: CenterOutput[];
  themes: ThemeRef[];
  territories: Territory[];
  portfolio: Portfolio;
  real_degree: number;
  top_real_neighbors: RealNeighbor[];
  top_gap_neighbors: GapNeighbor[];
}

/* ---------- matrix.json ---------- */

export interface MatrixPartner {
  partner_id: string;
  name: string;
  acronym: string;
  type: string;
  level: string;
  parent_id?: string;
  current_name?: string;
  former_names?: string;
  source_id?: string;
  confidence?: Confidence;
  center_count?: number;
}

export interface MatrixCenter {
  center_id: string;
  acronym: string;
  name: string;
  program: ProgramCode;
  call_year: string;
  host_unit: string;
  confidence: Confidence;
}

export interface MatrixCell {
  center_id: string;
  center_acronym: string;
  center_name: string;
  program: ProgramCode;
  call_year: string;
  partner_id: string;
  partner_acronym: string;
  partner_name: string;
  partner_type: string;
  root_partner_id?: string;
  root_acronym?: string;
  role: string;
  evidence: string;
  confidence: Confidence;
  problems: Problem[];
  sub_partners?: string[];
}

export interface MatrixData {
  partners: MatrixPartner[];
  centers: MatrixCenter[];
  problems: Problem[];
  cells: MatrixCell[];
  secretariat_groups?: {
    root_partners: MatrixPartner[];
    grouped_cells: MatrixCell[];
  };
}

/* ---------- network.json ---------- */

export interface NetworkNode {
  id: string;
  acronym: string;
  name: string;
  program: ProgramCode;
  host_institution: string;
  host_unit: string;
  status: CenterStatus;
  confidence: Confidence;
  total_researchers: number;
  real_degree: number;
}

export interface PotentialEdge {
  source: string;
  target: string;
  weight: number;
  theme_jaccard: number;
  territory_jaccard: number;
  partner_jaccard: number;
  shared_themes: string;
  shared_municipalities: string;
  shared_partners: string;
}

export interface RealEdge {
  source: string;
  target: string;
  weight: number;
  coauthored_outputs: number;
  shared_people: number;
  joint_projects: number;
  raw_count: number;
}

export interface GapEdge {
  source: string;
  target: string;
  gap_score: number;
  potential_weight: number;
  real_weight: number;
  is_priority_gap: boolean | string;
  shared_themes: string;
  shared_municipalities: string;
  shared_partners: string;
}

export interface NetworkData {
  nodes: NetworkNode[];
  potential: PotentialEdge[];
  real: RealEdge[];
  gap: GapEdge[];
}

/* ---------- map.json ---------- */

export interface MapCenter {
  center_id: string;
  acronym: string;
  name: string;
  program: ProgramCode;
  activity_types: string[];
  coordinator: string;
  fapesp_process: string;
  total_researchers: number;
  confidence: Confidence;
}

export interface MunicipalityProps {
  ibge_code: string;
  name: string;
  center_count: number;
  sede_count: number;
  atuacao_count: number;
  researchers_sum: number;
  fellowships_sum?: number;
  centers: MapCenter[];
  confidence?: Confidence;
}

export interface MunicipalityFeature {
  type: "Feature";
  properties: MunicipalityProps;
  geometry: { type: "Point"; coordinates: [number, number] };
}

export interface MapData {
  type: "FeatureCollection";
  features: MunicipalityFeature[];
}

/* ---------- timeline.json ---------- */

export interface TimelineCenter {
  center_id: string;
  acronym: string;
  name: string;
  program: ProgramCode;
  status: CenterStatus;
  call_year: number | null;
  start_year: number | null;
  end_year: number | null;
  start_date: string;
  end_date: string;
  host_institution: string;
  host_unit: string;
  city: string;
  fapesp_process: string;
  coordinator: string;
  total_researchers: number;
  linked_fellowships: number;
  confidence: Confidence;
}

export interface YearlyActive {
  year: number;
  CCD: number;
  CEPID: number;
  CPA: number;
  other: number;
  total: number;
}

export interface TimelineData {
  centers: TimelineCenter[];
  yearly_active: YearlyActive[];
  ccd_calls: CallCount[];
}

/* ---------- themes.json ---------- */

export interface ThemeItem {
  theme_id: string;
  label: string;
  group: string;
  center_count: number;
  by_program: Record<string, number>;
  secretariat_count: number;
  secretariats: { acronym: string; count: number }[];
  center_ids: string[];
}

export interface ThemeCooccurrence {
  source: string;
  target: string;
  source_label: string;
  target_label: string;
  shared_centers: number;
}

export interface ThemesData {
  portal_axes: ThemeItem[];
  bv_subjects: ThemeItem[];
  all_themes: ThemeItem[];
  cooccurrence: ThemeCooccurrence[];
}
