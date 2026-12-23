'use strict';

const baseColumns = (Sequelize) => ({
  id: {
    allowNull: false,
    autoIncrement: true,
    primaryKey: true,
    type: Sequelize.BIGINT.UNSIGNED,
  },
  status: {
    allowNull: false,
    defaultValue: 1,
    type: Sequelize.TINYINT.UNSIGNED,
  },
  created_by: { allowNull: true, type: Sequelize.BIGINT.UNSIGNED },
  updated_by: { allowNull: true, type: Sequelize.BIGINT.UNSIGNED },
  createdAt: {
    allowNull: false,
    type: Sequelize.DATE,
    defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
  },
  updatedAt: {
    allowNull: false,
    type: Sequelize.DATE,
    defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'),
  },
});

const reference = (table, allowNull = false) => ({
  allowNull,
  type: require('sequelize').BIGINT.UNSIGNED,
  references: { model: table, key: 'id' },
  onUpdate: 'CASCADE',
  onDelete: 'RESTRICT',
});

module.exports = {
  async up(queryInterface, Sequelize) {
    const base = baseColumns(Sequelize);
    await queryInterface.createTable('migration_batches', {
      ...base,
      batch_uuid: { allowNull: false, type: Sequelize.STRING(36), unique: true },
      source_name: { allowNull: false, type: Sequelize.STRING(255) },
      source_checksum: { allowNull: false, type: Sequelize.STRING(64) },
      mode: { allowNull: false, type: Sequelize.ENUM('dry_run', 'execute', 'reconcile') },
      batch_status: {
        allowNull: false,
        type: Sequelize.ENUM('running', 'completed', 'failed', 'rolled_back'),
      },
      summary: { allowNull: true, type: Sequelize.JSON },
      started_at: { allowNull: false, type: Sequelize.DATE },
      finished_at: { allowNull: true, type: Sequelize.DATE },
    });
    await queryInterface.createTable('migration_records', {
      ...base,
      batch_id: reference('migration_batches'),
      source_sheet: { allowNull: false, type: Sequelize.STRING(100) },
      source_row: { allowNull: false, type: Sequelize.INTEGER.UNSIGNED },
      source_group: { allowNull: true, type: Sequelize.INTEGER.UNSIGNED },
      entity_type: { allowNull: false, type: Sequelize.STRING(40) },
      source_key: { allowNull: false, type: Sequelize.STRING(255) },
      target_table: { allowNull: true, type: Sequelize.STRING(100) },
      target_id: { allowNull: true, type: Sequelize.BIGINT.UNSIGNED },
      outcome: {
        allowNull: false,
        type: Sequelize.ENUM('matched', 'created', 'excluded', 'blocked', 'error'),
      },
      issue: { allowNull: true, type: Sequelize.TEXT },
      normalized_record: { allowNull: true, type: Sequelize.JSON },
    });
    await queryInterface.addConstraint('migration_records', {
      fields: ['batch_id', 'entity_type', 'source_key'],
      type: 'unique',
      name: 'migration_records_batch_source_unique',
    });
    await queryInterface.createTable('legacy_asset_aliases', {
      ...base,
      asset_id: reference('assets'),
      alias: { allowNull: false, type: Sequelize.STRING(255) },
      normalized_alias: { allowNull: false, type: Sequelize.STRING(255), unique: true },
      source_sheet: { allowNull: true, type: Sequelize.STRING(100) },
      source_row: { allowNull: true, type: Sequelize.INTEGER.UNSIGNED },
    });
    await queryInterface.createTable('quantity_resource_items', {
      ...base,
      category_id: reference('asset_categories'),
      location_id: reference('locations', true),
      name: { allowNull: false, type: Sequelize.STRING(255) },
      code: { allowNull: false, type: Sequelize.STRING(64), unique: true },
      specs: { allowNull: true, type: Sequelize.JSON },
      total_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
      available_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
      assigned_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
      damaged_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
      lost_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
    });
    await queryInterface.createTable('quantity_stock_movements', {
      ...base,
      resource_id: reference('quantity_resource_items'),
      movement_type: {
        allowNull: false,
        type: Sequelize.ENUM(
          'opening',
          'allocate',
          'partial_return',
          'full_return',
          'adjustment',
          'damage',
          'lost',
        ),
      },
      quantity: { allowNull: false, type: Sequelize.INTEGER.UNSIGNED },
      employee_id: reference('employees', true),
      source_sheet: { allowNull: true, type: Sequelize.STRING(100) },
      source_row: { allowNull: true, type: Sequelize.INTEGER.UNSIGNED },
      note: { allowNull: true, type: Sequelize.TEXT },
    });
    await queryInterface.createTable('quantity_resource_allocations', {
      ...base,
      resource_id: reference('quantity_resource_items'),
      employee_id: reference('employees'),
      quantity: { allowNull: false, type: Sequelize.INTEGER.UNSIGNED },
      assigned_at: { allowNull: false, type: Sequelize.DATE },
      returned_at: { allowNull: true, type: Sequelize.DATE },
      returned_quantity: { allowNull: false, defaultValue: 0, type: Sequelize.INTEGER.UNSIGNED },
      return_condition: { allowNull: true, type: Sequelize.STRING(16) },
      source_sheet: { allowNull: true, type: Sequelize.STRING(100) },
      source_row: { allowNull: true, type: Sequelize.INTEGER.UNSIGNED },
      note: { allowNull: true, type: Sequelize.TEXT },
    });
    await queryInterface.addIndex('migration_records', ['entity_type', 'source_key']);
    await queryInterface.addIndex(
      'quantity_resource_allocations',
      ['resource_id', 'employee_id', 'returned_at'],
      { name: 'qty_alloc_resource_employee_open_idx' },
    );
  },

  async down(queryInterface) {
    for (const table of [
      'quantity_resource_allocations',
      'quantity_stock_movements',
      'quantity_resource_items',
      'legacy_asset_aliases',
      'migration_records',
      'migration_batches',
    ]) {
      await queryInterface.dropTable(table);
    }
  },
};
