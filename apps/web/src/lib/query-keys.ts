export const queryKeys = {
  health: {
    all: ['health'] as const,
  },
  preflight: {
    all: ['preflight'] as const,
    status: () => [...queryKeys.preflight.all, 'status'] as const,
  },
  env: {
    all: ['env'] as const,
    status: () => [...queryKeys.env.all, 'status'] as const,
  },
  jobs: {
    all: ['jobs'] as const,
    events: (jobId: string) => [...queryKeys.jobs.all, 'events', jobId] as const,
  },
  k8s: {
    all: ['k8s'] as const,
    nodes: () => [...queryKeys.k8s.all, 'nodes'] as const,
    nodeView: (node: string, view: string) => [...queryKeys.k8s.all, 'view', node, view] as const,
  },
  labs: {
    all: ['labs'] as const,
    list: () => [...queryKeys.labs.all, 'list'] as const,
    detail: (labId: string) => [...queryKeys.labs.all, 'detail', labId] as const,
    topology: (labId: string) => [...queryKeys.labs.all, 'topology', labId] as const,
  },
  terminal: {
    all: ['terminal'] as const,
    sessions: () => [...queryKeys.terminal.all, 'sessions'] as const,
  },
  progress: {
    all: ['progress'] as const,
    summary: () => [...queryKeys.progress.all, 'summary'] as const,
  },
  exam: {
    all: ['exam'] as const,
    mocks: () => [...queryKeys.exam.all, 'mocks'] as const,
    session: () => [...queryKeys.exam.all, 'session'] as const,
    results: () => [...queryKeys.exam.all, 'results'] as const,
  },
} as const;
