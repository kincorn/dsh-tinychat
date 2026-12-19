import { createRequire } from 'node:module'
import { join } from 'node:path'

/** Locate the running DSH installation through the launcher-owned profile fact. */
export function resolveInstallAnchor(ctx) {
  const anchor = ctx?.get?.('profileContext')?.installAnchor
  if (typeof anchor === 'string' && anchor.trim() !== '') return anchor
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string' && installDir.trim() !== '') return join(installDir, 'package.json')
  return undefined
}

export function loadDshPackage(ctx, specifier) {
  const anchor = resolveInstallAnchor(ctx)
  if (anchor === undefined) return undefined
  try {
    return createRequire(anchor)(specifier)
  } catch {
    return undefined
  }
}
