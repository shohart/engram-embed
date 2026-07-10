// Truth Canvas — shared type definitions for inquiries and evidence graphs.

// ---------------------------------------------------------------------------
// Inquiry
// ---------------------------------------------------------------------------

export type InquiryChannel = 'api' | 'mcp' | 'sdk' | 'dashboard' | 'webhook' | 'connector';

export type InquiryStatus =
  | 'completed'
  | 'failed'
  | 'partial'
  | 'needs_review'
  | 'corrected';

export interface Inquiry {
  id: string;
  workspaceId: string;
  text: string;
  channel: InquiryChannel;
  sourceApp?: string | null;
  actorId?: string | null;
  serviceAccountLabel?: string | null;
  status: InquiryStatus;
  confidence?: number | null;
  answerNodeId?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Graph Nodes
// ---------------------------------------------------------------------------

export type GraphNodeType =
  | 'inquiry'
  | 'answer'
  | 'source'
  | 'evidence_chunk'
  | 'truth'
  | 'decision'
  | 'annotation'
  | 'policy';

export type GraphNodeStatus =
  | 'active'
  | 'proposed'
  | 'needs_review'
  | 'disputed'
  | 'deprecated'
  | 'superseded'
  | 'rejected';

export interface GraphNode {
  id: string;
  inquiryId: string;
  type: GraphNodeType;
  label: string;
  body?: string | null;
  metadata: Record<string, unknown>;
  status: GraphNodeStatus;
  confidence?: number | null;
  createdBy: string;
  createdByType: ActorType;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Graph Edges
// ---------------------------------------------------------------------------

export type GraphEdgeType =
  | 'retrieved_from'
  | 'excerpt_of'
  | 'supports'
  | 'contradicts'
  | 'derived_from'
  | 'contributes_to'
  | 'supersedes'
  | 'related_to'
  | 'manually_connected'
  | 'manually_disconnected'
  | 'rerouted_to'
  | 'approved_by'
  | 'rejected_by';

export type GraphEdgeStatus = 'active' | 'removed' | 'disputed' | 'superseded';

export interface GraphEdge {
  id: string;
  inquiryId: string;
  sourceNodeId: string;
  targetNodeId: string;
  type: GraphEdgeType;
  status: GraphEdgeStatus;
  confidence?: number | null;
  metadata: Record<string, unknown>;
  createdBy: string;
  createdByType: ActorType;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Graph Events (audit log)
// ---------------------------------------------------------------------------

export type ActorType = 'user' | 'system' | 'service_account' | 'migration' | 'sync_job';

export type GraphEventAction =
  | 'node_created'
  | 'node_updated'
  | 'node_status_changed'
  | 'edge_created'
  | 'edge_removed'
  | 'edge_restored'
  | 'edge_type_changed'
  | 'edge_updated'
  | 'truth_merged'
  | 'truth_split'
  | 'truth_disputed'
  | 'truth_approved'
  | 'answer_regenerated'
  | 'source_resynced'
  | 'layout_changed'
  | 'version_reverted';

export interface GraphEvent {
  id: string;
  inquiryId: string;
  actorId: string;
  actorType: ActorType;
  action: GraphEventAction;
  nodeId?: string | null;
  edgeId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  version: number;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Graph Layout (per-user canvas positions)
// ---------------------------------------------------------------------------

export interface GraphLayout {
  id: string;
  inquiryId: string;
  userId?: string | null;
  nodePositions: Record<string, { x: number; y: number }>;
  zoom: number;
  panX: number;
  panY: number;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// API request/response shapes
// ---------------------------------------------------------------------------

export interface InquiryListParams {
  channel?: InquiryChannel;
  status?: InquiryStatus;
  after?: string;
  before?: string;
  hasManualEdits?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface InquirySummary extends Inquiry {
  evidenceCount: number;
  truthCount: number;
  manualEditCount: number;
  lastModifiedBy?: string | null;
}

export interface InquiryGraph {
  inquiry: Inquiry;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface CreateInquiryRequest {
  text: string;
  channel: InquiryChannel;
  sourceApp?: string;
  sessionId?: string;
}

export interface CreateNodeRequest {
  type: GraphNodeType;
  label: string;
  body?: string;
  metadata?: Record<string, unknown>;
  status?: GraphNodeStatus;
  confidence?: number;
}

export interface UpdateNodeRequest {
  label?: string;
  body?: string;
  status?: GraphNodeStatus;
  confidence?: number;
  metadata?: Record<string, unknown>;
  reason?: string;
}

export interface CreateEdgeRequest {
  sourceNodeId: string;
  targetNodeId: string;
  type: GraphEdgeType;
  confidence?: number;
  metadata?: Record<string, unknown>;
}

export interface UpdateEdgeRequest {
  type?: GraphEdgeType;
  status?: GraphEdgeStatus;
  confidence?: number;
  reason?: string;
}

export interface SaveLayoutRequest {
  nodePositions: Record<string, { x: number; y: number }>;
  zoom?: number;
  panX?: number;
  panY?: number;
}
