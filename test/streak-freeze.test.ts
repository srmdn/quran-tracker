import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('freeze protects the correct day and preserves streaks', () => {
  const root = mkdtempSync(join(tmpdir(), 'quran-freeze-test-'));
  try {
    cpSync('src', join(root, 'src'), { recursive: true });
    cpSync('test/fixtures', join(root, 'test/fixtures'), { recursive: true });
    const run = Bun.spawnSync([process.execPath, 'test/fixtures/streak-freeze-check.ts'], { cwd: root, stderr: 'pipe', stdout: 'pipe' });
    expect(run.stderr.toString()).toBe('');
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain('freeze integration checks passed');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
