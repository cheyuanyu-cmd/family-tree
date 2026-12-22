export type Gender = 'male' | 'female' | 'other';

export interface Member {
  id: string;
  name: string;
  gender: Gender;
  birth?: string; // YYYY-MM-DD 或 YYYY
  death?: string;
  avatar?: string; // dataURL
  city?: string;
  contact?: string;
  bio?: string;
}

/** parent: from=父/母, to=子女；spouse: from/to 无方向 */
export interface Relation {
  id: string;
  type: 'parent' | 'spouse';
  from: string;
  to: string;
}

export interface BackupFile {
  app: 'family-tree';
  version: 1;
  exportedAt: string;
  members: Member[];
  relations: Relation[];
}
