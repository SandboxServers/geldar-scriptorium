import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeFixture, onPoll } from './fixture.ts';

describe('the copilot child stderr in the cycle log', () => {
  it('a failed copilot run gets a stderrPath and logs its last line', async () => {
    const f = makeFixture(
      { secs: 60, rc: 1 },
      { GELDAR_HARNESS: 'copilot', GELDAR_RUN_MODEL: 'm', GELDAR_RUN_MAX_FAILS: '99' },
    );
    const real = f.deps.exec;
    f.deps.exec = async (spec) => {
      if (spec.file === 'sh' && spec.stderrPath !== undefined)
        writeFileSync(spec.stderrPath, 'warning first\nCopilot is not connected.\n');
      return real(spec);
    };
    onPoll(f, () => f.supervisor.requestStop());
    await f.supervisor.run();
    expect(f.runs()[0]?.stderrPath).toMatch(/session-1\.err$/);
    expect(f.read('supervisor.log')).toContain('stderr="Copilot is not connected."');
  });

  it('a successful copilot run logs no stderr field', async () => {
    const f = makeFixture({ secs: 60 }, { GELDAR_HARNESS: 'copilot', GELDAR_RUN_MODEL: 'm' });
    const real = f.deps.exec;
    f.deps.exec = async (spec) => {
      if (spec.file === 'sh' && spec.stderrPath !== undefined)
        writeFileSync(spec.stderrPath, 'a note\n');
      return real(spec);
    };
    onPoll(f, () => f.supervisor.requestStop());
    await f.supervisor.run();
    expect(f.runs()[0]?.stderrPath).toBeDefined();
    expect(f.read('supervisor.log')).not.toContain('stderr=');
  });

  it('a claude run has no stderrPath and logs no stderr field, even when it fails', async () => {
    const f = makeFixture({ secs: 60, rc: 1 }, { GELDAR_RUN_MAX_FAILS: '99' });
    onPoll(f, () => f.supervisor.requestStop());
    await f.supervisor.run();
    expect(f.runs()[0]?.stderrPath).toBeUndefined();
    expect(f.read('supervisor.log')).not.toContain('stderr=');
  });
});
