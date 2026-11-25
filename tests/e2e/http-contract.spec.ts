import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { test } from './fixtures';

test('actual API responses match schemas, statuses and failure contracts', () => {
  const python = existsSync('.venv/Scripts/python.exe') ? '.venv/Scripts/python.exe'
    : existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python';
  const result = execFileSync(python, ['tests/contracts/validate_http.py', '--base-url', 'http://127.0.0.1:5050'], {
    encoding: 'utf8', timeout: 25_000,
  });
  console.log(result.trim());
});
