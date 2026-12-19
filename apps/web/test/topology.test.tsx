import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Topology } from '@net-dojo/shared';
import { TopologyPanel } from '../src/components/topology/index.js';
import { buildTopologyLayout } from '../src/components/topology/topology-layout.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderTopology(started = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TopologyPanel labId="m1-subnet" started={started} active={true} />
    </QueryClientProvider>
  );
}

const sampleTopology = {
  declared: {
    nodes: ['client', 'server'],
    links: [{ a: 'client:eth0', b: 'server:eth0' }],
    addresses: {
      'client:eth0': ['10.10.1.10/24'],
      'server:eth0': ['10.10.1.20/24'],
    },
    routes: {
      client: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
    },
  },
  live: [
    {
      node: 'client',
      interfaces: [{ name: 'eth0', up: true, addresses: ['10.10.1.10/24'] }],
      routes: [{ to: 'default', via: '10.10.1.1', dev: 'eth0' }],
    },
    {
      node: 'server',
      interfaces: [{ name: 'eth0', up: false, addresses: [] }],
      routes: [],
    },
  ],
  readAt: '2026-12-16T08:30:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TopologyPanel', () => {
  it('shows empty state when lab is not started', () => {
    renderTopology(false);
    expect(screen.getByTestId('topology-not-started')).toBeInTheDocument();
  });

  it('shows loading and error states', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderTopology(true);
    expect(screen.getByTestId('page-state-loading')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows error state on API failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(409, { error: { code: 'LAB_NOT_STARTED', message: 'Not started' } }))
    );
    renderTopology(true);
    expect(await screen.findByText('Could not load topology')).toBeInTheDocument();
  });

  it('renders SVG diagram with down link dashed, missing address warning, and tables', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, sampleTopology)));
    renderTopology(true);

    const svg = await screen.findByTestId('topology-svg');
    expect(svg).toHaveAttribute('role', 'img');
    expect(svg).toHaveAttribute('aria-label', '2 nodes, 1 link; details in the tables below.');
    // B5: SVG must render at >= 1x scale (minWidth matches viewBox width) so mono text is >= 12px
    expect(svg.style.minWidth).toMatch(/^\d+px$/);
    expect(parseInt(svg.style.minWidth, 10)).toBeGreaterThanOrEqual(500);
    expect(screen.getByTestId('topology-link-veth-0')).toHaveAttribute('data-down', 'true');
    expect(screen.getByTestId('topology-interfaces-table')).toHaveTextContent('expected 10.10.1.20/24, not set');
    expect(screen.getByTestId('topology-routes-table')).toHaveTextContent('10.10.1.1');
  });

  it('keeps refresh button enabled and focused while refetching (AC10)', async () => {
    let resolveRefetch!: (res: Response) => void;
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        call += 1;
        if (call === 1) return Promise.resolve(jsonResponse(200, sampleTopology));
        return new Promise<Response>((resolve) => {
          resolveRefetch = resolve;
        });
      })
    );
    renderTopology(true);

    const refreshBtn = await screen.findByTestId('topology-refresh-button');
    refreshBtn.focus();
    fireEvent.click(refreshBtn);

    await waitFor(() => expect(refreshBtn).toHaveAttribute('aria-busy', 'true'));
    expect(refreshBtn).not.toBeDisabled();
    expect(refreshBtn).toHaveFocus();

    resolveRefetch(jsonResponse(200, sampleTopology));
    await waitFor(() => expect(refreshBtn).toHaveAttribute('aria-busy', 'false'));
  });
});

