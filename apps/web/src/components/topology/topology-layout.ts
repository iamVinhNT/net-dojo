import { splitInterfaceRef, type NodeState, type Topology } from '@net-dojo/shared';

export interface PositionedInterface {
  name: string;
  up: boolean;
  addresses: string[];
  missingAddresses: string[];
}

export interface PositionedNode {
  name: string;
  col: number;
  x: number;
  y: number;
  width: number;
  height: number;
  interfaces: PositionedInterface[];
}

export interface PositionedVeth {
  kind: 'veth';
  fromNode: string;
  fromIface: string;
  toNode: string;
  toIface: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  down: boolean;
}

export interface PositionedBridge {
  kind: 'bridge';
  name: string;
  x: number;
  y: number;
  width: number;
  members: Array<{
    node: string;
    iface: string;
    x: number;
    y: number;
    down: boolean;
  }>;
}

export type PositionedLink = PositionedVeth | PositionedBridge;

export interface TopologyLayout {
  width: number;
  height: number;
  nodes: PositionedNode[];
  links: PositionedLink[];
}

const NODE_WIDTH = 260;
const COL_GAP = 100;
const ROW_GAP = 32;
const PAD_X = 24;
const PAD_Y = 24;
const HEADER_H = 32;
const IFACE_LINE_H = 18;
const BRIDGE_BAR_W = 88;

function computeNodeHops(declared: Topology): Map<string, number> {
  const adj = new Map<string, Set<string>>();
  for (const n of declared.nodes) adj.set(n, new Set());

  const connect = (a: string, b: string) => {
    if (a === b) return;
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  };

  for (const link of declared.links) {
    if ('bridge' in link) {
      const members = link.members
        .map((m) => splitInterfaceRef(m)?.node)
        .filter((n): n is string => Boolean(n));
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          connect(members[i]!, members[j]!);
        }
      }
    } else {
      const a = splitInterfaceRef(link.a)?.node;
      const b = splitInterfaceRef(link.b)?.node;
      if (a && b) connect(a, b);
    }
  }

  const hops = new Map<string, number>();
  const first = declared.nodes[0];
  if (first) {
    const queue: string[] = [first];
    hops.set(first, 0);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curHop = hops.get(cur)!;
      for (const next of adj.get(cur) ?? []) {
        if (!hops.has(next)) {
          hops.set(next, curHop + 1);
          queue.push(next);
        }
      }
    }
  }

  const maxHop = Math.max(0, ...hops.values());
  for (const n of declared.nodes) {
    if (!hops.has(n)) hops.set(n, maxHop + 1);
  }
  return hops;
}

function buildNodeInterfaces(
  nodeName: string,
  declared: Topology,
  liveNode: NodeState | undefined
): PositionedInterface[] {
  const ifaceNames = new Set<string>();

  for (const link of declared.links) {
    const refs = 'bridge' in link ? link.members : [link.a, link.b];
    for (const ref of refs) {
      const parsed = splitInterfaceRef(ref);
      if (parsed && parsed.node === nodeName) ifaceNames.add(parsed.iface);
    }
  }
  for (const ref of Object.keys(declared.addresses)) {
    const parsed = splitInterfaceRef(ref);
    if (parsed && parsed.node === nodeName) ifaceNames.add(parsed.iface);
  }
  for (const liveIf of liveNode?.interfaces ?? []) {
    if (liveIf.name !== 'lo' || liveIf.addresses.some((a) => !a.startsWith('127.') && a !== '::1/128')) {
      ifaceNames.add(liveIf.name);
    }
  }

  const liveByName = new Map((liveNode?.interfaces ?? []).map((i) => [i.name, i]));

  return [...ifaceNames].map((ifaceName) => {
    const live = liveByName.get(ifaceName);
    const liveAddrs = live?.addresses ?? [];
    const expectedAddrs = declared.addresses[`${nodeName}:${ifaceName}`] ?? [];
    const missingAddresses = expectedAddrs.filter((addr) => !liveAddrs.includes(addr));

    return {
      name: ifaceName,
      up: live ? live.up : false,
      addresses: liveAddrs,
      missingAddresses,
    };
  });
}

/**
 * Lays hop columns left to right. When `maxWidth` (the panel's inner width in px) cannot hold
 * them all, columns wrap onto further rows so the diagram never needs sideways scrolling.
 */
