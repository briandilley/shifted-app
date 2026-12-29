// Builds the helper program (`helper/`) into `build/helper/<os>-<arch>/`, where
// electron-builder takes it from. It needs Go.
//
// Usage: node scripts/build-helper.mjs [mac|win|linux]. The default is this computer.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const TARGETS = {
  mac: { goos: 'darwin', archs: ['arm64', 'x64'] },
  win: { goos: 'windows', archs: ['x64'] },
  linux: { goos: 'linux', archs: ['x64'] }
}
const NAMES = { darwin: 'mac', win32: 'win', linux: 'linux' }

const os = process.argv[2] ?? NAMES[process.platform]
const target = TARGETS[os]
if (!target) throw new Error(`Unknown platform: ${os}`)

for (const arch of target.archs) {
  const name = os === 'win' ? 'shifted-mcp.exe' : 'shifted-mcp'
  const output = join(ROOT, 'build', 'helper', `${os}-${arch}`, name)
  execFileSync('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', output, '.'], {
    cwd: join(ROOT, 'helper'),
    stdio: 'inherit',
    env: {
      ...process.env,
      CGO_ENABLED: '0',
      GOOS: target.goos,
      GOARCH: arch === 'x64' ? 'amd64' : arch
    }
  })
  console.log(`Built ${output}`)
}
