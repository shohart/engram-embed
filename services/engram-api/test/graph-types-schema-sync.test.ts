import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sharedTypes = readFileSync(
  resolve(__dirname, '..', '..', '..', 'packages', 'engram-shared', 'src', 'graph.ts'),
  'utf8',
)

const apiDb = readFileSync(
  resolve(__dirname, '..', 'src', 'db.ts'),
  'utf8',
)

describe('graph types ↔ DB schema consistency', () => {
  const nodeTypes = [
    'inquiry', 'answer', 'source', 'evidence_chunk',
    'truth', 'decision', 'annotation', 'policy',
  ]
  const edgeTypes = [
    'retrieved_from', 'excerpt_of', 'supports', 'contradicts',
    'derived_from', 'contributes_to', 'supersedes', 'related_to',
    'manually_connected', 'manually_disconnected', 'rerouted_to',
    'approved_by', 'rejected_by',
  ]

  it('shared types define all node types', () => {
    for (const t of nodeTypes) {
      expect(sharedTypes).toContain(`'${t}'`)
    }
  })

  it('shared types define all edge types', () => {
    for (const t of edgeTypes) {
      expect(sharedTypes).toContain(`'${t}'`)
    }
  })

  it('API db.ts defines inquiries table', () => {
    expect(apiDb).toContain("export const inquiries = pgTable('inquiries'")
  })

  it('API db.ts defines graphNodes table', () => {
    expect(apiDb).toContain("export const graphNodes = pgTable('graph_nodes'")
  })

  it('API db.ts defines graphEdges table', () => {
    expect(apiDb).toContain("export const graphEdges = pgTable('graph_edges'")
  })

  it('API db.ts defines graphEvents table', () => {
    expect(apiDb).toContain("export const graphEvents = pgTable('graph_events'")
  })

  it('API db.ts defines graphLayouts table', () => {
    expect(apiDb).toContain("export const graphLayouts = pgTable('graph_layouts'")
  })

  it('shared types export GraphNodeType', () => {
    expect(sharedTypes).toContain('GraphNodeType')
  })

  it('shared types export GraphEdgeType', () => {
    expect(sharedTypes).toContain('GraphEdgeType')
  })

  it('shared types export Inquiry interface', () => {
    expect(sharedTypes).toContain('interface Inquiry')
  })

  it('shared types export InquiryGraph interface', () => {
    expect(sharedTypes).toContain('interface InquiryGraph')
  })
})
