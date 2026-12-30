export type Money = number; // dalam Rupiah, bilangan bulat

export interface PricingInput {
  hpp: Money; // harga pokok produksi
  marginPercent: number; // 0-100
}

export interface PricingResult {
  hpp: Money;
  marginPercent: number;
  price: Money; // harga jual sebelum PPN (dibulatkan ke ribuan ke atas)
  ppn: Money; // 11% dari price
  total: Money; // price + ppn
}

export interface LeadDraft {
  source: string;
  customerId?: string;
  contactPerson?: string;
  phone?: string;
  inquiryText: string;
  estimatedValue?: Money;
}

export interface QuoteDraft {
  projectId: string;
  validityDays: number;
  marginPercent: number;
  hpp: Money;
  exclusions?: string;
  items: Array<{
    itemId?: string;
    description: string;
    quantity: number;
    unit: string;
    unitPrice: Money;
  }>;
}

export interface AuditEntry {
  agentRunId?: string;
  actorType: 'agent' | 'human';
  actorId?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  sourceCitations?: Array<{ src: string; quote: string }>;
  skillVersion?: string;
  policyCheck: 'PASS' | 'RED_LINE' | 'SKIPPED';
  ipAddress?: string;
  userAgent?: string;
}

export interface AgentContext {
  userId: string;
  userRoles: string[];
  ipAddress?: string;
  userAgent?: string;
}
