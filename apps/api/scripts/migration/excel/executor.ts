import { randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import { env } from '../../../Config/env';
import { sequelize } from '../../../Config/database';
import type { MigrationPlanItem, MigrationWorkbook } from './types';
import { createHashPassword } from '../../../Utils/helpers';

async function getSuperAdminId(): Promise<number> {
  const [rows] = await sequelize.query(
    `SELECT u.id
     FROM users u
     JOIN roles r ON r.id=u.role_id
     WHERE r.type='super_admin' AND u.status=1
     LIMIT 2`,
  );
  if ((rows as any[]).length !== 1) throw new Error('Exactly one active Super Admin could not be resolved.');
  return Number((rows as any[])[0].id);
}

export async function executeMigration(
  workbook: MigrationWorkbook,
  plan: MigrationPlanItem[],
): Promise<{ batchId: number; batchUuid: string; executed: number; skipped: number; blocked: number }> {
  if (env.DB_DATABASE !== 'hardware_store_v2')
    throw new Error('Refusing execution: effective database must be hardware_store_v2');
  const superAdminId = await getSuperAdminId();
  const batchUuid = randomUUID();
  let batchId = 0;
  let executed = 0;
  let skipped = 0;
  let blocked = 0;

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
      if ((rows as any[]).length !== 1) {
        blocked += 1;
        continue;
      }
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

    for (const item of plan) {
      if (item.validationStatus === 'BLOCKED') {
        blocked += 1;
        continue;
      }
      if (item.action === 'MATCHED' || item.action === 'SKIPPED') {
        skipped += 1;
        continue;
      }
      if (item.action !== 'INSERT' && item.action !== 'UPDATE') continue;

      if (item.entityType === 'employee_login') {
        const record = item.normalizedRecord;
        const employeeCode = String(record.employee_code);
        const email = String(record.email).toLowerCase();
        const action = String(record.login_action).toLowerCase();
        const [employees] = await sequelize.query(
          'SELECT id,first_name,last_name FROM employees WHERE employee_code=? AND status<>2 LIMIT 2',
          { replacements: [employeeCode], transaction },
        );
        if ((employees as any[]).length !== 1) continue;
        const employee = (employees as any[])[0];
        const [existingUsers] = await sequelize.query(
          'SELECT id,status FROM users WHERE email=? LIMIT 2',
          { replacements: [email], transaction },
        );
        if ((existingUsers as any[]).length > 1) continue;

        if (action === 'link' && (existingUsers as any[]).length === 1) {
          await sequelize.query(
            'UPDATE employees SET user_id=?,updated_by=?,updatedAt=NOW() WHERE id=?',
            {
              replacements: [Number((existingUsers as any[])[0].id), superAdminId, Number(employee.id)],
              transaction,
            },
          );
          executed += 1;
        } else if (action === 'create' && (existingUsers as any[]).length === 0) {
          const [roles] = await sequelize.query(
            "SELECT id FROM roles WHERE type='employee' AND status=1 LIMIT 2",
            { transaction },
          );
          if ((roles as any[]).length !== 1) throw new Error('Employee role could not be resolved uniquely.');
          const randomPassword = crypto.randomBytes(32).toString('base64url');
          const [result] = await sequelize.query(
            `INSERT INTO users
             (role_id,first_name,last_name,email,password,status,created_by,createdAt,updatedAt)
             VALUES (?,?,?,?,?,?,1,?,NOW(),NOW())`,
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
          const userId = Number((result as any).insertId);
          await sequelize.query(
            'UPDATE employees SET user_id=?,updated_by=?,updatedAt=NOW() WHERE id=?',
            { replacements: [userId, superAdminId, Number(employee.id)], transaction },
          );
          executed += 1;
        } else if (action === 'disable' && (existingUsers as any[]).length === 1) {
          await sequelize.query(
            'UPDATE users SET status=2,updated_by=?,updatedAt=NOW() WHERE id=?',
            { replacements: [superAdminId, Number((existingUsers as any[])[0].id)], transaction },
          );
          await sequelize.query(
            'DELETE FROM user_tokens WHERE user_id=?',
            { replacements: [Number((existingUsers as any[])[0].id)], transaction },
          );
          executed += 1;
        }
        await sequelize.query(
          `INSERT IGNORE INTO migration_records
           (batch_id,source_sheet,source_row,entity_type,source_key,target_table,target_id,outcome,normalized_record,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,'users',NULL,'created',?,1,?,NOW(),NOW())`,
          {
            replacements: [
              batchId,
              item.sheet,
              item.sourceRow,
              'employee_login',
              item.businessReference,
              JSON.stringify({ ...record, password: '[not stored]' }),
              superAdminId,
            ],
            transaction,
          },
        );
      }

      if (['departments', 'designations', 'locations', 'asset_categories'].includes(item.entityType)) {
        const table = item.entityType;
        const record = item.normalizedRecord;
        const name =
          String(
            record.department_name ??
            record.designation_name ??
            record.location_name ??
            record.category_name ??
            '',
          );
        if (!name) continue;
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
              Number((result as any).insertId),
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
          'SELECT id FROM employees WHERE employee_code=? LIMIT 1',
          { replacements: [String(record.employee_code)], transaction },
        );
        if ((existing as any[]).length) continue;
        const statusMap: Record<string, number> = { active: 1, notice: 2, resigned: 3, exited: 4 };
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
              statusMap[String(record.employment_status || 'active').toLowerCase()] ?? 1,
              superAdminId,
            ],
            transaction,
          },
        );
        const targetId = Number((result as any).insertId);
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
        if ((existing as any[]).length) continue;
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
           (asset_tag,brand,model,serial_no,purchase_date,warranty_end,condition,asset_status,specs,notes,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
          {
            replacements: [
              String(record.asset_tag),
              record.brand ? String(record.brand) : null,
              record.model ? String(record.model) : null,
              record.serial_number ? String(record.serial_number) : null,
              record.purchase_date ? String(record.purchase_date) : null,
              record.warranty_expiry ? String(record.warranty_expiry) : null,
              record.condition ? String(record.condition) : 'good',
              statusMap[String(record.asset_status || 'available').toLowerCase()] ?? 1,
              record.specifications ? JSON.stringify({ specifications: record.specifications }) : null,
              record.remarks ? String(record.remarks) : null,
              superAdminId,
            ],
            transaction,
          },
        );
        const targetId = Number((result as any).insertId);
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
          { replacements: [String(item.normalizedRecord.asset_tag)], transaction },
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
        const [assets] = await sequelize.query(
          'SELECT id FROM assets WHERE asset_tag=? LIMIT 2',
          { replacements: [String(record.asset_tag)], transaction },
        );
        if ((employees as any[]).length !== 1 || (assets as any[]).length !== 1) continue;
        if (!record.assigned_date) continue;
        const assignedAt = new Date(`${String(record.assigned_date)}T00:00:00Z`);
        await sequelize.query(
          `INSERT INTO asset_assignments
           (asset_id,employee_id,assigned_at,assigned_by,due_return_date,returned_at,return_notes,note,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,1,?,NOW(),NOW())`,
          {
            replacements: [
              (assets as any[])[0].id,
              (employees as any[])[0].id,
              assignedAt,
              superAdminId,
              record.returned_date ? String(record.returned_date) : null,
              record.returned_date ? new Date(`${String(record.returned_date)}T00:00:00Z`) : null,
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
        executed += 1;
      }

      if (item.entityType === 'stock_movement') {
        const record = item.normalizedRecord;
        const [resources] = await sequelize.query(
          'SELECT id FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2',
          { replacements: [String(record.resource_code)], transaction },
        );
        if ((resources as any[]).length !== 1) continue;
        const resourceId = Number((resources as any[])[0].id);
        const quantity = Number(record.quantity);
        await sequelize.query(
          `INSERT INTO quantity_stock_movements
           (resource_id,movement_type,quantity,source_sheet,source_row,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,?,1,?,NOW(),NOW())`,
          {
            replacements: [
              resourceId,
              String(record.movement_type),
              quantity,
              item.sheet,
              item.sourceRow,
              superAdminId,
            ],
            transaction,
          },
        );
        if (String(record.movement_type) === 'opening') {
          await sequelize.query(
            'UPDATE quantity_resource_items SET total_quantity=?,available_quantity=?,updated_by=?,updatedAt=NOW() WHERE id=?',
            {
              replacements: [quantity, quantity, superAdminId, resourceId],
              transaction,
            },
          );
        }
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
          'SELECT id,available_quantity,assigned_quantity FROM quantity_resource_items WHERE code=? AND status<>2 LIMIT 2',
          { replacements: [String(record.resource_code)], transaction },
        );
        if ((employees as any[]).length !== 1 || (resources as any[]).length !== 1) continue;
        const quantity = Number(record.quantity);
        const resource = (resources as any[])[0];
        if (!Number.isSafeInteger(quantity) || quantity < 1 || Number(resource.available_quantity) < quantity) continue;
        await sequelize.query(
          `INSERT INTO quantity_resource_allocations
           (resource_id,employee_id,quantity,assigned_at,returned_quantity,returned_at,return_condition,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,0,?,?,?,1,?,NOW(),NOW())`,
          {
            replacements: [
              Number(resource.id),
              Number((employees as any[])[0].id),
              quantity,
              new Date(`${String(record.assigned_date)}T00:00:00Z`),
              record.returned_date ? new Date(`${String(record.returned_date)}T00:00:00Z`) : null,
              record.return_condition ? String(record.return_condition) : null,
              superAdminId,
            ],
            transaction,
          },
        );
        await sequelize.query(
          'UPDATE quantity_resource_items SET available_quantity=?,assigned_quantity=?,updated_by=?,updatedAt=NOW() WHERE id=?',
          {
            replacements: [
              Number(resource.available_quantity) - quantity,
              Number(resource.assigned_quantity) + quantity,
              superAdminId,
              Number(resource.id),
            ],
            transaction,
          },
        );
        await sequelize.query(
          `INSERT INTO quantity_stock_movements
           (resource_id,movement_type,quantity,employee_id,source_sheet,source_row,status,created_by,createdAt,updatedAt)
           VALUES (?, 'allocate', ?, ?, ?, ?, 1, ?, NOW(), NOW())`,
          {
            replacements: [
              Number(resource.id),
              quantity,
              Number((employees as any[])[0].id),
              item.sheet,
              item.sourceRow,
              superAdminId,
            ],
            transaction,
          },
        );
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
        if ((existing as any[]).length) continue;
        const [result] = await sequelize.query(
          `INSERT INTO quantity_resource_items
           (name,code,specs,total_quantity,available_quantity,assigned_quantity,damaged_quantity,lost_quantity,status,created_by,createdAt,updatedAt)
           VALUES (?,?,?,?,0,0,0,0,1,?,NOW(),NOW())`,
          {
            replacements: [
              String(record.resource_name),
              String(record.resource_code),
              JSON.stringify(record),
              0,
              superAdminId,
            ],
            transaction,
          },
        );
        const targetId = Number((result as any).insertId);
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
        replacements: [
          JSON.stringify({ executed, skipped, blocked }),
          batchId,
        ],
        transaction,
      },
    );
  });

  return { batchId, batchUuid, executed, skipped, blocked };
}
