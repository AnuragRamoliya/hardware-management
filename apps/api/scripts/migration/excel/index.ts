import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Config/database';
import { MIGRATION_SCHEMA_VERSION, type MigrationPlanItem, type ValidationIssue } from './types';
import { readMigrationWorkbook } from './workbook-reader';
import { validateWorkbook } from './validator';
import { buildMigrationPlan } from './planner';
import { executeMigration } from './executor';
import { summarizePlan } from './reconciler';
import { generateTemplate, generateCurrentWorkbook } from './template-generator';
import { generateReadyAndPendingWorkbooks } from './review-generator';

function usage(): string {
  return [
    'Usage:',
    '  npm run migration:excel:template -- --output=PATH',
    '  npm run migration:excel:example -- --output=PATH',
    '  npm run migration:excel:current -- --output=PATH',
    '  npm run migration:excel:validate -- --file=PATH',
    '  npm run migration:excel:dry-run -- --file=PATH [--output=PATH]',
    '  npm run migration:excel:execute -- --file=PATH [--rollback-only=true]',
    '  npm run migration:excel:reconcile -- --file=PATH',
    '  npm run migration:excel:split-review -- --file=PATH --ready=PATH --pending=PATH',
  ].join('\n');
}

function argument(name: string): string | null {
  const prefix = `--${name}=`;
  const value = process.argv.find((item) => item.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function defaultOutput(name: string): string {
  const directory = argument('output') || path.resolve(process.cwd(), '../../.migration-output');
  return path.extname(directory) ? directory : path.resolve(directory, name);
}

async function writeDryRunReport(
  outputPath: string,
  plan: MigrationPlanItem[],
  checksum: string,
  validationIssues: ValidationIssue[],
) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ width: 24 }, { width: 18 }, { width: 60 }];
  summary.addRow(['Item', 'Count', 'Details']);
  const counts = summarizePlan(plan);
  for (const [action, count] of Object.entries(counts)) summary.addRow([action, count, '']);
  summary.addRow(['Workbook checksum', checksum, '']);
  summary.addRow(['Schema version', MIGRATION_SCHEMA_VERSION, '']);
  summary.views = [{ state: 'frozen', ySplit: 1 }];

  const groups: Record<string, MigrationPlanItem[]> = {
    'Ready Inserts': plan.filter(
      (item) => item.action === 'INSERT' && item.validationStatus === 'READY',
    ),
    'Ready Updates': plan.filter(
      (item) => item.action === 'UPDATE' && item.validationStatus === 'READY',
    ),
    'Existing Matches': plan.filter(
      (item) => item.action === 'MATCHED' || item.action === 'SKIPPED',
    ),
    'Skipped Records': plan.filter((item) => item.action === 'SKIPPED'),
    'Blocked Records': plan.filter((item) => item.action === 'BLOCKED'),
  };
  for (const [name, items] of Object.entries(groups)) {
    const sheet = workbook.addWorksheet(name);
    sheet.columns = [
      { width: 24 },
      { width: 12 },
      { width: 24 },
      { width: 24 },
      { width: 16 },
      { width: 16 },
      { width: 18 },
      { width: 60 },
    ];
    sheet.addRow([
      'Source sheet',
      'Source row',
      'Business identifier',
      'Entity type',
      'Proposed action',
      'Existing ID',
      'Validation',
      'Blocking reason',
    ]);
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    for (const item of items) {
      sheet.addRow([
        item.sheet,
        item.sourceRow,
        item.businessReference,
        item.entityType,
        item.action,
        item.existingId ?? '',
        item.validationStatus,
        item.reason ?? '',
      ]);
    }
  }
  const validationSheet = workbook.getWorksheet('Blocked Records');
  if (validationSheet) {
    validationSheet.addRow([]);
    validationSheet.addRow(['Validation issue', 'Source sheet', 'Source row', 'Field', 'Message']);
    for (const issue of validationIssues) {
      validationSheet.addRow(['BLOCKED', issue.sheet, issue.row, issue.field ?? '', issue.message]);
    }
  }
  await workbook.xlsx.writeFile(outputPath);
  return outputPath;
}

