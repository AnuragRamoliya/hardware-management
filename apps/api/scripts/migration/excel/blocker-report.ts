import fs from 'node:fs';
import path from 'node:path';
import { readMigrationWorkbook } from './workbook-reader';
import { buildMigrationPlan } from './planner';

async function main() {
  const file =
    process.argv.find((argument) => argument.startsWith('--file='))?.slice('--file='.length) ??
    '';
  const output =
    process.argv.find((argument) => argument.startsWith('--output='))?.slice('--output='.length) ??
    path.resolve(process.cwd(), '../../.migration-output/m18-1-blocker-report.json');
  if (!file) throw new Error('Missing --file=PATH');
  const workbook = await readMigrationWorkbook(file);
  const plan = await buildMigrationPlan(workbook);
  const blockers = plan.filter((item) => item.validationStatus === 'BLOCKED');
  const byReason = blockers.reduce<Record<string, number>>((counts, item) => {
    const reason = item.reason ?? 'Unknown planner reason';
    counts[reason] = (counts[reason] ?? 0) + 1;
    return counts;
  }, {});
  const report = {
    source: file,
    checksum: workbook.checksum,
    blocker_count: blockers.length,
    grouped_by_reason: byReason,
    blockers: blockers.map((item) => ({
      sheet: item.sheet,
      source_row: item.sourceRow,
      business_reference: item.businessReference,
      entity_type: item.entityType,
      exact_reason: item.reason,
      normalized_record: item.normalizedRecord,
    })),
  };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      blocker_count: report.blocker_count,
      grouped_by_reason: report.grouped_by_reason,
      output,
    }),
  );
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Blocker report failed');
  process.exitCode = 1;
});
