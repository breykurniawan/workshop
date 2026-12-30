import { describe, it, expect } from 'vitest';
import { runSurvey } from './survey';
import type { AgentContext } from '../types/index';

const ctx: AgentContext = {
  userId: 'user-engineer-01',
  userRoles: ['engineer'],
  ipAddress: '192.168.1.11',
  userAgent: 'Mozilla/5.0',
};

describe('AG-02 Survey Agent', () => {
  it('membuat draft survey untuk kanopi', () => {
    const { surveyDraft, audit, warnings } = runSurvey(
      {
        leadId: '11111111-1111-1111-1111-111111111111',
        surveyDate: '2026-09-15T08:00:00Z',
        location: 'Gudang PT Mitra Logistik, Cikarang',
        structureType: 'kanopi',
        widthM: 10,
        lengthM: 20,
        heightM: 4,
        notes: 'Lokasi luas, akses truk baik.',
      },
      ctx
    );

    expect(surveyDraft.status).toBe('draft');
    expect(surveyDraft.structureType).toBe('kanopi');
    expect(surveyDraft.dimensions.areaM2).toBe(200);
    expect(surveyDraft.recommendedNext).toBe('engineering');
    expect(surveyDraft.requirements.length).toBeGreaterThan(0);
    expect(audit.actorType).toBe('agent');
    expect(audit.action).toBe('create_survey_report_draft');
    expect(audit.policyCheck).toBe('PASS');
    expect(warnings.length).toBe(0);
  });

  it('peringatan jika luas > 1000 m2', () => {
    const { warnings, surveyDraft } = runSurvey(
      {
        leadId: '11111111-1111-1111-1111-111111111111',
        surveyDate: '2026-09-15T08:00:00Z',
        location: 'Lapangan luas',
        structureType: 'baja_berat',
        widthM: 40,
        lengthM: 30,
        heightM: 7,
      },
      ctx
    );

    expect(surveyDraft.dimensions.areaM2).toBe(1200);
    expect(warnings.some((w) => w.includes('1000 m²'))).toBe(true);
    expect(warnings.some((w) => w.includes('6 meter'))).toBe(true);
    expect(warnings.some((w) => w.includes('survey ulang'))).toBe(true);
    expect(surveyDraft.recommendedNext).toBe('site_revisit');
  });

  it('menolak input tidak valid', () => {
    expect(() =>
      runSurvey({ leadId: 'x', surveyDate: 'not-a-date', location: '', structureType: 'kanopi', widthM: -1, lengthM: 1, heightM: 1 }, ctx)
    ).toThrow();
  });
});
