import { randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Config/database';
import type { MigrationPlanItem, MigrationWorkbook } from './types';
import { createHashPassword } from '../../../Utils/helpers';
import { applyQuantityMovement } from './quantity-stock';
import { orderMigrationPlanForExecution } from './planner';

class RollbackOnlyExecution extends Error {}

function insertedId(result: unknown, entity: string): number {
  const id = Number(result);
  if (!Number.isSafeInteger(id) || id < 1)
    throw new Error(`Created ${entity} did not return a valid database ID.`);
  return id;
}

async function getSuperAdminId(): Promise<number> {
  const [rows] = await sequelize.query(
    `SELECT u.id
     FROM users u
     JOIN roles r ON r.id=u.role_id
     WHERE r.type='super_admin' AND u.status=1
     LIMIT 2`,
  );
  if ((rows as any[]).length !== 1)
    throw new Error('Exactly one active Super Admin could not be resolved.');
  return Number((rows as any[])[0].id);
}

export async function executeMigration(
  workbook: MigrationWorkbook,
  plan: MigrationPlanItem[],
  options: { rollbackOnly?: boolean } = {},
): Promise<{
  batchId: number | null;
  batchUuid: string;
  executed: number;
  skipped: number;
  blocked: number;
  rolledBack: boolean;
}> {
  if (env.DB_DATABASE !== 'hardware_store_v2')
    throw new Error('Refusing execution: effective database must be hardware_store_v2');
  const blockedItems = plan.filter((item) => item.validationStatus === 'BLOCKED');
  if (blockedItems.length)
    throw new Error(
      `Refusing execution: migration plan contains ${blockedItems.length} blocked items.`,
    );
  const superAdminId = await getSuperAdminId();
  const batchUuid = randomUUID();
  let batchId = 0;
  let executed = 0;
  let skipped = 0;
  let blocked = 0;

  let rolledBack = false;
  try {
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `INSERT INTO migration_batches
       (batch_uuid,source_name,source_checksum,mode,batch_status,summary,started_at,status,created_by,createdAt,updatedAt)
       VALUES (?, ?, ?, 'execute', 'running', NULL, NOW(), 1, ?, NOW(), NOW())`,
        {
          replacements: [batchUuid, 'standard-workbook', workbook.checksum, superAdminId],
          transaction,
        },
      );
      const [batchRows] = await sequelize.query(
        'SELECT id FROM migration_batches WHERE batch_uuid=?',
        { replacements: [batchUuid], transaction },
      );
      batchId = Number((batchRows as any[])[0].id);

      const corrections = plan.filter(
        (item) => item.entityType === 'employee_correction' && item.validationStatus === 'READY',
      );
      for (const item of corrections) {
        const existingCode = String(item.normalizedRecord.existing_employee_code);
        const correctedCode = String(item.normalizedRecord.corrected_employee_code);
        const [rows] = await sequelize.query(
          'SELECT id FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
          { replacements: [existingCode], transaction },
        );
        if ((rows as any[]).length !== 1)
          throw new Error(`Employee code correction '${existingCode}' did not resolve uniquely.`);
        const employeeId = Number((rows as any[])[0].id);
        await sequelize.query(
          'UPDATE employees SET employee_code=?,updated_by=?,updatedAt=NOW() WHERE id=?',
          { replacements: [`__MIG_TMP_${employeeId}`, superAdminId, employeeId], transaction },
        );
        await sequelize.query(
          'UPDATE employees SET employee_code=?,updated_by=?,updatedAt=NOW() WHERE id=?',
          { replacements: [correctedCode, superAdminId, employeeId], transaction },
        );
        await sequelize.query(
          `INSERT IGNORE INTO migration_records
         (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,issue,normalized_record,status,created_by,createdAt,updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),NOW())`,
          {
            replacements: [
              batchId,
              item.sheet,
              item.sourceRow,
              'employee_correction',
              item.businessReference,
              'employees',
              employeeId,
              'created',
              null,
              JSON.stringify(item.normalizedRecord),
              1,
              superAdminId,
            ],
            transaction,
          },
        );
        executed += 1;
      }

      for (const item of orderMigrationPlanForExecution(plan)) {
        if (item.validationStatus === 'BLOCKED') {
          blocked += 1;
          continue;
        }
        if (item.action === 'MATCHED' || item.action === 'SKIPPED') {
          skipped += 1;
          continue;
        }
        if (item.action !== 'INSERT' && item.action !== 'UPDATE')
          throw new Error(
            `Unsupported migration action '${item.action}' for '${item.businessReference}'.`,
          );

        if (item.entityType === 'employee_login') {
          const record = item.normalizedRecord;
          const employeeCode = String(record.employee_code);
          const email = String(record.email).toLowerCase();
          const action = String(record.login_action).toLowerCase();
          const [employees] = await sequelize.query(
            'SELECT id,first_name,last_name,user_id FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
            { replacements: [employeeCode], transaction },
          );
          if ((employees as any[]).length !== 1)
            throw new Error(
              `Employee '${employeeCode}' did not resolve uniquely during login provisioning.`,
            );
          const employee = (employees as any[])[0];
          let targetUserId: number | null = null;
          let outcome = 'updated';
          if (action === 'disable') {
            targetUserId = employee.user_id ? Number(employee.user_id) : null;
            if (!targetUserId)
              throw new Error(
                `Resigned employee '${employeeCode}' has no linked account to disable.`,
              );
            const [linkedUsers] = await sequelize.query(
              `SELECT u.id,u.status,r.type role_type
             FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? LIMIT 2`,
              { replacements: [targetUserId], transaction },
            );
            if ((linkedUsers as any[]).length !== 1)
              throw new Error(
                `Linked account for employee '${employeeCode}' did not resolve uniquely.`,
              );
            if (String((linkedUsers as any[])[0].role_type) !== 'employee')
              throw new Error(
                `Linked account for employee '${employeeCode}' is not an Employee account.`,
              );
            if (Number((linkedUsers as any[])[0].status) !== 1)
              throw new Error(`Linked account for employee '${employeeCode}' is not active.`);
            await sequelize.query(
              'UPDATE users SET status=2,updated_by=?,updatedAt=NOW() WHERE id=?',
              { replacements: [superAdminId, targetUserId], transaction },
            );
            await sequelize.query('DELETE FROM user_tokens WHERE user_id=?', {
              replacements: [targetUserId],
              transaction,
            });
          } else {
            if (!email)
              throw new Error(`Employee '${employeeCode}' is missing a verified login email.`);
            const [existingUsers] = await sequelize.query(
              `SELECT u.id,u.status,r.type role_type
             FROM users u JOIN roles r ON r.id=u.role_id WHERE LOWER(u.email)=LOWER(?) LIMIT 2`,
              { replacements: [email], transaction },
            );
            if ((existingUsers as any[]).length > 1)
              throw new Error(
                `Login email for employee '${employeeCode}' does not resolve uniquely.`,
              );
            if (action === 'link' && (existingUsers as any[]).length !== 1)
              throw new Error(
                `Existing account for employee '${employeeCode}' was not found to link.`,
              );
            if ((existingUsers as any[]).length === 1) {
              const existingUser = (existingUsers as any[])[0];
              targetUserId = Number(existingUser.id);
              if (
                String(existingUser.role_type) !== 'employee' ||
                Number(existingUser.status) !== 1
              )
                throw new Error(
                  `Existing account for employee '${employeeCode}' is not an active Employee account.`,
                );
              const [otherEmployees] = await sequelize.query(
                'SELECT id FROM employees WHERE user_id=? AND id<>? AND status<>2 LIMIT 1',
                { replacements: [targetUserId, Number(employee.id)], transaction },
              );
              if ((otherEmployees as any[]).length)
                throw new Error(
                  `Existing account for employee '${employeeCode}' is linked elsewhere.`,
                );
              await sequelize.query(
                'UPDATE employees SET user_id=?,updated_by=?,updatedAt=NOW() WHERE id=?',
                { replacements: [targetUserId, superAdminId, Number(employee.id)], transaction },
              );
            } else if (action === 'create') {
              const [roles] = await sequelize.query(
                "SELECT id FROM roles WHERE type='employee' AND status=1 LIMIT 2",
                { transaction },
              );
              if ((roles as any[]).length !== 1)
                throw new Error('Employee role could not be resolved uniquely.');
              const randomPassword = crypto.randomBytes(32).toString('base64url');
              const [result] = await sequelize.query(
                `INSERT INTO users
             (role_id,first_name,last_name,email,password,status,created_by,createdAt,updatedAt)
             VALUES (?,?,?,?,?,1,?,NOW(),NOW())`,
                {
                  replacements: [
                    Number((roles as any[])[0].id),
                    String(employee.first_name),
                    String(employee.last_name),
                    email,
                    await createHashPassword(randomPassword),
                    superAdminId,
                  ],
                  transaction,
                },
              );
              targetUserId = insertedId(result, 'employee account');
              await sequelize.query(
                'UPDATE employees SET user_id=?,updated_by=?,updatedAt=NOW() WHERE id=?',
                { replacements: [targetUserId, superAdminId, Number(employee.id)], transaction },
              );
              outcome = 'created';
            } else {
              throw new Error(`Unsupported login provisioning action '${action}'.`);
            }
          }
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,'users',?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'employee_login',
                item.businessReference,
                targetUserId,
                outcome,
                JSON.stringify({ ...record, password: '[not stored]' }),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (
          ['departments', 'designations', 'locations', 'asset_categories'].includes(item.entityType)
        ) {
          const table = item.entityType;
          const record = item.normalizedRecord;
          const name = String(
            record.department_name ??
              record.designation_name ??
              record.location_name ??
              record.category_name ??
              '',
          );
          if (!name) throw new Error(`Master record '${item.businessReference}' has no name.`);
          const [result] = await sequelize.query(
            `INSERT INTO ${table} (name,status,created_by,createdAt,updatedAt)
           VALUES (?,1,?,NOW(),NOW())`,
            { replacements: [name, superAdminId], transaction },
          );
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?, 'created', ?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                table,
                item.businessReference,
                table,
                insertedId(result, table),
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'employee') {
          const record = item.normalizedRecord;
          const [existing] = await sequelize.query(
            'SELECT id,employment_status FROM employees WHERE employee_code=? LIMIT 2',
            { replacements: [String(record.employee_code)], transaction },
          );
          const statusMap: Record<string, number> = {
            active: 1,
            notice: 2,
            resigned: 3,
            exited: 4,
          };
          const status = statusMap[String(record.employment_status ?? '').toLowerCase()];
          if ((existing as any[]).length > 1)
            throw new Error(`Employee '${String(record.employee_code)}' is not unique.`);
          if (item.action === 'UPDATE') {
            if ((existing as any[]).length !== 1 || status === undefined)
              throw new Error(
                `Employee '${String(record.employee_code)}' status update did not resolve.`,
              );
            const employeeId = Number((existing as any[])[0].id);
            await sequelize.query(
              'UPDATE employees SET employment_status=?,updated_by=?,updatedAt=NOW() WHERE id=?',
              { replacements: [status, superAdminId, employeeId], transaction },
            );
            await sequelize.query(
              `INSERT IGNORE INTO migration_records
             (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
             VALUES (?,?,?,?,?,'employees',?,'updated',?,1,?,NOW(),NOW())`,
              {
                replacements: [
                  batchId,
                  item.sheet,
                  item.sourceRow,
                  'employee',
                  item.businessReference,
                  employeeId,
                  JSON.stringify(record),
                  superAdminId,
                ],
                transaction,
              },
            );
            executed += 1;
            continue;
          }
          if ((existing as any[]).length === 1) {
            if (
              status !== undefined &&
              Number((existing as any[])[0].employment_status) !== status
            ) {
              await sequelize.query(
                'UPDATE employees SET employment_status=?,updated_by=?,updatedAt=NOW() WHERE id=?',
                {
                  replacements: [status, superAdminId, Number((existing as any[])[0].id)],
                  transaction,
                },
              );
              executed += 1;
            }
            continue;
          }
          const [result] = await sequelize.query(
            `INSERT INTO employees
           (employee_code,first_name,last_name,email,phone,join_date,last_working_date,employment_status,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                String(record.employee_code),
                String(record.first_name),
                String(record.last_name),
                String(record.email),
                record.phone ? String(record.phone) : null,
                record.joining_date ? String(record.joining_date) : null,
                record.exit_date ? String(record.exit_date) : null,
                status ?? statusMap.active,
                superAdminId,
              ],
              transaction,
            },
          );
          const targetId = insertedId(result, 'employee');
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?, 'created', ?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'employee',
                item.businessReference,
                'employees',
                targetId,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'asset') {
          const record = item.normalizedRecord;
          const [existing] = await sequelize.query(
            'SELECT id FROM assets WHERE asset_tag=? LIMIT 1',
            { replacements: [String(record.asset_tag)], transaction },
          );
          if ((existing as any[]).length)
            throw new Error(`Asset '${String(record.asset_tag)}' already exists.`);
          const categoryName = String(record.category ?? '').trim();
          const locationName = String(record.location ?? '').trim();
          const [categories] = categoryName
            ? await sequelize.query(
                'SELECT id FROM asset_categories WHERE name=? AND status=1 LIMIT 2',
                { replacements: [categoryName], transaction },
              )
            : [[]];
          const [locations] = locationName
            ? await sequelize.query('SELECT id FROM locations WHERE name=? AND status=1 LIMIT 2', {
                replacements: [locationName],
                transaction,
              })
            : [[]];
          if (categoryName && (categories as any[]).length !== 1)
            throw new Error(`Asset category '${categoryName}' did not resolve uniquely.`);
          if (locationName && (locations as any[]).length !== 1)
            throw new Error(`Asset location '${locationName}' did not resolve uniquely.`);
          const statusMap: Record<string, number> = {
            available: 1,
            assigned: 2,
            pending_return: 3,
            in_repair: 4,
            retired: 5,
            lost: 6,
          };
          const [result] = await sequelize.query(
            `INSERT INTO assets
             (asset_tag,category_id,location_id,brand,model,serial_no,purchase_date,warranty_end,\`condition\`,asset_status,specs,notes,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                String(record.asset_tag),
                categoryName ? Number((categories as any[])[0].id) : null,
                locationName ? Number((locations as any[])[0].id) : null,
                record.brand ? String(record.brand) : null,
                record.model ? String(record.model) : null,
                record.serial_number ? String(record.serial_number) : null,
                record.purchase_date ? String(record.purchase_date) : null,
                record.warranty_expiry ? String(record.warranty_expiry) : null,
                record.condition ? String(record.condition) : 'good',
                statusMap[String(record.asset_status || 'available').toLowerCase()] ?? 1,
                record.specifications
                  ? JSON.stringify({ specifications: record.specifications })
                  : null,
                record.remarks ? String(record.remarks) : null,
                superAdminId,
              ],
              transaction,
            },
          );
          const targetId = insertedId(result, 'asset');
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?, 'created', ?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'asset',
                item.businessReference,
                'assets',
                targetId,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'asset_alias') {
          const [assets] = await sequelize.query(
            'SELECT id FROM assets WHERE asset_tag=? LIMIT 2',
            {
              replacements: [String(item.normalizedRecord.asset_tag)],
              transaction,
            },
          );
          if ((assets as any[]).length !== 1) continue;
          const normalizedAlias = String(item.normalizedRecord.legacy_asset_tag)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '');
          await sequelize.query(
            `INSERT IGNORE INTO legacy_asset_aliases
           (asset_id,alias,normalized_alias,source_sheet,source_row,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                (assets as any[])[0].id,
                String(item.normalizedRecord.legacy_asset_tag),
                normalizedAlias,
                item.sheet,
                item.sourceRow,
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'assignment') {
          const record = item.normalizedRecord;
          const [employees] = await sequelize.query(
            'SELECT id FROM employees WHERE employee_code=? LIMIT 2',
            { replacements: [String(record.employee_code)], transaction },
          );
          let [assets] = await sequelize.query('SELECT id FROM assets WHERE asset_tag=? LIMIT 2', {
            replacements: [String(record.asset_tag)],
            transaction,
          });
          if (!(assets as any[]).length) {
            const normalizedAlias = String(record.asset_tag)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '');
            const [aliases] = await sequelize.query(
              'SELECT asset_id FROM legacy_asset_aliases WHERE normalized_alias=? AND status=1 LIMIT 2',
              { replacements: [normalizedAlias], transaction },
            );
            assets =
              (aliases as any[]).length === 1
                ? [{ id: Number((aliases as any[])[0].asset_id) }]
                : aliases;
          }
          if ((employees as any[]).length !== 1 || (assets as any[]).length !== 1)
            throw new Error(
              `Assignment '${item.businessReference}' employee or asset did not resolve uniquely.`,
            );
          if (!record.assigned_date)
            throw new Error(`Assignment '${item.businessReference}' is missing assigned_date.`);
          const assignmentStatus = String(record.assignment_status).toLowerCase();
          if (assignmentStatus === 'returned' && !record.returned_date)
            throw new Error(
              `Historical assignment '${item.businessReference}' is missing returned_date.`,
            );
          const assignedAt = new Date(`${String(record.assigned_date)}T00:00:00Z`);
          const returnedAt = record.returned_date
            ? new Date(`${String(record.returned_date)}T00:00:00Z`)
            : null;
          const [assignmentResult] = await sequelize.query(
            `INSERT INTO asset_assignments
           (asset_id,employee_id,assigned_at,assigned_by,due_return_date,returned_at,return_notes,note,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                (assets as any[])[0].id,
                (employees as any[])[0].id,
                assignedAt,
                superAdminId,
                null,
                returnedAt,
                record.remarks ? String(record.remarks) : null,
                record.remarks ? String(record.remarks) : null,
                superAdminId,
              ],
              transaction,
            },
          );
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,'asset_assignments',NULL,'created',?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'assignment',
                item.businessReference,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          const assignmentId = insertedId(assignmentResult, 'asset assignment');
          await sequelize.query(
            `UPDATE migration_records SET target_id=?,updatedAt=NOW()
             WHERE batch_id=? AND entity_type='assignment' AND source_key=?`,
            { replacements: [assignmentId, batchId, item.businessReference], transaction },
          );
          if (assignmentStatus === 'active') {
            await sequelize.query(
              'UPDATE assets SET asset_status=2,updated_by=?,updatedAt=NOW() WHERE id=?',
              { replacements: [superAdminId, Number((assets as any[])[0].id)], transaction },
            );
          } else {
            const [openAssignments] = await sequelize.query(
              'SELECT COUNT(*) AS count FROM asset_assignments WHERE asset_id=? AND returned_at IS NULL AND status=1',
              { replacements: [Number((assets as any[])[0].id)], transaction },
            );
            const returnStatusMap: Record<string, number> = {
              available: 1,
              in_repair: 4,
              retired: 5,
              lost: 6,
            };
            if (Number((openAssignments as any[])[0].count) === 0) {
              const returnStatus =
                returnStatusMap[String(record.return_asset_status ?? '').toLowerCase()] ?? 1;
              await sequelize.query(
                'UPDATE assets SET asset_status=?,updated_by=?,updatedAt=NOW() WHERE id=?',
                {
                  replacements: [returnStatus, superAdminId, Number((assets as any[])[0].id)],
                  transaction,
                },
              );
            }
          }
          executed += 1;
        }

        if (item.entityType === 'stock_movement') {
          const record = item.normalizedRecord;
          const [resources] = await sequelize.query(
            `SELECT id,total_quantity,available_quantity,assigned_quantity,damaged_quantity,lost_quantity
           FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2`,
            { replacements: [String(record.resource_code)], transaction },
          );
          if ((resources as any[]).length !== 1)
            throw new Error(
              `Quantity resource '${String(record.resource_code)}' did not resolve uniquely.`,
            );
          const resource = (resources as any[])[0];
          const resourceId = Number(resource.id);
          const quantity = Number(record.quantity);
          const movementType = String(record.movement_type).toLowerCase();
          const condition = String(record.condition ?? '').toLowerCase();
          const balance = applyQuantityMovement(
            {
              totalQuantity: Number(resource.total_quantity),
              availableQuantity: Number(resource.available_quantity),
              assignedQuantity: Number(resource.assigned_quantity),
              damagedQuantity: Number(resource.damaged_quantity),
              lostQuantity: Number(resource.lost_quantity),
            },
            movementType,
            quantity,
            condition,
            item.businessReference,
          );
          await sequelize.query(
            `INSERT INTO quantity_stock_movements
           (resource_id,movement_type,quantity,source_sheet,source_row,note,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                resourceId,
                movementType,
                quantity,
                item.sheet,
                item.sourceRow,
                [condition, String(record.remarks ?? '')].filter(Boolean).join('; ') || null,
                superAdminId,
              ],
              transaction,
            },
          );
          await sequelize.query(
            `UPDATE quantity_resource_items
           SET total_quantity=?,available_quantity=?,assigned_quantity=?,damaged_quantity=?,lost_quantity=?,
               updated_by=?,updatedAt=NOW()
           WHERE id=?`,
            {
              replacements: [
                balance.totalQuantity,
                balance.availableQuantity,
                balance.assignedQuantity,
                balance.damagedQuantity,
                balance.lostQuantity,
                superAdminId,
                resourceId,
              ],
              transaction,
            },
          );
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,'quantity_stock_movements',NULL,'created',?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'stock_movement',
                item.businessReference,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'quantity_allocation') {
          const record = item.normalizedRecord;
          const [employees] = await sequelize.query(
            'SELECT id FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
            { replacements: [String(record.employee_code)], transaction },
          );
          const [resources] = await sequelize.query(
            'SELECT id,available_quantity,assigned_quantity,damaged_quantity FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2',
            { replacements: [String(record.resource_code)], transaction },
          );
          if ((employees as any[]).length !== 1 || (resources as any[]).length !== 1)
            throw new Error(
              `Quantity allocation '${item.businessReference}' employee or resource did not resolve uniquely.`,
            );
          const quantity = Number(record.quantity);
          const returnedQuantity = Number(record.returned_quantity ?? 0);
          const resource = (resources as any[])[0];
          if (
            !Number.isSafeInteger(quantity) ||
            quantity < 1 ||
            !Number.isSafeInteger(returnedQuantity) ||
            returnedQuantity < 0 ||
            returnedQuantity > quantity ||
            Number(resource.available_quantity) < quantity
          )
            throw new Error(
              `Quantity allocation '${item.businessReference}' has an invalid stock balance.`,
            );
          const assignedDate = new Date(`${String(record.assigned_date)}T00:00:00Z`);
          const returnedDate = record.returned_date
            ? new Date(`${String(record.returned_date)}T00:00:00Z`)
            : null;
          const returnCondition = String(record.return_condition ?? '').toLowerCase();
          if (
            returnedQuantity > 0 &&
            (!returnedDate ||
              Number.isNaN(returnedDate.valueOf()) ||
              !['new', 'good', 'fair', 'poor'].includes(returnCondition))
          )
            throw new Error(
              `Quantity allocation '${item.businessReference}' has incomplete return details.`,
            );
          if (returnedDate && returnedDate < assignedDate)
            throw new Error(
              `Quantity allocation '${item.businessReference}' has a return date before assignment.`,
            );
          const availableReturn =
            returnedQuantity > 0 && returnCondition !== 'poor' ? returnedQuantity : 0;
          const availableQuantity =
            Number(resource.available_quantity) - quantity + availableReturn;
          const assignedQuantity = Number(resource.assigned_quantity) + quantity - returnedQuantity;
          const damagedQuantity =
            Number(resource.damaged_quantity) +
            (returnedQuantity > 0 && returnCondition === 'poor' ? returnedQuantity : 0);
          await sequelize.query(
            `INSERT INTO quantity_resource_allocations
           (resource_id,employee_id,quantity,assigned_at,returned_quantity,returned_at,return_condition,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
            {
              replacements: [
                Number(resource.id),
                Number((employees as any[])[0].id),
                quantity,
                assignedDate,
                returnedQuantity,
                returnedDate,
                returnedQuantity ? returnCondition : null,
                superAdminId,
              ],
              transaction,
            },
          );
          await sequelize.query(
            'UPDATE quantity_resource_items SET available_quantity=?,assigned_quantity=?,damaged_quantity=?,updated_by=?,updatedAt=NOW() WHERE id=?',
            {
              replacements: [
                availableQuantity,
                assignedQuantity,
                damagedQuantity,
                superAdminId,
                Number(resource.id),
              ],
              transaction,
            },
          );
          if (quantity > returnedQuantity) {
            await sequelize.query(
              `INSERT INTO quantity_stock_movements
             (resource_id,movement_type,quantity,employee_id,source_sheet,source_row,status,created_by,createdAt,updatedAt)
             VALUES (?, 'allocate', ?, ?, ?, ?, 1, ?, NOW(), NOW())`,
              {
                replacements: [
                  Number(resource.id),
                  quantity - returnedQuantity,
                  Number((employees as any[])[0].id),
                  item.sheet,
                  item.sourceRow,
                  superAdminId,
                ],
                transaction,
              },
            );
          }
          if (returnedQuantity > 0) {
            await sequelize.query(
              `INSERT INTO quantity_stock_movements
             (resource_id,movement_type,quantity,employee_id,source_sheet,source_row,note,status,created_by,createdAt,updatedAt)
             VALUES (?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
              {
                replacements: [
                  Number(resource.id),
                  returnedQuantity === quantity ? 'full_return' : 'partial_return',
                  returnedQuantity,
                  Number((employees as any[])[0].id),
                  item.sheet,
                  item.sourceRow,
                  returnCondition,
                  superAdminId,
                ],
                transaction,
              },
            );
          }
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,'quantity_resource_allocations',NULL,'created',?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'quantity_allocation',
                item.businessReference,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }

        if (item.entityType === 'quantity') {
          const record = item.normalizedRecord;
          const [existing] = await sequelize.query(
            'SELECT id FROM quantity_resource_items WHERE code=? LIMIT 1',
            { replacements: [String(record.resource_code)], transaction },
          );
          if ((existing as any[]).length)
            throw new Error(`Quantity resource '${String(record.resource_code)}' already exists.`);
          const categoryName = String(record.category ?? '').trim();
          const locationName = String(record.location ?? '').trim();
          const [categories] = categoryName
            ? await sequelize.query(
                'SELECT id FROM asset_categories WHERE name=? AND status=1 LIMIT 2',
                { replacements: [categoryName], transaction },
              )
            : [[]];
          const [locations] = locationName
            ? await sequelize.query('SELECT id FROM locations WHERE name=? AND status=1 LIMIT 2', {
                replacements: [locationName],
                transaction,
              })
            : [[]];
          if (categoryName && (categories as any[]).length !== 1)
            throw new Error(
              `Quantity resource category '${categoryName}' did not resolve uniquely.`,
            );
          if (locationName && (locations as any[]).length !== 1)
            throw new Error(
              `Quantity resource location '${locationName}' did not resolve uniquely.`,
            );
          const [result] = await sequelize.query(
            `INSERT INTO quantity_resource_items
           (name,code,category_id,location_id,specs,total_quantity,available_quantity,assigned_quantity,damaged_quantity,lost_quantity,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,0,0,0,0,0,1,?,NOW(),NOW())`,
            {
              replacements: [
                String(record.resource_name),
                String(record.resource_code),
                categoryName ? Number((categories as any[])[0].id) : null,
                locationName ? Number((locations as any[])[0].id) : null,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          const targetId = insertedId(result, 'quantity resource');
          await sequelize.query(
            `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?, 'created', ?,1,?,NOW(),NOW())`,
            {
              replacements: [
                batchId,
                item.sheet,
                item.sourceRow,
                'quantity',
                item.businessReference,
                'quantity_resource_items',
                targetId,
                JSON.stringify(record),
                superAdminId,
              ],
              transaction,
            },
          );
          executed += 1;
        }
      }

      await sequelize.query(
        `UPDATE migration_batches
         SET batch_status='completed',summary=?,finished_at=NOW(),updatedAt=NOW()
         WHERE id=?`,
        {
          replacements: [JSON.stringify({ executed, skipped, blocked }), batchId],
          transaction,
        },
      );
      if (options.rollbackOnly) throw new RollbackOnlyExecution();
    });
  } catch (error) {
    if (!(error instanceof RollbackOnlyExecution)) throw error;
    rolledBack = true;
  }

  return {
    batchId: rolledBack ? null : batchId,
    batchUuid,
    executed,
    skipped,
    blocked,
    rolledBack,
  };
}