async function main() {
  const mode = process.argv[2];
  if (!mode || ['--help', '-h', 'help'].includes(mode)) {
    console.log(usage());
    return;
  }
  if (mode === 'template') {
    const output = argument('output');
    if (!output) throw new Error('Missing --output=PATH');
    await generateTemplate(output, false);
    console.log(JSON.stringify({ mode, output }));
    return;
  }
  if (mode === 'example') {
    const output = argument('output');
    if (!output) throw new Error('Missing --output=PATH');
    await generateTemplate(output, true);
    console.log(JSON.stringify({ mode, output }));
    return;
  }
  if (mode === 'current') {
    const output = argument('output');
    if (!output) throw new Error('Missing --output=PATH');
    await generateCurrentWorkbook(output);
    console.log(JSON.stringify({ mode, output }));
    return;
  }
  if (mode === 'split-review') {
    const file = argument('file');
    const ready = argument('ready');
    const pending = argument('pending');
    if (!file || !ready || !pending)
      throw new Error('Missing --file=PATH --ready=PATH --pending=PATH');
    if (!fs.existsSync(file)) throw new Error(`Workbook file not found: ${file}`);
    const issues = await validateWorkbook(file);
    const result = await generateReadyAndPendingWorkbooks(file, ready, pending, issues);
    console.log(JSON.stringify({ mode, issueCount: issues.length, ...result }));
    return;
  }
  const file = argument('file');
  if (!file) throw new Error('Missing required --file=PATH');
  if (!fs.existsSync(file)) throw new Error(`Workbook file not found: ${file}`);

  if (mode === 'validate') {
    const issues = await validateWorkbook(file);
    console.log(
      JSON.stringify({ mode, file, valid: issues.length === 0, issueCount: issues.length, issues }),
    );
    return;
  }
  if (!['dry-run', 'execute', 'reconcile'].includes(mode))
    throw new Error(`Unknown mode '${mode}'.\n${usage()}`);
  if (env.DB_DATABASE !== 'hardware_store_v2')
    throw new Error('Refusing operation: effective database must be hardware_store_v2');
  const issues = await validateWorkbook(file);
  if (issues.length && mode === 'execute') {
    console.log(JSON.stringify({ mode, valid: false, issueCount: issues.length, issues }));
    process.exitCode = 2;
    return;
  }
  const workbook = await readMigrationWorkbook(file);
  if (mode === 'execute') {
    const plan = await buildMigrationPlan(workbook);
    const rollbackOnly = argument('rollback-only') === 'true';
    const result = await executeMigration(workbook, plan, { rollbackOnly });
    console.log(
      JSON.stringify({
        mode,
        batchId: result.batchId,
        batchUuid: result.batchUuid,
        ...summarizePlan(plan),
        executed: result.executed,
        skipped: result.skipped,
        blocked: result.blocked,
        rolledBack: result.rolledBack,
      }),
    );
    return;
  }
  const plan = await buildMigrationPlan(workbook);
  if (mode === 'dry-run') {
    const output = defaultOutput('Migration_Dry_Run.xlsx');
    const report = await writeDryRunReport(output, plan, workbook.checksum, issues);
    console.log(
      JSON.stringify({
        mode,
        report,
        summary: summarizePlan(plan),
        checksum: workbook.checksum,
        issueCount: issues.length,
      }),
    );
    return;
  }
  const [employeeCount] = await sequelize.query('SELECT COUNT(*) AS count FROM employees');
  const [assetCount] = await sequelize.query('SELECT COUNT(*) AS count FROM assets');
  const [assignmentCount] = await sequelize.query(
    'SELECT COUNT(*) AS count FROM asset_assignments',
  );
  console.log(
    JSON.stringify({
      mode,
      summary: summarizePlan(plan),
      database: {
        employees: (employeeCount as any[])[0].count,
        assets: (assetCount as any[])[0].count,
        assignments: (assignmentCount as any[])[0].count,
      },
    }),
  );
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Migration CLI failed');
  process.exitCode = 1;
});
