import type { LabProgress, LabSummary } from '@net-dojo/shared';

export interface ModuleDefinition {
  id: number;
  title: string;
}

export const CURRICULUM_MODULES: readonly ModuleDefinition[] = [
  { id: 0, title: 'Cách học và cách debug' },
  { id: 1, title: 'IP và subnet' },
  { id: 2, title: 'Linux networking' },
  { id: 3, title: 'NAT và forwarding' },
  { id: 4, title: 'TCP/UDP và quan sát' },
  { id: 5, title: 'DNS' },
  { id: 6, title: 'HTTP và TLS' },
  { id: 7, title: 'Firewall' },
  { id: 8, title: 'Proxy và load balancer' },
  { id: 9, title: 'VPN và tunnel' },
  { id: 10, title: 'Mạng cloud (mô phỏng)' },
  { id: 11, title: 'Docker networking' },
  { id: 12, title: 'Kubernetes networking' },
];

export type PathLabStatus = 'not-started' | 'in-progress' | 'passed' | 'assisted';

export interface PathLab {
  lab: LabSummary;
  status: PathLabStatus;
}

export type ModuleStatus = 'empty' | 'not-started' | 'in-progress' | 'done';

export interface PathModule {
  id: number;
  title: string;
  labs: PathLab[];
  passed: number;
  assisted: number;
  total: number;
  status: ModuleStatus;
}

export interface NextLabRecommendation {
  moduleId: number;
  moduleTitle: string;
  lab: LabSummary;
  status: PathLabStatus;
}

function compareLabs(a: LabSummary, b: LabSummary): number {
  const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
  const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) return orderA - orderB;
  return a.id.localeCompare(b.id);
}

function resolveLabStatus(lab: LabSummary, progress: LabProgress | undefined): PathLabStatus {
  const isPassed = Boolean(progress?.passedAt) || lab.passed;
  if (isPassed) {
    return progress?.assisted ? 'assisted' : 'passed';
  }
  if ((progress?.attempts ?? 0) > 0) {
    return 'in-progress';
  }
  return 'not-started';
}

export function buildPathModules(
  labs: readonly LabSummary[],
  progressLabs: Record<string, LabProgress>
): PathModule[] {
  const byModule = new Map<number, LabSummary[]>();
  for (const lab of labs) {
    const list = byModule.get(lab.module) ?? [];
    list.push(lab);
    byModule.set(lab.module, list);
  }

  return CURRICULUM_MODULES.map((mod) => {
    const modLabs = [...(byModule.get(mod.id) ?? [])].sort(compareLabs).map((lab) => ({
      lab,
      status: resolveLabStatus(lab, progressLabs[lab.id]),
    }));

    const passed = modLabs.filter((l) => l.status === 'passed' || l.status === 'assisted').length;
    const assisted = modLabs.filter((l) => l.status === 'assisted').length;
    const total = modLabs.length;

    let status: ModuleStatus;
    if (total === 0) {
      status = 'empty';
    } else if (passed === total) {
      status = 'done';
    } else if (passed > 0 || modLabs.some((l) => l.status === 'in-progress')) {
      status = 'in-progress';
    } else {
      status = 'not-started';
    }

    return {
      id: mod.id,
      title: mod.title,
      labs: modLabs,
      passed,
      assisted,
      total,
      status,
    };
  });
}

export function pickNextLab(modules: readonly PathModule[]): NextLabRecommendation | null {
  for (const mod of modules) {
    const next = mod.labs.find((l) => l.status !== 'passed' && l.status !== 'assisted');
    if (next) {
      return {
        moduleId: mod.id,
        moduleTitle: mod.title,
        lab: next.lab,
        status: next.status,
      };
    }
  }
  return null;
}
