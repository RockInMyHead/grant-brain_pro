// Embed third-party notices in the built application.
import { readdir, readFile, appendFile } from 'node:fs/promises'
const licenses = await Promise.all(
  (await readdir('licenses')).map(
    async (file) => file + '\n' + (await readFile('licenses/' + file, 'utf8')),
  ),
)
await appendFile('dist/index.html', '\n<!--\n' + licenses.join('\n').replaceAll('--', '—') + '\n-->\n')
