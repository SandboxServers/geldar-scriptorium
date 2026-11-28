import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

/** Deliberately carries no response body, URL, token or setting value in its message. */
export class CopilotError extends Error {}

/** Where the launcher puts the player's credentials: a per-player volume, never the player repo. */
export const CREDENTIAL_DIR = '/cli-home';

export type Provider = 'copilot' | 'foundry';

/** A Foundry (or other OpenAI-compatible) endpoint the SDK talks to instead of the Copilot service. */
export interface FoundryConfig {
  baseUrl: string;
  /** `azure` for classic Azure OpenAI routes, `openai` for the v1 route. */
  type: 'azure' | 'openai';
  wireApi: 'completions' | 'responses';
  apiVersion?: string;
}

/** What one waking needs, checked once at start. Secrets are separate: see {@link readSecrets}. */
export interface CopilotConfig {
  provider: Provider;
  model: string;
  maxTurns: number;
  foundry?: FoundryConfig;
}

/** The credential a provider needs, already read from the credential volume. */
export interface Secrets {
  /** A GitHub token with Copilot access (provider `copilot`). */
  gitHubToken?: string;
  /** A Foundry API key (provider `foundry`). */
  apiKey?: string;
  /** A Foundry bearer token, for example an Entra access token (provider `foundry`). */
  bearerToken?: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** A refused setting: the message names the variable and never its value. */
function refuse(name: string): CopilotError {
  return new CopilotError(`The setting ${name} is not usable.`);
}

/** Reads and validates the settings from the environment. */
export function readConfig(env: Env): CopilotConfig {
  const provider = env.GELDAR_COPILOT_PROVIDER ?? 'copilot';
  if (provider !== 'copilot' && provider !== 'foundry') throw refuse('GELDAR_COPILOT_PROVIDER');
  const model = env.GELDAR_RUN_MODEL ?? '';
  if (!/^[A-Za-z0-9._:/-]{1,100}$/.test(model)) throw refuse('GELDAR_RUN_MODEL');
  const turns = env.GELDAR_RUN_MAX_TURNS ?? '300';
  if (!/^[1-9][0-9]{0,5}$/.test(turns)) throw refuse('GELDAR_RUN_MAX_TURNS');
  const base = { provider, model, maxTurns: Number(turns) } as const;
  if (provider === 'copilot') return base;
  return { ...base, foundry: readFoundry(env) };
}

/** An https address with no credentials in it, no query and no fragment. */
function readFoundry(env: Env): FoundryConfig {
  const text = env.GELDAR_FOUNDRY_BASE_URL ?? '';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw refuse('GELDAR_FOUNDRY_BASE_URL');
  }
  if (
    text.length > 300 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw refuse('GELDAR_FOUNDRY_BASE_URL');
  const type = env.GELDAR_FOUNDRY_TYPE ?? 'openai';
  if (type !== 'azure' && type !== 'openai') throw refuse('GELDAR_FOUNDRY_TYPE');
  const wireApi = env.GELDAR_FOUNDRY_WIRE_API ?? 'completions';
  if (wireApi !== 'completions' && wireApi !== 'responses') throw refuse('GELDAR_FOUNDRY_WIRE_API');
  const apiVersion = env.GELDAR_FOUNDRY_API_VERSION;
  if (apiVersion !== undefined && !/^[0-9A-Za-z.-]{1,40}$/.test(apiVersion))
    throw refuse('GELDAR_FOUNDRY_API_VERSION');
  return {
    baseUrl: url.toString().replace(/\/$/, ''),
    type,
    wireApi,
    ...(apiVersion === undefined ? {} : { apiVersion }),
  };
}

/** One small regular file, read without following links; a missing or odd file is "absent". */
export function readSecretFile(dir: string, name: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(join(dir, name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return undefined;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 8192) return undefined;
    const buf = Buffer.alloc(st.size);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('utf8').trim();
    return text === '' ? undefined : text;
  } finally {
    closeSync(fd);
  }
}

/** Reads the credential the provider needs, or refuses with a message that says what is missing. */
export function readSecrets(
  config: CopilotConfig,
  read: (name: string) => string | undefined = (n) => readSecretFile(CREDENTIAL_DIR, n),
): Secrets {
  if (config.provider === 'copilot') {
    const gitHubToken = read('github-token');
    if (gitHubToken === undefined) throw new CopilotError('Copilot is not connected.');
    return { gitHubToken };
  }
  const apiKey = read('foundry-key');
  const bearerToken = read('foundry-bearer');
  if (apiKey === undefined && bearerToken === undefined)
    throw new CopilotError('Foundry has no key or token.');
  return {
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(bearerToken === undefined ? {} : { bearerToken }),
  };
}
