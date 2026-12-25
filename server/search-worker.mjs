import { parentPort, workerData } from 'node:worker_threads'
import { auditSite } from './search-audit.mjs'

// The worker receives only a public registry snapshot. No account DB, cookies or private routes.
const report = auditSite({
  ...workerData,
  onProgress: (done, total) => parentPort.postMessage({ done, total }),
})
parentPort.postMessage({ report })
