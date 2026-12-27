// Creates a local self-signed TLS certificate (valid for localhost and this
// machine's LAN addresses) so phones can open the dev server over HTTPS.
// Uses the system `openssl`; nothing leaves the machine.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'

const dir = '.cert'
const ips = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address)

if (existsSync(`${dir}/cert.pem`) && !process.argv.includes('--force')) {
  console.log(`[cert] using existing ${dir}/cert.pem (pass --force to regenerate)`)
} else {
  mkdirSync(dir, { recursive: true })
  const san = ['DNS:localhost', 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`)].join(',')
  writeFileSync(
    `${dir}/openssl.cnf`,
    `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Motion Party local dev\n[ext]\nsubjectAltName=${san}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`,
  )
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30',
    '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-config', `${dir}/openssl.cnf`,
  ], { stdio: 'inherit' })
  console.log(`[cert] created ${dir}/cert.pem for localhost ${ips.join(' ')}`)
}
for (const ip of ips) console.log(`[cert] phone URL: https://${ip}:5173/  (accept the certificate warning once)`)
