const { spawnSync } = require('child_process');

const shell = process.platform === 'win32'
  ? (spawnSync('where.exe', ['pwsh'], { stdio: 'ignore' }).status === 0 ? 'pwsh' : 'powershell')
  : 'pwsh';

const result = spawnSync(shell, ['-NoProfile', '-File', 'scripts/Verify.ps1'], { stdio: 'inherit' });
if (result.error) {
  console.error(`verify: could not start ${shell}: ${result.error.message}`);
  process.exit(1);
}
if (result.status === null) {
  console.error(`verify: ${shell} was terminated by ${result.signal ?? 'an unknown signal'}`);
  process.exit(1);
}
process.exit(result.status);
