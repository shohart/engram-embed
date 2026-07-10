import { NextRequest, NextResponse } from 'next/server'
import { eq, and, isNull } from 'drizzle-orm'
import { getDb, apiKeys, workspaces } from '../db'
import { hashKey } from '../keys'

export type ApiKeyAuth = {
  apiKeyId: string
  workspaceId: string
  accountId: string
  keyName: string
}

export async function requireApiKey(
  req: NextRequest,
): Promise<ApiKeyAuth | NextResponse> {
  const header = req.headers.get('authorization') ?? ''
  const match = header.match(/^Bearer\s+(ek_(live|test)_[A-Za-z0-9_-]+)$/)
  if (!match) {
    return NextResponse.json(
      { error: 'unauthorized', message: 'Missing or malformed Authorization header' },
      { status: 401 },
    )
  }

  const hash = hashKey(match[1]!)
  const db = getDb()
  const [row] = await db
    .select({
      apiKeyId: apiKeys.id,
      workspaceId: apiKeys.workspaceId,
      accountId: workspaces.accountId,
      keyName: apiKeys.name,
      status: apiKeys.status,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
    .where(and(eq(apiKeys.hash, hash), isNull(apiKeys.revokedAt)))
    .limit(1)

  if (!row || row.status !== 'active') {
    return NextResponse.json(
      { error: 'unauthorized', message: 'API key not recognized' },
      { status: 401 },
    )
  }

  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.apiKeyId))

  return {
    apiKeyId: row.apiKeyId,
    workspaceId: row.workspaceId,
    accountId: row.accountId,
    keyName: row.keyName,
  }
}
