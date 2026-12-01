import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

const result = await build({
  entryPoints: ['src/client.js'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  external: ['react'],
  write: false,
  logLevel: 'silent',
})

const code = result.outputFiles[0].text
const wrapped = `/* dsh-bilingual-reader client — built by scripts/build-client.mjs */
window.__ModuleLoader__.load({
  id: 'dsh-bilingual-reader',
  factory: (e) => {
    const module = { exports: {} }
    const exports = module.exports
    const require = e
    ${code}
    return module.exports
  },
});
`
await mkdir('client', { recursive: true })
await writeFile('client/client.js', wrapped, 'utf8')
console.log('built client/client.js')