export function buildTopologyLayout(
  declared: Topology,
  live: readonly NodeState[],
  maxWidth?: number
): TopologyLayout {
  const hops = computeNodeHops(declared);
  const liveByNode = new Map(live.map((n) => [n.node, n]));

  const cols = new Map<number, string[]>();
  for (const nodeName of declared.nodes) {
    const col = hops.get(nodeName) ?? 0;
    const list = cols.get(col) ?? [];
    list.push(nodeName);
    cols.set(col, list);
  }

  const sortedCols = [...cols.keys()].sort((a, b) => a - b);
  const positionedNodes: PositionedNode[] = [];
  const nodeMap = new Map<string, PositionedNode>();

  const perRow =
    maxWidth && maxWidth > 0
      ? Math.max(1, Math.floor((maxWidth - PAD_X * 2 + COL_GAP) / (NODE_WIDTH + COL_GAP)))
      : Math.max(1, sortedCols.length);
  const colsInRow = Math.min(perRow, Math.max(1, sortedCols.length));

  let maxBottom = PAD_Y + 100;
  let rowTop = PAD_Y;

  sortedCols.forEach((colIdx, visualCol) => {
    if (visualCol > 0 && visualCol % perRow === 0) rowTop = maxBottom - ROW_GAP + COL_GAP / 2;
    const x = PAD_X + (visualCol % perRow) * (NODE_WIDTH + COL_GAP);
    let y = rowTop;
    for (const nodeName of cols.get(colIdx) ?? []) {
      const ifaces = buildNodeInterfaces(nodeName, declared, liveByNode.get(nodeName));
      const lineCount = ifaces.reduce(
        (acc, iface) => acc + 1 + iface.addresses.length + iface.missingAddresses.length,
        0
      );
      const height = Math.max(64, HEADER_H + 12 + lineCount * IFACE_LINE_H);
      const node: PositionedNode = {
        name: nodeName,
        col: visualCol,
        x,
        y,
        width: NODE_WIDTH,
        height,
        interfaces: ifaces,
      };
      positionedNodes.push(node);
      nodeMap.set(nodeName, node);
      y += height + ROW_GAP;
      maxBottom = Math.max(maxBottom, y);
    }
  });

  const isIfaceDown = (nodeName: string, ifaceName: string): boolean => {
    const node = nodeMap.get(nodeName);
    const iface = node?.interfaces.find((i) => i.name === ifaceName);
    return iface ? !iface.up : true;
  };

  const anchor = (node: PositionedNode) => ({
    cx: node.x + node.width / 2,
    cy: node.y + node.height / 2,
  });

  const links: PositionedLink[] = [];
  for (const link of declared.links) {
    if ('bridge' in link) {
      const parsedMembers = link.members
        .map((ref) => splitInterfaceRef(ref))
        .filter((p): p is { node: string; iface: string } => Boolean(p))
        .map((p) => ({ ...p, nodeObj: nodeMap.get(p.node) }))
        .filter((p): p is { node: string; iface: string; nodeObj: PositionedNode } => Boolean(p.nodeObj));

      if (parsedMembers.length === 0) continue;

      const avgX =
        parsedMembers.reduce((sum, m) => sum + anchor(m.nodeObj).cx, 0) / parsedMembers.length;
      const avgY =
        parsedMembers.reduce((sum, m) => sum + anchor(m.nodeObj).cy, 0) / parsedMembers.length;

      links.push({
        kind: 'bridge',
        name: link.bridge,
        x: avgX,
        y: avgY,
        width: BRIDGE_BAR_W,
        members: parsedMembers.map((m) => {
          const a = anchor(m.nodeObj);
          return {
            node: m.node,
            iface: m.iface,
            x: a.cx,
            y: a.cy,
            down: isIfaceDown(m.node, m.iface),
          };
        }),
      });
    } else {
      const a = splitInterfaceRef(link.a);
      const b = splitInterfaceRef(link.b);
      if (!a || !b) continue;
      const nodeA = nodeMap.get(a.node);
      const nodeB = nodeMap.get(b.node);
      if (!nodeA || !nodeB) continue;

      const pA = anchor(nodeA);
      const pB = anchor(nodeB);
      links.push({
        kind: 'veth',
        fromNode: a.node,
        fromIface: a.iface,
        toNode: b.node,
        toIface: b.iface,
        x1: pA.cx,
        y1: pA.cy,
        x2: pB.cx,
        y2: pB.cy,
        down: isIfaceDown(a.node, a.iface) || isIfaceDown(b.node, b.iface),
      });
    }
  }

  const width = Math.max(
    320,
    PAD_X * 2 + colsInRow * NODE_WIDTH + (colsInRow - 1) * COL_GAP
  );
  const height = Math.max(160, maxBottom);

  return { width, height, nodes: positionedNodes, links };
}
