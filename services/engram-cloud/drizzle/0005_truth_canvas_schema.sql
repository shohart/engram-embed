-- Truth Canvas schema: inquiries, graph nodes, edges, events, and layouts.

-- inquiries: one row per user question / retrieval request
CREATE TABLE IF NOT EXISTS inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id),
  text TEXT NOT NULL,
  channel TEXT NOT NULL,
  source_app TEXT,
  actor_id UUID,
  service_account_label TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  confidence NUMERIC,
  answer_node_id UUID,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_inquiries_workspace ON inquiries(workspace_id);
CREATE INDEX idx_inquiries_created ON inquiries(created_at DESC);
CREATE INDEX idx_inquiries_channel ON inquiries(channel);
CREATE INDEX idx_inquiries_status ON inquiries(status);

-- graph_nodes: every node in an inquiry's evidence graph
CREATE TABLE IF NOT EXISTS graph_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES inquiries(id),
  type TEXT NOT NULL,
  label TEXT NOT NULL,
  body TEXT,
  metadata JSONB DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  confidence NUMERIC,
  created_by TEXT NOT NULL,
  created_by_type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_graph_nodes_inquiry ON graph_nodes(inquiry_id);
CREATE INDEX idx_graph_nodes_type ON graph_nodes(type);
CREATE INDEX idx_graph_nodes_status ON graph_nodes(status);

-- graph_edges: relationships between nodes
CREATE TABLE IF NOT EXISTS graph_edges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES inquiries(id),
  source_node_id UUID NOT NULL REFERENCES graph_nodes(id),
  target_node_id UUID NOT NULL REFERENCES graph_nodes(id),
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  confidence NUMERIC,
  metadata JSONB DEFAULT '{}',
  created_by TEXT NOT NULL,
  created_by_type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_graph_edges_inquiry ON graph_edges(inquiry_id);
CREATE INDEX idx_graph_edges_source ON graph_edges(source_node_id);
CREATE INDEX idx_graph_edges_target ON graph_edges(target_node_id);
CREATE INDEX idx_graph_edges_type ON graph_edges(type);
CREATE INDEX idx_graph_edges_status ON graph_edges(status);

-- graph_events: immutable audit log for every semantic change
CREATE TABLE IF NOT EXISTS graph_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES inquiries(id),
  actor_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  node_id UUID,
  edge_id UUID,
  before JSONB,
  after JSONB,
  reason TEXT,
  version INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX idx_graph_events_inquiry ON graph_events(inquiry_id);
CREATE INDEX idx_graph_events_action ON graph_events(action);
CREATE INDEX idx_graph_events_created ON graph_events(created_at DESC);

-- graph_layouts: per-user canvas node positions and viewport
CREATE TABLE IF NOT EXISTS graph_layouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id UUID NOT NULL REFERENCES inquiries(id),
  user_id UUID,
  node_positions JSONB DEFAULT '{}',
  zoom NUMERIC DEFAULT 1,
  pan_x NUMERIC DEFAULT 0,
  pan_y NUMERIC DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(inquiry_id, user_id)
);

CREATE INDEX idx_graph_layouts_inquiry ON graph_layouts(inquiry_id);

-- Back-reference from inquiries to the answer node (deferred to avoid circular FK)
ALTER TABLE inquiries
  ADD CONSTRAINT fk_inquiries_answer_node
  FOREIGN KEY (answer_node_id) REFERENCES graph_nodes(id);
