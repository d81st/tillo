type FileKind = 'image' | 'pdf';

export interface FileItem {
  id: number;
  name: string;
  mime: string;
  kind: FileKind;
  size: number;
  caption: string;
  position: number;
  createdAt: string;
  createdBy: string | null;
}
