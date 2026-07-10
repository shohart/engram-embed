export type DigestSubtype = 'entity' | 'topic' | 'source' | 'synthesis';
export type DigestStatus = 'current' | 'stale' | 'superseded';

export interface Digest {
  id: string;
  slug: string;
  subtype: DigestSubtype;
  entityId?: string;
  topicTags: string[];
  sourceRefs: string[];   // memory IDs
  body: string;           // markdown content
  version: number;
  confidence: number;
  status: DigestStatus;
  supersededBy?: string;  // digest ID
  createdAt: string;
  updatedAt: string;
}

export interface DigestSearchResult {
  digest: Digest;
  rank: number;
}

export interface LintIssue {
  type: 'stale_digest' | 'orphan' | 'missing_digest' | 'contradiction';
  severity: 'high' | 'medium' | 'low';
  description: string;
  digestId?: string;
  entity?: string;
}

export interface LintResult {
  issues: LintIssue[];
  checkedAt: string;
}

export interface LogEntry {
  id?: number;
  eventType: string;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}
