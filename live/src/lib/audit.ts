/**
 * Catatan audit append-only. Setiap aksi agent maupun manusia dicatat di sini.
 * Tabel audit_log dilindungi trigger yang menolak UPDATE/DELETE.
 */
import { query, type Queryable } from './db';
import type { AuditEntry } from '../types/index';

export async function recordAudit(entry: AuditEntry, db?: Queryable): Promise<void> {
  const {
    agentRunId,
    actorType,
    actorId,
    action,
    entityType,
    entityId,
    oldValues,
    newValues,
    sourceCitations = [],
    skillVersion,
    policyCheck = 'PASS',
    ipAddress,
    userAgent,
  } = entry;

  await query(
    `INSERT INTO audit_log
      (agent_run_id, actor_type, actor_id, action, entity_type, entity_id,
       old_values, new_values, source_citations, skill_version, policy_check,
       ip_address, user_agent)
     VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      agentRunId ?? null,
      actorType,
      actorId ?? null,
      action,
      entityType,
      entityId,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
      JSON.stringify(sourceCitations),
      skillVersion ?? null,
      policyCheck,
      ipAddress ?? null,
      userAgent ?? null,
    ],
    db
  );
}

/** Audit untuk aksi manusia — helper ringkas. */
export function humanAudit(
  user: { id: string },
  action: string,
  entityType: string,
  entityId: string,
  opts: {
    oldValues?: Record<string, unknown>;
    newValues?: Record<string, unknown>;
    ipAddress?: string;
    userAgent?: string;
    policyCheck?: 'PASS' | 'RED_LINE' | 'SKIPPED';
  } = {}
): AuditEntry {
  return {
    actorType: 'human',
    actorId: user.id,
    action,
    entityType,
    entityId,
    oldValues: opts.oldValues,
    newValues: opts.newValues,
    policyCheck: opts.policyCheck ?? 'PASS',
    ipAddress: opts.ipAddress,
    userAgent: opts.userAgent,
  };
}
