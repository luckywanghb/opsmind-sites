import type { HandoffDocument } from '@/lib/agent/types';

import { prepare, type D1Db } from './d1';
import { PersistenceError } from './errors';

export type SimulatedWorkOrderStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'PENDING_ACCEPTANCE'
  | 'CLOSED';

export interface SimulatedWorkOrderRecord {
  workOrderId: string;
  ownerUserId: string;
  threadId: string;
  handoffId: string;
  clientRequestId: string | null;
  status: SimulatedWorkOrderStatus;
  currentNode: string;
  currentHandler: string;
  problemSummary: string;
  impactObjects: string[];
  createdAt: string;
  updatedAt: string;
}

interface WorkOrderByIdInput {
  ownerUserId: string;
  workOrderId: string;
}

interface WorkOrderByThreadInput {
  ownerUserId: string;
  threadId: string;
}

interface CreateWorkOrderInput extends WorkOrderByThreadInput {
  handoff: HandoffDocument;
  clientRequestId?: string | null;
}

interface TransitionWorkOrderInput extends WorkOrderByIdInput {
  nextStatus: SimulatedWorkOrderStatus;
}

export interface SimulatedWorkOrderRepository {
  createFromHandoff(input: CreateWorkOrderInput): Promise<{
    workOrder: SimulatedWorkOrderRecord;
    created: boolean;
  }>;
  getById(input: WorkOrderByIdInput): Promise<SimulatedWorkOrderRecord | null>;
  getByThreadId(input: WorkOrderByThreadInput): Promise<SimulatedWorkOrderRecord | null>;
  transitionStatus(input: TransitionWorkOrderInput): Promise<SimulatedWorkOrderRecord | null>;
}

export class SimulatedWorkOrderTransitionError extends PersistenceError {
  constructor(message = 'simulated work order status cannot make this transition') {
    super('WORK_ORDER_STATUS_CONFLICT', message);
    this.name = 'SimulatedWorkOrderTransitionError';
  }
}

type WorkOrderRow = Omit<SimulatedWorkOrderRecord, 'impactObjects'> & {
  impactObjectsJson: string;
};

type StatusTransition = `${SimulatedWorkOrderStatus}:${SimulatedWorkOrderStatus}`;

const WORK_ORDER_COLUMNS = `
  work_order_id AS workOrderId, owner_user_id AS ownerUserId,
  thread_id AS threadId, handoff_id AS handoffId, client_request_id AS clientRequestId,
  status, current_node AS currentNode, current_handler AS currentHandler,
  problem_summary AS problemSummary, impact_objects_json AS impactObjectsJson,
  created_at AS createdAt, updated_at AS updatedAt
`;
const MAX_ID_ATTEMPTS = 5;
const TRANSITION_NODES: Partial<Record<StatusTransition, string>> = {
  'PENDING:IN_PROGRESS': '二线运维处理中',
  'IN_PROGRESS:PENDING_ACCEPTANCE': '待用户确认验收',
  'PENDING_ACCEPTANCE:CLOSED': '已关闭',
  'PENDING_ACCEPTANCE:IN_PROGRESS': '二线运维继续处理',
};

function persistenceUnavailable(): PersistenceError {
  return new PersistenceError(
    'WORK_ORDER_PERSISTENCE_UNAVAILABLE',
    'simulated work order persistence is unavailable',
  );
}

function workOrderFromRow(row: WorkOrderRow): SimulatedWorkOrderRecord {
  const { impactObjectsJson, ...record } = row;
  try {
    const impactObjects: unknown = JSON.parse(impactObjectsJson);
    if (
      !Array.isArray(impactObjects) ||
      !impactObjects.every((item) => typeof item === 'string') ||
      !Number.isFinite(Date.parse(record.createdAt)) ||
      !Number.isFinite(Date.parse(record.updatedAt))
    ) {
      throw new Error('invalid stored work order');
    }
    return { ...record, impactObjects };
  } catch {
    throw new PersistenceError(
      'WORK_ORDER_DATA_INTEGRITY_ERROR',
      'stored simulated work order data is invalid',
    );
  }
}

export class D1SimulatedWorkOrderRepository implements SimulatedWorkOrderRepository {
  constructor(private readonly db: D1Db) {}

