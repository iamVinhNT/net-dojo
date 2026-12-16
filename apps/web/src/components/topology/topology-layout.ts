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

export interface LabelPosition {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
}

export interface PositionedVeth {
  kind: 'veth';
  fromNode: string;
  fromIface: string;
  toNode: string;
  toIface: string;
  points: Array<{ x: number; y: number }>;
  fromLabel: LabelPosition;
  toLabel: LabelPosition;
  downLabel: LabelPosition;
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
const ROW_GAP = 36;
const PAD_X = 24;
const PAD_Y = 24;
const HEADER_H = 32;
const IFACE_LINE_H = 18;
const BRIDGE_BAR_W = 88;
const LANE_BASE_OFFSET = 56;
const LANE_STEP = 56;

function segmentIntersectsBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  box: { x: number; y: number; width: number; height: number }
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - box.x],
    [dx, box.x + box.width - x1],
    [-dy, y1 - box.y],
    [dy, box.y + box.height - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q <= 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 < t1;
}

function exitPointOnBox(
  from: { cx: number; cy: number },
  to: { cx: number; cy: number },
  box: PositionedNode
): { x: number; y: number } {
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  if (dx === 0 && dy === 0) return { x: from.cx, y: from.cy };
  const halfW = box.width / 2;
  const halfH = box.height / 2;
  const tx = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: from.cx + dx * t, y: from.cy + dy * t };
}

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

  const padX = maxWidth && maxWidth > 0 && maxWidth < 420 ? 12 : PAD_X;
  const nodeWidth =
    maxWidth && maxWidth > 0 && maxWidth < 420
      ? Math.min(NODE_WIDTH, Math.max(200, maxWidth - padX * 2 - 44))
      : NODE_WIDTH;

  const perRow =
    maxWidth && maxWidth > 0
      ? Math.max(1, Math.floor((maxWidth - padX * 2 + COL_GAP) / (nodeWidth + COL_GAP)))
      : Math.max(1, sortedCols.length);
  const colsInRow = Math.min(perRow, Math.max(1, sortedCols.length));

  let maxBottom = PAD_Y + 100;
  let rowTop = PAD_Y;

  sortedCols.forEach((colIdx, visualCol) => {
    if (visualCol > 0 && visualCol % perRow === 0) rowTop = maxBottom - ROW_GAP + COL_GAP / 2;
    const x = padX + (visualCol % perRow) * (nodeWidth + COL_GAP);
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
        width: nodeWidth,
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
  const usedCorridors = new Set<string>();
  const rightExitCounts = new Map<string, number>();
  const placedLabels: LabelPosition[] = [];
  let rightLaneCount = 0;
  let bottomLaneCount = 0;
  let maxRightExtent = padX * 2 + colsInRow * nodeWidth + (colsInRow - 1) * COL_GAP;

  const placeLabel = (candidate: LabelPosition): LabelPosition => {
    let cur = { ...candidate };
    for (let step = 0; step < 6; step++) {
      const collides = placedLabels.some(
        (p) => Math.abs(p.x - cur.x) < 40 && Math.abs(p.y - cur.y) < 16
      );
      if (!collides) break;
      cur = { ...cur, y: cur.y - 16 };
    }
    placedLabels.push(cur);
    return cur;
  };

  const nextRightExitY = (node: PositionedNode): number => {
    const idx = rightExitCounts.get(node.name) ?? 0;
    rightExitCounts.set(node.name, idx + 1);
    const raw = node.y + node.height * (0.45 + idx * 0.25);
    return Math.min(node.y + node.height - 12, Math.max(node.y + 20, raw));
  };

  const pathClear = (
    pts: Array<{ x: number; y: number }>,
    nodeA: PositionedNode,
    nodeB: PositionedNode
  ): boolean => {
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      for (const n of positionedNodes) {
        if (n.name === nodeA.name || n.name === nodeB.name) continue;
        if (segmentIntersectsBox(p1.x, p1.y, p2.x, p2.y, n)) return false;
      }
    }
    return true;
  };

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
      const startBorder = exitPointOnBox(pA, pB, nodeA);
      const endBorder = exitPointOnBox(pB, pA, nodeB);

      const corridorKey = [
        Math.round(Math.min(startBorder.x, endBorder.x)),
        Math.round(Math.min(startBorder.y, endBorder.y)),
        Math.round(Math.max(startBorder.x, endBorder.x)),
        Math.round(Math.max(startBorder.y, endBorder.y)),
      ].join(':');
      const corridorTaken = usedCorridors.has(corridorKey);
      const down = isIfaceDown(a.node, a.iface) || isIfaceDown(b.node, b.iface);

      const straightPts = [startBorder, endBorder];
      if (!corridorTaken && pathClear(straightPts, nodeA, nodeB)) {
        usedCorridors.add(corridorKey);
        let fromLabel: LabelPosition;
        let toLabel: LabelPosition;
        let downLabel: LabelPosition;

        if (Math.abs(startBorder.x - endBorder.x) < 1) {
          const fromAbove = nodeA.y < nodeB.y;
          fromLabel = {
            x: startBorder.x + 8,
            y: fromAbove ? startBorder.y + 15 : startBorder.y - 6,
            anchor: 'start',
          };
          toLabel = {
            x: endBorder.x + 8,
            y: fromAbove ? endBorder.y - 6 : endBorder.y + 15,
            anchor: 'start',
          };
          downLabel = {
            x: startBorder.x - 8,
            y: (startBorder.y + endBorder.y) / 2 + 4,
            anchor: 'end',
          };
        } else if (Math.abs(startBorder.y - endBorder.y) < 1) {
          const fromLeft = nodeA.x < nodeB.x;
          fromLabel = {
            x: startBorder.x + (fromLeft ? 8 : -8),
            y: startBorder.y - 6,
            anchor: fromLeft ? 'start' : 'end',
          };
          toLabel = {
            x: endBorder.x + (fromLeft ? -8 : 8),
            y: endBorder.y - 6,
            anchor: fromLeft ? 'end' : 'start',
          };
          downLabel = {
            x: (startBorder.x + endBorder.x) / 2,
            y: (startBorder.y + endBorder.y) / 2 + 14,
            anchor: 'middle',
          };
        } else {
          const dx = endBorder.x - startBorder.x;
          const dy = endBorder.y - startBorder.y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          let nx = -uy;
          let ny = ux;
          if (ny > 0) {
            nx = -nx;
            ny = -ny;
          }
          const anchorFor = (nxVal: number): 'start' | 'middle' | 'end' =>
            nxVal > 0.2 ? 'start' : nxVal < -0.2 ? 'end' : 'middle';
          const placeDiagLabel = (
            px: number,
            py: number,
            tx: number,
            ty: number,
            box: PositionedNode
          ): LabelPosition => {
            const x1 = px + tx * 16 + nx * 14;
            const y1 = py + ty * 16 + ny * 14;
            if (
              x1 >= box.x - 8 &&
              x1 <= box.x + box.width + 8 &&
              y1 >= box.y - 4 &&
              y1 <= box.y + box.height + 10
            ) {
              return {
                x: px + tx * 16 - nx * 14,
                y: py + ty * 16 - ny * 14,
                anchor: anchorFor(-nx),
              };
            }
            return { x: x1, y: y1, anchor: anchorFor(nx) };
          };
          fromLabel = placeDiagLabel(startBorder.x, startBorder.y, ux, uy, nodeA);
          toLabel = placeDiagLabel(endBorder.x, endBorder.y, -ux, -uy, nodeB);
          downLabel = {
            x: (startBorder.x + endBorder.x) / 2 - nx * 14,
            y: (startBorder.y + endBorder.y) / 2 - ny * 14,
            anchor: 'middle',
          };
        }

        links.push({
          kind: 'veth',
          fromNode: a.node,
          fromIface: a.iface,
          toNode: b.node,
          toIface: b.iface,
          points: straightPts,
          fromLabel: placeLabel(fromLabel),
          toLabel: placeLabel(toLabel),
          downLabel,
          down,
        });
        continue;
      }

      // Try candidate orthogonal detours and pick the first whose segments clear all other node boxes
      const minY = Math.min(nodeA.y, nodeB.y);
      const maxY = Math.max(nodeA.y + nodeA.height, nodeB.y + nodeB.height);
      const spanRight = positionedNodes
        .filter((n) => n.y + n.height > minY && n.y < maxY)
        .reduce((m, n) => Math.max(m, n.x + n.width), Math.max(nodeA.x + nodeA.width, nodeB.x + nodeB.width));
      const allRight = positionedNodes.reduce((m, n) => Math.max(m, n.x + n.width), spanRight);

      const computeRightLaneX = (baseRight: number): number => {
        const defaultX = baseRight + LANE_BASE_OFFSET + rightLaneCount * LANE_STEP;
        if (
          rightLaneCount === 0 &&
          maxWidth &&
          maxWidth > 0 &&
          defaultX + padX > maxWidth &&
          baseRight + 36 + padX <= maxWidth
        ) {
          return maxWidth - padX;
        }
        return defaultX;
      };

      const yA = nextRightExitY(nodeA);
      const yB = nextRightExitY(nodeB);
      const xRightA = nodeA.x + nodeA.width;
      const xRightB = nodeB.x + nodeB.width;

      const rightSpanX = computeRightLaneX(spanRight);
      const rightSpanPts = [
        { x: xRightA, y: yA },
        { x: rightSpanX, y: yA },
        { x: rightSpanX, y: yB },
        { x: xRightB, y: yB },
      ];

      const minX = Math.min(nodeA.x, nodeB.x);
      const maxX = Math.max(nodeA.x + nodeA.width, nodeB.x + nodeB.width);
      const spanBottom = positionedNodes
        .filter((n) => n.x + n.width > minX && n.x < maxX)
        .reduce((m, n) => Math.max(m, n.y + n.height), Math.max(nodeA.y + nodeA.height, nodeB.y + nodeB.height));
      const laneY = spanBottom + 24 + bottomLaneCount * 28;
      const xMidA = nodeA.x + nodeA.width * 0.5;
      const xMidB = nodeB.x + nodeB.width * 0.5;
      const yBotA = nodeA.y + nodeA.height;
      const yBotB = nodeB.y + nodeB.height;
      const bottomPts = [
        { x: xMidA, y: yBotA },
        { x: xMidA, y: laneY },
        { x: xMidB, y: laneY },
        { x: xMidB, y: yBotB },
      ];

      const rightAllX = computeRightLaneX(allRight);
      const rightAllPts = [
        { x: xRightA, y: yA },
        { x: rightAllX, y: yA },
        { x: rightAllX, y: yB },
        { x: xRightB, y: yB },
      ];

      if (pathClear(rightSpanPts, nodeA, nodeB)) {
        rightLaneCount += 1;
        maxRightExtent = Math.max(maxRightExtent, rightSpanX + padX);
        links.push({
          kind: 'veth',
          fromNode: a.node,
          fromIface: a.iface,
          toNode: b.node,
          toIface: b.iface,
          points: rightSpanPts,
          fromLabel: placeLabel({ x: xRightA + 8, y: yA - 6, anchor: 'start' }),
          toLabel: placeLabel({ x: xRightB + 8, y: yB - 6, anchor: 'start' }),
          downLabel: { x: rightSpanX + 6, y: (yA + yB) / 2 + 4, anchor: 'start' },
          down,
        });
      } else if (pathClear(bottomPts, nodeA, nodeB)) {
        bottomLaneCount += 1;
        maxBottom = Math.max(maxBottom, laneY + PAD_Y);
        links.push({
          kind: 'veth',
          fromNode: a.node,
          fromIface: a.iface,
          toNode: b.node,
          toIface: b.iface,
          points: bottomPts,
          fromLabel: placeLabel({ x: xMidA + 8, y: yBotA + 14, anchor: 'start' }),
          toLabel: placeLabel({ x: xMidB + 8, y: yBotB + 14, anchor: 'start' }),
          downLabel: { x: (xMidA + xMidB) / 2, y: laneY - 6, anchor: 'middle' },
          down,
        });
      } else {
        rightLaneCount += 1;
        maxRightExtent = Math.max(maxRightExtent, rightAllX + padX);
        links.push({
          kind: 'veth',
          fromNode: a.node,
          fromIface: a.iface,
          toNode: b.node,
          toIface: b.iface,
          points: rightAllPts,
          fromLabel: placeLabel({ x: xRightA + 8, y: yA - 6, anchor: 'start' }),
          toLabel: placeLabel({ x: xRightB + 8, y: yB - 6, anchor: 'start' }),
          downLabel: { x: rightAllX + 6, y: (yA + yB) / 2 + 4, anchor: 'start' },
          down,
        });
      }
    }
  }

  const width = Math.max(padX * 2 + nodeWidth, maxRightExtent);
  const height = Math.max(160, maxBottom);

  return { width, height, nodes: positionedNodes, links };
}
