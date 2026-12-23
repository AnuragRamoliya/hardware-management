import type { MigrationPlanItem } from './types';

export function summarizePlan(plan: MigrationPlanItem[]) {
  const summary: Record<MigrationPlanItem['action'], number> = {
    INSERT: 0,
    UPDATE: 0,
    MATCHED: 0,
    SKIPPED: 0,
    BLOCKED: 0,
  };
  for (const item of plan) summary[item.action] += 1;
  return summary;
}
