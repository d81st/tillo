export interface AuditFilter {
  limit: number;
  offset: number;
  entity?: string;
  userId?: number;
  q?: string;
}

export interface AuditEntry {
  id: number;
  createdAt: Date;
  action: string;
  entity: string;
  entityId: number | null;
  oldValue: unknown;
  newValue: unknown;
  note: string | null;
  user: string | null;
}

export interface AuditPage {
  rows: AuditEntry[];
  total: number;
}
