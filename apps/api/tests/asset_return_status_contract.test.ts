import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../Config/app';
import { env } from '../Config/env';
import {
  asset_assignments,
  assets,
  employees,
  users,
  user_tokens,
  activity_logs,
} from '../Database/Schema';
import { hashToken } from '../Utils/encryption';
import { ASSET_RETURN_STATUSES, ASSET_RETURN_STATUS, ASSET_STATUS } from '@hm/shared';
import { MODULES } from '../Config/constant';

describe('Asset return destination status contract', () => {
  const app = createApp();
  let adminToken: string;
  let employeeToken: string;
  let adminUserId: number;
  let employeeId: number;
  const testSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let assetSuffix = 0;

  async function getOrCreateToken(email: string): Promise<{
    token: string;
    userId: number;
  }> {
    const user = await users.findOne({ where: { email } });
    if (!user) throw new Error(`Test fixture user is missing: ${email}`);
    const token = jwt.sign({ sub: String(user.get('id')), email }, env.SECRET_KEY, {
      expiresIn: '2h',
    });
    await user_tokens.create({
      user_id: user.get('id'),
      token: hashToken(token),
      refresh_token: `ref_return_${Date.now()}_${Math.random()}`,
      expires_at: new Date(Date.now() + 7200_000),
    });
    return { token, userId: Number(user.get('id')) };
  }

  async function createOpenAssignment() {
    const asset = await assets.create({
      asset_tag: `RET-${testSuffix}-${++assetSuffix}`,
      category_id: 1,
      brand: 'Test fixture',
      model: 'Return status contract',
      condition: 'good',
      asset_status: ASSET_STATUS.ASSIGNED,
      status: 1,
      created_by: adminUserId,
    });
    const assignment = await asset_assignments.create({
      asset_id: asset.get('id'),
      employee_id: employeeId,
      assigned_at: new Date(),
      assigned_by: adminUserId,
      status: 1,
      created_by: adminUserId,
    });
    return {
      assetId: Number(asset.get('id')),
      assignmentId: Number(assignment.get('id')),
    };
  }

  beforeAll(async () => {
    const admin = await getOrCreateToken('admin@fixture.local');
    const employee = await getOrCreateToken('emp@fixture.local');
    adminToken = admin.token;
    employeeToken = employee.token;
    adminUserId = admin.userId;
    const employeeRecord = await employees.findOne({
      where: { user_id: employee.userId, status: 1 },
    });
    if (!employeeRecord) throw new Error('Test fixture employee is missing.');
    employeeId = Number(employeeRecord.get('id'));
  });

  it.each([
    [ASSET_RETURN_STATUS.AVAILABLE, ASSET_STATUS.AVAILABLE],
    [ASSET_RETURN_STATUS.IN_REPAIR, ASSET_STATUS.IN_REPAIR],
    [ASSET_RETURN_STATUS.RETIRED, ASSET_STATUS.RETIRED],
    [ASSET_RETURN_STATUS.LOST, ASSET_STATUS.LOST],
  ] as const)('returns a single asset to %s', async (toStatus, expectedStatus) => {
    const { assetId, assignmentId } = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        asset_id: assetId,
        return_condition: 'good',
        to_status: toStatus,
        notes: 'Contract test return',
      });

    expect(response.status).toBe(200);
    expect(Number((await assets.findByPk(assetId))?.get('asset_status'))).toBe(expectedStatus);
    expect((await asset_assignments.findByPk(assignmentId))?.get('returned_at')).not.toBeNull();
    expect(
      await activity_logs.findOne({
        where: {
          module: MODULES.ASSET_ASSIGNMENT,
          module_id: assetId,
          action: 'returned',
        },
      }),
    ).not.toBeNull();
    const returnedAssignment = await asset_assignments.findByPk(assignmentId);
    expect(returnedAssignment?.get('return_condition')).toBe('good');
    expect(returnedAssignment?.get('return_notes')).toBe('Contract test return');

    const repeatedReturn = await request(app)
      .post('/asset/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({ asset_id: assetId, to_status: toStatus });
    expect(repeatedReturn.status).toBe(404);
  });

  it('rejects invalid single status and preserves the open assignment', async () => {
    const { assetId, assignmentId } = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({ asset_id: assetId, to_status: '1' });

    expect(response.status).toBe(422);
    expect((await asset_assignments.findByPk(assignmentId))?.get('returned_at')).toBeNull();
    expect(Number((await assets.findByPk(assetId))?.get('asset_status'))).toBe(
      ASSET_STATUS.ASSIGNED,
    );
  });

  it('uses the available default when the return payload omits a destination', async () => {
    const { assetId } = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({ asset_id: assetId });

    expect(response.status).toBe(200);
    expect(Number((await assets.findByPk(assetId))?.get('asset_status'))).toBe(
      ASSET_STATUS.AVAILABLE,
    );
  });

  it('rejects unauthorized single and bulk returns', async () => {
    const { assetId } = await createOpenAssignment();
    const single = await request(app)
      .post('/asset/return')
      .set('token', employeeToken)
      .set('plain-text', 'true')
      .send({ asset_id: assetId });
    const bulk = await request(app)
      .post('/asset/bulk/return')
      .set('token', employeeToken)
      .set('plain-text', 'true')
      .send({ items: [{ asset_id: assetId }] });

    expect(single.status).toBe(403);
    expect(bulk.status).toBe(403);
  });

  it.each([
    [ASSET_RETURN_STATUS.AVAILABLE, ASSET_STATUS.AVAILABLE],
    [ASSET_RETURN_STATUS.IN_REPAIR, ASSET_STATUS.IN_REPAIR],
    [ASSET_RETURN_STATUS.RETIRED, ASSET_STATUS.RETIRED],
    [ASSET_RETURN_STATUS.LOST, ASSET_STATUS.LOST],
  ] as const)('accepts %s for every item in a bulk return', async (toStatus, expectedStatus) => {
    const first = await createOpenAssignment();
    const second = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/bulk/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        items: [
          { asset_id: first.assetId, to_status: toStatus },
          { asset_id: second.assetId, to_status: toStatus },
        ],
      });

    expect(response.status).toBe(200);
    expect(Number((await assets.findByPk(first.assetId))?.get('asset_status'))).toBe(
      expectedStatus,
    );
    expect(Number((await assets.findByPk(second.assetId))?.get('asset_status'))).toBe(
      expectedStatus,
    );
    expect(
      (await asset_assignments.findByPk(first.assignmentId))?.get('returned_at'),
    ).not.toBeNull();
    expect(
      (await asset_assignments.findByPk(second.assignmentId))?.get('returned_at'),
    ).not.toBeNull();
  });

  it('rejects a bulk request containing an invalid status before returning any asset', async () => {
    const first = await createOpenAssignment();
    const second = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/bulk/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        all_or_nothing: false,
        items: [
          { asset_id: first.assetId, to_status: ASSET_RETURN_STATUS.RETIRED },
          { asset_id: second.assetId, to_status: '1' },
        ],
      });

    expect(response.status).toBe(422);
    for (const { assetId, assignmentId } of [first, second]) {
      expect((await asset_assignments.findByPk(assignmentId))?.get('returned_at')).toBeNull();
      expect(Number((await assets.findByPk(assetId))?.get('asset_status'))).toBe(
        ASSET_STATUS.ASSIGNED,
      );
    }
  });

  it('rolls back earlier returns when a later bulk item cannot be returned', async () => {
    const first = await createOpenAssignment();
    const response = await request(app)
      .post('/asset/bulk/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        items: [
          { asset_id: first.assetId, to_status: ASSET_RETURN_STATUS.AVAILABLE },
          { asset_id: Number.MAX_SAFE_INTEGER, to_status: ASSET_RETURN_STATUS.LOST },
        ],
      });

    expect(response.status).toBe(404);
    expect((await asset_assignments.findByPk(first.assignmentId))?.get('returned_at')).toBeNull();
    expect(Number((await assets.findByPk(first.assetId))?.get('asset_status'))).toBe(
      ASSET_STATUS.ASSIGNED,
    );
  });

  it('does not return other assignments when a bulk request includes an already returned asset', async () => {
    const previouslyReturned = await createOpenAssignment();
    const stillAssigned = await createOpenAssignment();
    const firstReturn = await request(app)
      .post('/asset/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        asset_id: previouslyReturned.assetId,
        to_status: ASSET_RETURN_STATUS.AVAILABLE,
      });
    expect(firstReturn.status).toBe(200);

    const response = await request(app)
      .post('/asset/bulk/return')
      .set('token', adminToken)
      .set('plain-text', 'true')
      .send({
        items: [
          {
            asset_id: previouslyReturned.assetId,
            to_status: ASSET_RETURN_STATUS.AVAILABLE,
          },
          {
            asset_id: stillAssigned.assetId,
            to_status: ASSET_RETURN_STATUS.LOST,
          },
        ],
      });

    expect(response.status).toBe(404);
    expect(
      (await asset_assignments.findByPk(stillAssigned.assignmentId))?.get('returned_at'),
    ).toBeNull();
    expect(Number((await assets.findByPk(stillAssigned.assetId))?.get('asset_status'))).toBe(
      ASSET_STATUS.ASSIGNED,
    );
  });
});
