import { start } from '../server/index.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

export async function fixture(options = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'grantbrain-test-'))
  let server
  async function stop() {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  }
  async function launch() {
    server = start({ ...options, port: 0, filename: join(folder, 'test.sqlite') })
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port
  }
  return {
    origin: await launch(),
    restart: async () => {
      await stop()
      return launch()
    },
    close: async () => {
      await stop()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}
