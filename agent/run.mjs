import { report } from './report.mjs'
import { dirname, join } from 'node:path'
import { collect } from './engine.mjs'
import { openRegistry, registryPath } from '../server/registry.mjs'
process.umask(0o077)
const db = openRegistry()
try {
  const result = await collect(db, {
    due: process.argv.includes('--due'),
    only: process.argv.slice(2).filter((a) => !a.startsWith('--')),
  })
  if (result.length) report(db, join(dirname(registryPath), 'export'))
  if (result.some((row) => row.outcome !== 'ok')) process.exitCode = 2
} finally {
  db.close()
}
