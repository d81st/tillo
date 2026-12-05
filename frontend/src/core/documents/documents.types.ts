export interface DocumentField {
  key: string;
  label: string;
  rows?: Array<{ key: string; label: string }>;
}

export interface TemplateView {
  kind: string;
  label: string;
  /** custom — свой шаблон бизнеса; default — стандартный; none — шаблона нет */
  source: 'custom' | 'default' | 'none';
  name: string | null;
  size: number | null;
  version: number;
  uploadedAt: string | null;
  uploadedBy: string | null;
  fields: DocumentField[];
}

export interface IssueState {
  issued: boolean;
  issuedAt: string | null;
  issuedBy: string | null;
  editedAfterIssue: boolean;
}
