/** The egress proxy settings only: the session container has no other route out, and nothing else is passed on. */
export function proxyEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of [
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy',
  ]) {
    const v = env[k];
    if (v !== undefined && v !== '') out[k] = v;
  }
  return out;
}

/** The whole environment of the Copilot runtime subprocess: a PATH, a private HOME and the proxy settings, nothing else. */
export function runtimeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return {
    PATH: env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: '/tmp',
    ...proxyEnv(env),
  };
}
