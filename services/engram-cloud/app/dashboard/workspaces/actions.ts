'use server'

import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/auth/user'
import { getDb, accounts } from '@/lib/db'
import { ensureDefaultWorkspace } from '@/lib/provisioning'

export async function createDefaultWorkspaceAction(): Promise<void> {
  const user = await requireUser()
  const db = getDb()

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, user.email))
    .limit(1)
  if (!account) return

  // Trial/invited accounts have no subscription row (those are only created by
  // Stripe checkout in provisionAccount). They are still allowed their plan's
  // workspace allocation, so do NOT gate creation on a subscription existing.
  await ensureDefaultWorkspace(account.id, user.email)
  revalidatePath('/dashboard/workspaces')
  revalidatePath('/dashboard')
}
