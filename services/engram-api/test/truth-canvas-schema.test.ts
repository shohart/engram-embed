import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationSql = readFileSync(
  resolve(__dirname, '..', '..', 'engram-cloud', 'drizzle', '0005_truth_canvas_schema.sql'),
  'utf8',
)

describe('Truth Canvas migration 0005', () => {
  it('creates all 5 tables', () => {
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS inquiries')
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS graph_nodes')
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS graph_edges')
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS graph_events')
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS graph_layouts')
  })

  it('references workspaces table', () => {
    expect(migrationSql).toContain('REFERENCES workspaces(id)')
  })

  it('graph_edges references graph_nodes', () => {
    expect(migrationSql).toContain('REFERENCES graph_nodes(id)')
  })

  it('graph_events references inquiries', () => {
    expect(migrationSql).toContain('REFERENCES inquiries(id)')
  })

  it('adds FK constraint for answer_node_id via ALTER TABLE', () => {
    expect(migrationSql).toContain('fk_inquiries_answer_node')
  })

  it('creates indexes for common query patterns', () => {
    expect(migrationSql).toContain('idx_inquiries_workspace')
    expect(migrationSql).toContain('idx_graph_nodes_inquiry')
    expect(migrationSql).toContain('idx_graph_edges_inquiry')
    expect(migrationSql).toContain('idx_graph_events_inquiry')
    expect(migrationSql).toContain('idx_graph_layouts_inquiry')
  })

  it('uses UUID primary keys', () => {
    const uuidDefaults = (migrationSql.match(/gen_random_uuid\(\)/g) ?? []).length
    expect(uuidDefaults).toBeGreaterThanOrEqual(5)
  })

  it('uses timestamptz for time columns', () => {
    expect(migrationSql).toContain('TIMESTAMPTZ')
  })

  it('uses JSONB for metadata and positions', () => {
    expect(migrationSql).toContain('JSONB')
  })
})
