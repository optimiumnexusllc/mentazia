import type { PgBoss } from "pg-boss";

type QueueOptions = NonNullable<Parameters<PgBoss["createQueue"]>[1]>;

/**
 * createQueue leaves an existing queue's settings alone, so the settings are applied again with updateQueue.
 * pg-boss refuses to change a policy or partitioning after creation: those are only compared, and a
 * mismatch is logged, since fixing it means recreating the queue by hand.
 */
export async function createOrUpdateQueue(boss: PgBoss, name: string, options: QueueOptions): Promise<void> {
	await boss.createQueue(name, options);
	const { policy, partition, ...updatable } = options;
	if (Object.keys(updatable).length > 0) await boss.updateQueue(name, updatable);
	if (policy === undefined) return;
	const existing = await boss.getQueue(name);
	if (existing && existing.policy !== policy) {
		console.warn(`[queues] ${name} keeps its ${existing.policy} policy; ${policy} needs the queue recreated`);
	}
}
