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
  labs: {
    all: ['labs'] as const,
    list: () => [...queryKeys.labs.all, 'list'] as const,
    detail: (labId: string) => [...queryKeys.labs.all, 'detail', labId] as const,
  },
  progress: {
    all: ['progress'] as const,
    summary: () => [...queryKeys.progress.all, 'summary'] as const,
  },
} as const;
