import { execFileSync } from 'node:child_process'

export default function globalSetup() {
  execFileSync('test/make-fixtures.sh', { stdio: 'inherit' })
}
