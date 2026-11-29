/**
 * The shipped launcher/config/world.conf must carry a non-blank mcp_base_nf line. A conf without it
 * makes `new --shard nf` fall back to the default host, which the neoforge world does not serve.
 */
/** The shape of a base address, as the launcher reads it: scheme, host and an optional port, nothing else. */
const BASE_URL = /^https?:\/\/[^/@:?#\s]+(:[0-9]+)?$/;

export function checkWorldConf(text: string): string[] {
  const value = (key: string): string | undefined => {
    const line = text
      .split('\n')
      .map((l) => l.replace(/\r$/, ''))
      .find((l) => l.startsWith(`${key}=`));
    return line === undefined ? undefined : line.slice(key.length + 1).trim();
  };
  const findings: string[] = [];
  if (!value('mcp_base')) findings.push('launcher/config/world.conf has no non-blank mcp_base');
  const nf = value('mcp_base_nf');
  if (!nf) {
    findings.push('launcher/config/world.conf has no non-blank mcp_base_nf line');
  } else if (!BASE_URL.test(nf)) {
    findings.push(
      'launcher/config/world.conf mcp_base_nf is not a base address (scheme, host, optional port)',
    );
  }
  return findings;
}