describe('buildTopologyLayout', () => {
  const chain = {
    nodes: ['client', 'router', 'server'],
    links: [
      { a: 'client:eth0', b: 'router:eth0' },
      { a: 'router:eth1', b: 'server:eth0' },
    ],
    addresses: {},
    routes: {},
  };

  it('keeps hop columns side by side without a width limit', () => {
    const layout = buildTopologyLayout(chain, []);
    expect(new Set(layout.nodes.map((n) => n.y)).size).toBe(1);
    expect(layout.width).toBeGreaterThan(900);
  });

  it('wraps hop columns into rows so the diagram fits the panel (no sideways scroll)', () => {
    const layout = buildTopologyLayout(chain, [], 574);
    expect(layout.width).toBeLessThanOrEqual(574);
    const at = (name: string) => {
      const node = layout.nodes.find((n) => n.name === name);
      if (!node) throw new Error(`node ${name} missing`);
      return node;
    };
    const [client, router, server] = [at('client'), at('router'), at('server')];
    expect(router.y).toBeGreaterThanOrEqual(client.y + client.height);
    expect(server.y).toBeGreaterThanOrEqual(router.y + router.height);
    for (const n of layout.nodes) expect(n.x + n.width).toBeLessThanOrEqual(layout.width);
  });

  it('routes non-adjacent stacked links around intermediate nodes without overlapping labels (AC18 bridge-forward at 574px)', () => {
    const bridgeForward = {
      nodes: ['host1', 'host2', 'brnode', 'router', 'server'],
      links: [
        { a: 'host1:eth0', b: 'brnode:eth0' },
        { a: 'host2:eth0', b: 'brnode:eth1' },
        { a: 'router:eth0', b: 'brnode:eth2' },
        { a: 'router:eth1', b: 'server:eth0' },
      ],
      addresses: {
        'host1:eth0': ['10.20.1.10/24'],
        'host2:eth0': ['10.20.1.20/24'],
        'router:eth0': ['10.20.1.1/24'],
        'router:eth1': ['10.20.2.1/24'],
        'server:eth0': ['10.20.2.10/24'],
      },
      routes: {},
    };

    const layout = buildTopologyLayout(bridgeForward, [], 574);
    expect(layout.width).toBeLessThanOrEqual(574);

    const nodeByName = new Map(layout.nodes.map((n) => [n.name, n]));
    const vethLinks = layout.links.filter((l) => l.kind === 'veth');
    expect(vethLinks).toHaveLength(4);

    // Every link segment must stay outside non-endpoint node boxes
    const segHitsBox = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      box: { x: number; y: number; width: number; height: number }
    ) => {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      return maxX > box.x && minX < box.x + box.width && maxY > box.y && minY < box.y + box.height;
    };

    for (const link of vethLinks) {
      expect(link.points.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < link.points.length - 1; i++) {
        const p1 = link.points[i]!;
        const p2 = link.points[i + 1]!;
        for (const node of layout.nodes) {
          if (node.name === link.fromNode || node.name === link.toNode) continue;
          expect(segHitsBox(p1.x, p1.y, p2.x, p2.y, node)).toBe(false);
        }
      }

      // Each interface label sits close to its own node's box
      const distToBox = (pt: { x: number; y: number }, box: { x: number; y: number; width: number; height: number }) => {
        const dx = Math.max(box.x - pt.x, 0, pt.x - (box.x + box.width));
        const dy = Math.max(box.y - pt.y, 0, pt.y - (box.y + box.height));
        return Math.hypot(dx, dy);
      };
      expect(distToBox(link.fromLabel, nodeByName.get(link.fromNode)!)).toBeLessThanOrEqual(24);
      expect(distToBox(link.toLabel, nodeByName.get(link.toNode)!)).toBeLessThanOrEqual(24);
    }

    // No two interface labels overlap (at least 14px vertical or 36px horizontal separation)
    const labels = vethLinks.flatMap((l) => [l.fromLabel, l.toLabel]);
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i]!;
        const b = labels[j]!;
        const overlaps = Math.abs(a.x - b.x) < 36 && Math.abs(a.y - b.y) < 14;
        expect(overlaps).toBe(false);
      }
    }
  });

  it('keeps bridge-forward links clear of non-endpoint boxes at 800px and 1000px and fits 348px/320px (B1)', () => {
    const bridgeForward: Topology = {
      nodes: ['host1', 'host2', 'brnode', 'router', 'server'],
      links: [
        { a: 'host1:eth0', b: 'brnode:eth0' },
        { a: 'host2:eth0', b: 'brnode:eth1' },
        { a: 'router:eth0', b: 'brnode:eth2' },
        { a: 'router:eth1', b: 'server:eth0' },
      ],
      addresses: {},
      routes: {},
    };

    const segHitsBox = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      box: { x: number; y: number; width: number; height: number }
    ) => {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      return maxX > box.x && minX < box.x + box.width && maxY > box.y && minY < box.y + box.height;
    };

    for (const width of [320, 348, 800, 1000]) {
      const layout = buildTopologyLayout(bridgeForward, [], width);
      if (width <= 390) {
        expect(layout.width).toBeLessThanOrEqual(width);
      }
      const vethLinks = layout.links.filter((l) => l.kind === 'veth');
      for (const link of vethLinks) {
        for (let i = 0; i < link.points.length - 1; i++) {
          const p1 = link.points[i]!;
          const p2 = link.points[i + 1]!;
          for (const node of layout.nodes) {
            if (node.name === link.fromNode || node.name === link.toNode) continue;
            expect(segHitsBox(p1.x, p1.y, p2.x, p2.y, node)).toBe(false);
          }
        }
      }
    }
  });

  it('offsets diagonal link labels perpendicular to the stroke so the line never crosses text', () => {
    const diag: Topology = {
      nodes: ['a', 'b', 'c', 'd'],
      links: [
        { a: 'a:eth0', b: 'b:eth0' },
        { a: 'b:eth1', b: 'c:eth0' },
        { a: 'c:eth1', b: 'd:eth0' },
      ],
      addresses: {},
      routes: {},
    };
    const layout = buildTopologyLayout(diag, [], 800);
    const pointToSegDist = (
      px: number,
      py: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    };

    for (const link of layout.links) {
      if (link.kind !== 'veth' || link.points.length !== 2) continue;
      const [p1, p2] = [link.points[0]!, link.points[1]!];
      expect(pointToSegDist(link.fromLabel.x, link.fromLabel.y, p1.x, p1.y, p2.x, p2.y)).toBeGreaterThanOrEqual(6);
      expect(pointToSegDist(link.toLabel.x, link.toLabel.y, p1.x, p1.y, p2.x, p2.y)).toBeGreaterThanOrEqual(6);
    }
  });

  it('sweeps all 10 lab topologies across widths without box intersections or overlapping labels', () => {
    const labsRoot = path.resolve(__dirname, '../../../labs');
    const topologies: Array<{ id: string; topology: Topology }> = [];

    for (const modDir of fs.readdirSync(labsRoot).sort()) {
      const modPath = path.join(labsRoot, modDir);
      if (!fs.statSync(modPath).isDirectory()) continue;
      for (const labDir of fs.readdirSync(modPath).sort()) {
        const yamlPath = path.join(modPath, labDir, 'lab.yaml');
        if (!fs.existsSync(yamlPath)) continue;
        const raw = fs.readFileSync(yamlPath, 'utf8');
        const lines = raw.split('\n');
        const nodes: string[] = [];
        const links: Topology['links'] = [];
        let section: 'none' | 'nodes' | 'links' | 'members' = 'none';
        let curBridge: { bridge: string; members: string[] } | null = null;
        let curVeth: { a?: string; b?: string } | null = null;

        for (const line of lines) {
          if (/^topology:\s*$/.test(line)) {
            section = 'none';
            continue;
          }
          if (/^\S/.test(line)) {
            if (curBridge) { links.push(curBridge); curBridge = null; }
            if (curVeth?.a && curVeth.b) { links.push({ a: curVeth.a, b: curVeth.b }); curVeth = null; }
            section = 'none';
            continue;
          }
          if (/^\s{2}nodes:\s*$/.test(line)) { section = 'nodes'; continue; }
          if (/^\s{2}links:\s*$/.test(line)) { section = 'links'; continue; }
          if (/^\s{2}[a-z]+:/.test(line)) {
            if (curBridge) { links.push(curBridge); curBridge = null; }
            if (curVeth?.a && curVeth.b) { links.push({ a: curVeth.a, b: curVeth.b }); curVeth = null; }
            section = 'none';
            continue;
          }
          if (section === 'nodes') {
            const m = line.match(/^\s{4}-\s+(\S+)/);
            if (m) nodes.push(m[1]!);
          } else if (section === 'links' || section === 'members') {
            const bm = line.match(/^\s{4}-\s+bridge:\s+(\S+)/);
            if (bm) {
              if (curBridge) links.push(curBridge);
              if (curVeth?.a && curVeth.b) { links.push({ a: curVeth.a, b: curVeth.b }); curVeth = null; }
              curBridge = { bridge: bm[1]!, members: [] };
              section = 'links';
              continue;
            }
            if (/^\s{6}members:\s*$/.test(line)) { section = 'members'; continue; }
            if (section === 'members' && curBridge) {
              const mm = line.match(/^\s{8}-\s+"?([^"\s]+)"?/);
              if (mm) curBridge.members.push(mm[1]!);
              continue;
            }
            const am = line.match(/^\s{4}-\s+a:\s+"?([^"\s]+)"?/);
            if (am) {
              if (curBridge) { links.push(curBridge); curBridge = null; }
              if (curVeth?.a && curVeth.b) links.push({ a: curVeth.a, b: curVeth.b });
              curVeth = { a: am[1]! };
              continue;
            }
            const bvm = line.match(/^\s{6}b:\s+"?([^"\s]+)"?/);
            if (bvm && curVeth) {
              curVeth.b = bvm[1]!;
              links.push({ a: curVeth.a!, b: curVeth.b });
              curVeth = null;
            }
          }
        }
        if (curBridge) links.push(curBridge);
        if (curVeth?.a && curVeth.b) links.push({ a: curVeth.a, b: curVeth.b });
        topologies.push({ id: labDir, topology: { nodes, links, addresses: {}, routes: {} } });
      }
    }

    // Every real lab is laid out; at least the 10 sandbox labs of stage A (more as modules land).
    expect(topologies.length).toBeGreaterThanOrEqual(10);

    const segHitsBox = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      box: { x: number; y: number; width: number; height: number }
    ) => {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      return maxX > box.x && minX < box.x + box.width && maxY > box.y && minY < box.y + box.height;
    };

    const widths: Array<number | undefined> = [320, 390, 574, 700, 800, 1000, 1280, undefined];
    for (const { id, topology } of topologies) {
      for (const width of widths) {
        const layout = buildTopologyLayout(topology, [], width);
        if (width !== undefined && width >= 320 && width < 660) {
          expect(layout.width, `${id} at ${width}`).toBeLessThanOrEqual(width);
        }
        const vethLinks = layout.links.filter((l) => l.kind === 'veth');
        for (const link of vethLinks) {
          for (let i = 0; i < link.points.length - 1; i++) {
            const p1 = link.points[i]!;
            const p2 = link.points[i + 1]!;
            for (const node of layout.nodes) {
              if (node.name === link.fromNode || node.name === link.toNode) continue;
              expect(
                segHitsBox(p1.x, p1.y, p2.x, p2.y, node),
                `${id} at ${width}: ${link.fromNode}->${link.toNode} hits ${node.name}`
              ).toBe(false);
            }
          }
        }
        const labels = vethLinks.flatMap((l) => [l.fromLabel, l.toLabel]);
        for (let i = 0; i < labels.length; i++) {
          for (let j = i + 1; j < labels.length; j++) {
            const a = labels[i]!;
            const b = labels[j]!;
            const overlaps = Math.abs(a.x - b.x) < 36 && Math.abs(a.y - b.y) < 14;
            expect(overlaps, `${id} at ${width}: overlapping labels`).toBe(false);
          }
        }
      }
    }
  });
});
