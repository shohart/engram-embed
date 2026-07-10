import type { Plan } from './lib/plans.js'

export interface AuthContext {
  workspaceId: string
  accountId: string
  plan: Plan
  workspaceSlug: string
  apiKeyId: string
}

export interface ApiError {
  error: string
  message: string
  statusCode: number
}

export interface UsageLimitError {
  error: 'usage_limit_exceeded'
  limit: number
  used: number
  plan: Plan
  upgradeUrl: string
}

export interface WorkspaceMe {
  id: string
  name: string
  slug: string
  plan: Plan
  usage: {
    ops: number
    limit: number
    period: string
  }
  createdAt: string | null
}
