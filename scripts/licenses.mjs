// Embed third-party notices in the built application.
import { readdir, readFile, writeFile } from 'node:fs/promises'
const licenses = await Promise.all(
  (await readdir('licenses')).map(
    async (file) => file + '\n' + (await readFile('licenses/' + file, 'utf8')),
  ),
)
const html = await readFile('dist/index.html', 'utf8')
const notices = '\n<!--\n' + licenses.join('\n').replaceAll('--', '—') + '\n-->\n'
await writeFile('dist/index.html', html.replace('</body>', () => notices + '</body>'))
