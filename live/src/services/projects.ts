/** Ringkasan profitabilitas proyek (EAC, margin proyeksi) dari data aktual. */
import { query, type Queryable } from '../lib/db';
import { computeProjectPnl, type ProjectPnlResult } from '../engine/management';

export interface ProjectPnlRow extends ProjectPnlResult {
  projectId: string;
  projectCode: string;
  projectName: string;
  status: string;
  customerName: string | null;
  actualMaterial: number;
  actualLabor: number;
  actualDirect: number;
  actualNcr: number;
}

export async function computeProjectSummary(projectId: string, db?: Queryable): Promise<ProjectPnlRow | null> {
  const p = await query(
    `SELECT p.id, p.project_code, p.name, p.status, p.contract_value_dpp, p.progress_percent, p.hpp_planned,
            c.company_name AS customer_name
     FROM projects p LEFT JOIN customers c ON c.id = p.customer_id WHERE p.id = $1`,
    [projectId],
    db
  );
  const row = p.rows[0];
  if (!row) return null;

  const [billed, collected, material, labor, direct, ncr] = await Promise.all([
    query<{ dpp: string }>(
      `SELECT COALESCE(SUM(subtotal - discount), 0) AS dpp FROM invoices WHERE project_id = $1 AND status NOT IN ('draft','cancelled')`,
      [projectId],
      db
    ),
    query<{ amt: string }>(`SELECT COALESCE(SUM(amount), 0) AS amt FROM payments WHERE project_id = $1`, [projectId], db),
    query<{ amt: string }>(
      `SELECT COALESCE(SUM(total_cost), 0) AS amt FROM stock_moves WHERE project_id = $1 AND move_type = 'out'`,
      [projectId],
      db
    ),
    query<{ amt: string }>(`SELECT COALESCE(SUM(cost), 0) AS amt FROM labor_logs WHERE project_id = $1`, [projectId], db),
    query<{ amt: string }>(`SELECT COALESCE(SUM(amount), 0) AS amt FROM direct_costs WHERE project_id = $1`, [projectId], db),
    query<{ amt: string }>(
      `SELECT COALESCE(SUM(cost), 0) AS amt FROM ncrs WHERE project_id = $1 AND status = 'closed'`,
      [projectId],
      db
    ),
  ]);

  const actualMaterial = Number(material.rows[0].amt);
  const actualLabor = Number(labor.rows[0].amt);
  const actualDirect = Number(direct.rows[0].amt);
  const actualNcr = Number(ncr.rows[0].amt);
  const pnl = computeProjectPnl({
    contractDpp: Number(row.contract_value_dpp ?? 0),
    billedDpp: Number(billed.rows[0].dpp),
    collected: Number(collected.rows[0].amt),
    actualCost: actualMaterial + actualLabor + actualDirect + actualNcr,
    progressPercent: Number(row.progress_percent ?? 0),
    hppPlanned: row.hpp_planned != null ? Number(row.hpp_planned) : null,
  });

  return {
    ...pnl,
    projectId: row.id,
    projectCode: row.project_code,
    projectName: row.name,
    status: row.status,
    customerName: row.customer_name,
    actualMaterial,
    actualLabor,
    actualDirect,
    actualNcr,
  };
}

export async function computeAllProjects(db?: Queryable): Promise<ProjectPnlRow[]> {
  const res = await query<{ id: string }>(
    `SELECT id FROM projects WHERE status IN ('active','on_hold','completed') ORDER BY created_at DESC`,
    [],
    db
  );
  const out: ProjectPnlRow[] = [];
  for (const r of res.rows) {
    const s = await computeProjectSummary(r.id, db);
    if (s) out.push(s);
  }
  return out;
}
