import { randomInt } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { assertOwnedName, executeDocker } from '../docker/index.js';

const NFT_BIN = '/usr/sbin/nft';
const MAC_REGEX = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;
const MARK_REGEX = /^0x[0-9a-f]{8}$/;

export interface ContainerNetworkIdentity {
  mac: string;
  ip: string;
}

/** Generates a random non-zero 32-bit hex mark for root-netns ARP egress matching. */
export function generateArpMark(): string {
  const n = randomInt(1, 0x1_0000_0000);
  return `0x${n.toString(16).padStart(8, '0')}`;
}

/** Validates and normalizes the MAC and IPv4 address from `docker container inspect` network JSON. */
export function parseContainerNetworkIdentity(
  inspectJson: string,
  networkName: string,
): ContainerNetworkIdentity {
  let parsed: unknown;
  try {
    parsed = JSON.parse(inspectJson);
  } catch (err) {
    throw new Error(
      `Failed to parse docker inspect network JSON: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Unexpected docker inspect network JSON shape');
  }

  const entry = (parsed as Record<string, unknown>)[networkName];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`Container is not attached to network "${networkName}"`);
  }

  const rawMac = (entry as Record<string, unknown>).MacAddress;
  const rawIp = (entry as Record<string, unknown>).IPAddress;
  const mac = typeof rawMac === 'string' ? rawMac.trim().toLowerCase() : '';
  const ip = typeof rawIp === 'string' ? rawIp.trim() : '';

  if (!MAC_REGEX.test(mac)) {
    throw new Error(`Invalid container MAC address "${mac}" on network "${networkName}"`);
  }
  if (!isIPv4(ip)) {
    throw new Error(`Invalid container IPv4 address "${ip}" on network "${networkName}"`);
  }

  return { mac, ip };
}

/**
 * Builds the nftables ruleset installed in the container's root netns (D14).
 *
 * - `arp output` sets a per-Start random 32-bit mark on root-netns ARP replies/requests.
 * - `netdev egress` on `eth0` drops mismatched MACs and defaults to `drop` (IPv6 and all
 *   other ethertypes are intentionally dropped by policy).
 * - IPv4 is accepted only with `meta skuid 0`, which at egress matches only sockets in
 *   `eth0`'s own (root) netns (`skb->sk` is not carried across `macvlan`/`ipvlan` netns).
 */
export function buildEgressRuleset(
  mac: string,
  ip: string,
  arpMark: string = generateArpMark(),
): string {
  const normalizedMac = mac.trim().toLowerCase();
  const normalizedIp = ip.trim();
  const normalizedMark = arpMark.trim().toLowerCase();
  if (!MAC_REGEX.test(normalizedMac)) {
    throw new Error(`Invalid MAC address for egress ruleset: "${mac}"`);
  }
  if (!isIPv4(normalizedIp)) {
    throw new Error(`Invalid IPv4 address for egress ruleset: "${ip}"`);
  }
  if (!MARK_REGEX.test(normalizedMark)) {
    throw new Error(`Invalid ARP mark for egress ruleset: "${arpMark}"`);
  }

  return [
    'table arp sandbox_arp_mark {',
    '  chain output {',
    '    type filter hook output priority 0; policy accept;',
    `    meta mark set ${normalizedMark}`,
    '  }',
    '}',
    'table netdev sandbox_egress {',
    '  chain egress {',
    '    type filter hook egress device eth0 priority 0; policy drop;',
    `    ether saddr != ${normalizedMac} drop`,
    `    ether type arp meta mark ${normalizedMark} arp saddr ip == ${normalizedIp} accept`,
    '    # IPv6 and any other ethertypes are intentionally dropped by policy drop.',
    `    ip saddr == ${normalizedIp} meta skuid 0 accept`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * Installs the root-netns egress filter on `eth0` of the sandbox container.
 * Must run right after `docker run` and before `buildTopology`.
 */
export async function installEgressFilter(
  containerName: string,
  networkName: string,
): Promise<void> {
  assertOwnedName(containerName);
  assertOwnedName(networkName);

  const inspectRes = await executeDocker(
    ['container', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', containerName],
    { timeoutMs: 15_000 },
  );
  const { mac, ip } = parseContainerNetworkIdentity(inspectRes.stdout, networkName);
  const ruleset = buildEgressRuleset(mac, ip, generateArpMark());

  await executeDocker(
    ['exec', '-i', containerName, NFT_BIN, '-f', '-'],
    { input: ruleset, timeoutMs: 15_000 },
  );
}
