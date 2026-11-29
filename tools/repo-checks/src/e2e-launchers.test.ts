import { afterEach, describe, expect, it, vi } from 'vitest';
import { e2eLaunchers } from '../../../tests/e2e/world.ts';

// The e2e jobs pick their launcher with GELDAR_E2E_LAUNCHER; a typo must fail, not run nothing.
describe('e2eLaunchers', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('runs both launchers when unset or empty', () => {
    vi.stubEnv('GELDAR_E2E_LAUNCHER', undefined);
    expect(e2eLaunchers()).toEqual(['bash', 'pwsh']);
    vi.stubEnv('GELDAR_E2E_LAUNCHER', '');
    expect(e2eLaunchers()).toEqual(['bash', 'pwsh']);
  });

  it('runs one launcher when asked', () => {
    vi.stubEnv('GELDAR_E2E_LAUNCHER', 'bash');
    expect(e2eLaunchers()).toEqual(['bash']);
    vi.stubEnv('GELDAR_E2E_LAUNCHER', 'pwsh');
    expect(e2eLaunchers()).toEqual(['pwsh']);
  });

  it('throws on any other value', () => {
    for (const bad of ['powershell', 'BASH', 'pwsh ', 'zsh']) {
      vi.stubEnv('GELDAR_E2E_LAUNCHER', bad);
      expect(() => e2eLaunchers(), bad).toThrow(/must be bash or pwsh/);
    }
  });
});
