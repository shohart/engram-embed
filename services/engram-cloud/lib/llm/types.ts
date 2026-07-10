import type { graphNodes } from '../db'
import type { InferSelectModel } from 'drizzle-orm'

export type GraphNodeRow = InferSelectModel<typeof graphNodes>

export type RegenMode = 'llm' | 'template' | 'template-fallback' | 'template-no-config'

export interface RegenResult {
  body: string
  mode: RegenMode
  error?: string
}
