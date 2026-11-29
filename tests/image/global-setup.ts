import { BUILT_FLAG, buildKit, dockerReady, KIT_IMAGE, kitBuildSkipped } from './docker.ts';

// Vitest globalSetup: build the kit image once, before any worker starts. Workers inherit the
// flag, so each file's buildKit() is a no-op and concurrent `docker build -t` never collides.
// GELDAR_NO_KIT_BUILD=1 (CI jobs with no image test) skips it; buildKit() then fails loudly
// if a test asks for an image that is not there.
export default function setup(): void {
  if (kitBuildSkipped()) return;
  if (!dockerReady()) return;
  buildKit();
  process.env[BUILT_FLAG] = KIT_IMAGE;
}