  async createFromHandoff({
    ownerUserId,
    threadId,
    handoff,
    clientRequestId = null,
  }: CreateWorkOrderInput): Promise<{
    workOrder: SimulatedWorkOrderRecord;
    created: boolean;
  }> {
    const existing = await this.getByHandoff(ownerUserId, handoff.handoffId);
    if (existing) return { workOrder: existing, created: false };

    const impactObjectsJson = JSON.stringify(handoff.impactObjects);
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      const workOrderId = `WO-SIM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const timestamp = new Date().toISOString();
      const workOrder = await this.firstOrder(
        `INSERT INTO simulated_work_orders (
           work_order_id, owner_user_id, thread_id, handoff_id, client_request_id,
           status, current_node, current_handler, problem_summary, impact_objects_json,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'PENDING', '值班台待分派', 'U-ONCALL-01', ?, ?, ?, ?)
         ON CONFLICT DO NOTHING
         RETURNING ${WORK_ORDER_COLUMNS}`,
        [
          workOrderId,
          ownerUserId,
          threadId,
          handoff.handoffId,
          clientRequestId,
          handoff.problemDescription,
          impactObjectsJson,
          timestamp,
          timestamp,
        ],
      );
      if (workOrder) return { workOrder, created: true };

      const concurrent = await this.getByHandoff(ownerUserId, handoff.handoffId);
      if (concurrent) return { workOrder: concurrent, created: false };
      // The generated identifier belongs to another order. Try a fresh one.
    }
    throw persistenceUnavailable();
  }

  getById({ ownerUserId, workOrderId }: WorkOrderByIdInput) {
    return this.firstOrder(
      `SELECT ${WORK_ORDER_COLUMNS} FROM simulated_work_orders
       WHERE owner_user_id = ? AND work_order_id = ?`,
      [ownerUserId, workOrderId],
    );
  }

  getByThreadId({ ownerUserId, threadId }: WorkOrderByThreadInput) {
    return this.firstOrder(
      `SELECT ${WORK_ORDER_COLUMNS} FROM simulated_work_orders
       WHERE owner_user_id = ? AND thread_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      [ownerUserId, threadId],
    );
  }

  async transitionStatus(input: TransitionWorkOrderInput): Promise<SimulatedWorkOrderRecord | null> {
    const { ownerUserId, workOrderId, nextStatus } = input;
    const existing = await this.getById(input);
    if (!existing) return null;
    const currentNode = TRANSITION_NODES[`${existing.status}:${nextStatus}`];
    if (!currentNode) throw new SimulatedWorkOrderTransitionError();

    // A strictly increasing timestamp detects simultaneous transitions even if
    // the status changes away and back within the same millisecond.
    const updatedAt = new Date(
      Math.max(Date.now(), Date.parse(existing.updatedAt) + 1),
    ).toISOString();
    const updated = await this.firstOrder(
      `UPDATE simulated_work_orders
       SET status = ?, current_node = ?, current_handler = 'U-OPS-02', updated_at = ?
       WHERE owner_user_id = ? AND work_order_id = ? AND status = ? AND updated_at = ?
       RETURNING ${WORK_ORDER_COLUMNS}`,
      [
        nextStatus,
        currentNode,
        updatedAt,
        ownerUserId,
        workOrderId,
        existing.status,
        existing.updatedAt,
      ],
    );
    if (updated) return updated;
    if (!(await this.getById(input))) return null;
    throw new SimulatedWorkOrderTransitionError();
  }

  private getByHandoff(ownerUserId: string, handoffId: string) {
    return this.firstOrder(
      `SELECT ${WORK_ORDER_COLUMNS} FROM simulated_work_orders
       WHERE owner_user_id = ? AND handoff_id = ?`,
      [ownerUserId, handoffId],
    );
  }

  private async firstOrder(query: string, bindings: unknown[]): Promise<SimulatedWorkOrderRecord | null> {
    let row: WorkOrderRow | null;
    try {
      row = await prepare(this.db, query, bindings).first<WorkOrderRow>();
    } catch {
      throw persistenceUnavailable();
    }
    return row ? workOrderFromRow(row) : null;
  }
}
