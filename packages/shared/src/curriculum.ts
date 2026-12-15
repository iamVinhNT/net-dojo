import { z } from 'zod';
import { CompetencyId } from './lab.js';

// curriculum/net-devops.yaml (design 7.5): 13 modules, each with competency ids net.<module>.<skill>.

export const CurriculumModule = z.strictObject({
  id: z.number().int().min(0).max(12),
  title: z.string().min(1),
  competencies: z
    .array(z.strictObject({ id: CompetencyId, title: z.string().min(1) }))
    .min(1, 'A module needs at least one competency'),
});
export type CurriculumModule = z.infer<typeof CurriculumModule>;

export const Curriculum = z
  .strictObject({ modules: z.array(CurriculumModule).length(13, 'The curriculum has modules 0 to 12') })
  .superRefine((c, ctx) => {
    c.modules.forEach((m, i) => {
      if (m.id !== i) ctx.addIssue({ code: 'custom', path: ['modules', i, 'id'], message: `Module ${i} must have id ${i}` });
      m.competencies.forEach((comp, j) => {
        if (!comp.id.startsWith(`net.${m.id}.`)) {
          ctx.addIssue({ code: 'custom', path: ['modules', i, 'competencies', j], message: `${comp.id} is not in module ${m.id}` });
        }
      });
    });
    const ids = c.modules.flatMap((m) => m.competencies.map((x) => x.id));
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['modules'], message: 'Competency ids must be unique' });
  });
export type Curriculum = z.infer<typeof Curriculum>;
