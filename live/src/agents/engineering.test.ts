import { describe, it, expect } from 'vitest';
import { runEngineering } from './engineering';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-engineer-01',
  userRoles: ['engineer'],
  ipAddress: '192.168.1.11',
  userAgent: 'Mozilla/5.0',
};

describe('AG-03 Engineering Agent', () => {
  it('membuat BOM dengan angkur dan pelat tapak', () => {
    const { engineeringDraft, audit, warnings } = runEngineering(
      {
        projectId: '22222222-2222-2222-2222-222222222222',
        structureType: 'kanopi',
        widthM: 10,
        lengthM: 20,
        heightM: 4,
        includeFoundation: true,
      },
      ctx
    );

    expect(engineeringDraft.status).toBe('draft');
    expect(engineeringDraft.includesFoundation).toBe(true);
    expect(engineeringDraft.bom.some((b) => b.itemCode === 'ANGKUR-M16')).toBe(true);
    expect(engineeringDraft.bom.some((b) => b.itemCode === 'PELAT-TAPAK-12')).toBe(true);
    expect(engineeringDraft.routing.length).toBeGreaterThan(0);
    expect(audit.action).toBe('create_bom_routing_draft');
    expect(audit.policyCheck).toBe('PASS');
    expect(warnings.some((w) => w.includes('angkur dan pelat tapak'))).toBe(true);
  });

  it('tidak memaksa fondasi jika includeFoundation false', () => {
    const { engineeringDraft } = runEngineering(
      {
        projectId: '22222222-2222-2222-2222-222222222222',
        structureType: 'rak',
        widthM: 5,
        lengthM: 5,
        heightM: 3,
        includeFoundation: false,
      },
      ctx
    );

    expect(engineeringDraft.includesFoundation).toBe(false);
    const angkur = engineeringDraft.bom.find((b) => b.itemCode === 'ANGKUR-M16');
    expect(angkur?.quantity).toBe(0);
  });

  it('menolak input tidak valid', () => {
    expect(() =>
      runEngineering({ projectId: 'x', structureType: 'kanopi', widthM: -1, lengthM: 1, heightM: 1 }, ctx)
    ).toThrow();
  });
});
