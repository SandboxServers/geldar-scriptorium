import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// buildKit() in tests/image/docker.ts with docker itself mocked: no Docker is needed to run this.
const { spawnSync } = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock('node:child_process', () => ({ spawnSync }));

const dockerCalls = (): string[][] => spawnSync.mock.calls.map((c) => c[1] as string[]);

describe('buildKit with GELDAR_NO_KIT_BUILD=1', () => {
  beforeEach(() => {
    vi.resetModules();
    spawnSync.mockReset();
    vi.stubEnv('GELDAR_NO_KIT_BUILD', '1');
    vi.stubEnv('KIT_IMAGE', 'geldar-kit:unit');
    vi.stubEnv('KIT_IMAGE_BUILT', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('fails loudly, without building, when the image is absent', async () => {
    spawnSync.mockReturnValue({ status: 1, stdout: '', stderr: 'no such image' });
    const { buildKit } = await import('../../../tests/image/docker.ts');
    expect(() => buildKit()).toThrow(
      /the kit image was not built: this job sets GELDAR_NO_KIT_BUILD=1, so geldar-kit:unit does not exist/,
    );
    expect(dockerCalls()).toEqual([['image', 'inspect', 'geldar-kit:unit']]);
  });

  it('accepts an existing image and does not build', async () => {
    spawnSync.mockReturnValue({ status: 0, stdout: '[]', stderr: '' });
    const { buildKit } = await import('../../../tests/image/docker.ts');
    expect(() => buildKit()).not.toThrow();
    expect(dockerCalls()).toEqual([['image', 'inspect', 'geldar-kit:unit']]);
    expect(dockerCalls().some((args) => args[0] === 'build')).toBe(false);
  });

  it('builds when the flag is unset and the image is absent', async () => {
    vi.stubEnv('GELDAR_NO_KIT_BUILD', undefined);
    spawnSync.mockReturnValue({ status: 0, stdout: '', stderr: '' });
    const { buildKit } = await import('../../../tests/image/docker.ts');
    buildKit();
    expect(dockerCalls().map((args) => args[0])).toEqual(['build']);
  });
});
