import { homedir } from 'node:os'
import { mkdirSync, copyFileSync, unlinkSync, constants } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
if (process.platform !== 'darwin') throw Error('Для этой команды требуется launchd на macOS.')
const label = 'ru.grantbrain.catalog-agent'
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const plist = resolve(dir, 'catalog', label + '.plist')
const login = resolve(homedir(), 'Library', 'LaunchAgents', label + '.plist')
const domain = 'gui/' + process.getuid()
const key = domain + '/' + label
const launch = (...args) => execFileSync('/bin/launchctl', args, { encoding: 'utf8' })
const current = spawnSync('/bin/launchctl', ['print', key], { encoding: 'utf8' })
const command = process.argv[2]
if (
  current.status === 0 &&
  !current.stdout.includes(plist) &&
  !current.stdout.includes(resolve(dir, 'agent/run.mjs'))
)
  throw Error('Другая папка Grantbrain использует этот идентификатор службы.')
if (command === 'login') {
  if (!existsSync(plist) || !readFileSync(plist, 'utf8').includes(xml(resolve(dir, 'agent/run.mjs'))))
    throw Error('Сначала выполните npm run agent:enable')
  if (!existsSync(login)) {
    mkdirSync(dirname(login), { recursive: true })
    copyFileSync(plist, login, constants.COPYFILE_EXCL)
  }
  if (readFileSync(login, 'utf8') !== readFileSync(plist, 'utf8'))
    throw Error('Служба с таким именем уже существует')
  execFileSync('/usr/bin/plutil', ['-lint', login])
  console.log('Автозапуск при входе включён', login)
} else if (command === 'stop') {
  if (!current.status) launch('bootout', key)
  if (
    existsSync(login) &&
    existsSync(plist) &&
    readFileSync(login, 'utf8') === readFileSync(plist, 'utf8')
  )
    unlinkSync(login)
  console.log('Фоновая служба выгружена. Таймер работающего сайта независим.')
} else if (command === 'enable') {
  if (current.status !== 0) {
    const text = `<?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict>
      <key>Label</key><string>${label}</string>
      <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(resolve(dir, 'agent/run.mjs'))}</string><string>--due</string></array>
      <key>WorkingDirectory</key><string>${xml(dir)}</string>
      <key>StartInterval</key><integer>900</integer>
      <key>RunAtLoad</key><true/>
      <key>ProcessType</key><string>Background</string>
      <key>StandardOutPath</key><string>${xml(resolve(dir, 'catalog/agent.log'))}</string>
      <key>StandardErrorPath</key><string>${xml(resolve(dir, 'catalog/agent-errors.log'))}</string>
    </dict></plist>`
    if (existsSync(plist) && !readFileSync(plist, 'utf8').includes(label))
      throw Error('Неизвестный plist')
    writeFileSync(plist, text, { mode: 0o600 })
    execFileSync('/usr/bin/plutil', ['-lint', plist])
    launch('bootstrap', domain, plist)
  }
  console.log(
    launch('print', key)
      .split('\n')
      .filter((line) => /path =|last exit code|run interval|state =/.test(line))
      .join('\n'),
  )
} else {
  console.log(current.status === 0 ? current.stdout : 'Фоновая служба не загружена.')
}
