import { build } from 'esbuild'
import { readdirSync } from 'node:fs'
const modules = readdirSync('agent/sources')
  .filter((f) => f.endsWith('.mjs'))
  .sort()
const source =
  modules.map((f, i) => 'import adapter' + i + ' from "./sources/' + f + '"').join('\n') +
  '\nexport const sources=[' +
  modules.map((_, i) => 'adapter' + i).join(',') +
  ']\nexport {default as robots} from "robots-parser"\nexport {Agent, ProxyAgent, Socks5ProxyAgent} from "undici"'
await build({
  stdin: { contents: source, resolveDir: process.cwd() + '/agent', sourcefile: 'adapters.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: 'agent/compiled.mjs',
  legalComments: 'eof',
  minify: true,
  banner: {
    js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);",
  },
})
