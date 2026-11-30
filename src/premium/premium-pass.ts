import type { DataSource } from "typeorm";
import {
	PremiumAccessEntity,
	PremiumPaymentEntity,
} from "../database/entities/index.js";

export const PREMIUM_DAYS = 30;

const DAY_MS = 86_400_000;
const NEVER = new Date(0);
const LOCK = { mode: "pessimistic_write" } as const;

export type PremiumPurchase = {
	readonly userId: number;
	readonly chargeId: string;
	readonly stars: number;
	readonly payload: string;
	readonly now: Date;
};

export type PremiumGrantResult =
	| { readonly kind: "granted"; readonly expiresAt: Date }
	| { readonly kind: "duplicate" };

export type PremiumPass = {
	grant(input: PremiumPurchase): Promise<PremiumGrantResult>;
	isActive(input: { userId: number; now: Date }): Promise<boolean>;
};

export const createPremiumPass = ({
	database,
}: {
	readonly database: Pick<DataSource, "transaction" | "getRepository">;
}): PremiumPass => ({
	isActive: async ({ userId, now }) => {
		const access = await database
			.getRepository(PremiumAccessEntity)
			.findOneBy({ userId });
		return access !== null && access.expiresAt.getTime() > now.getTime();
	},
	grant: ({ userId, chargeId, stars, payload, now }) =>
		database.transaction(async (manager) => {
			const inserted = await manager
				.getRepository(PremiumPaymentEntity)
				.createQueryBuilder()
				.insert()
				.values({ telegramPaymentChargeId: chargeId, userId, stars, payload })
				.orIgnore()
				.returning("telegram_payment_charge_id")
				.execute();
			if (inserted.raw.length === 0) return { kind: "duplicate" } as const;
			const accesses = manager.getRepository(PremiumAccessEntity);
			await accesses
				.createQueryBuilder()
				.insert()
				.values({ userId, expiresAt: NEVER })
				.orIgnore()
				.execute();
			const access = await accesses.findOneOrFail({
				where: { userId },
				lock: LOCK,
			});
			const from = Math.max(now.getTime(), access.expiresAt.getTime());
			const expiresAt = new Date(from + PREMIUM_DAYS * DAY_MS);
			await accesses.update({ userId }, { expiresAt });
			return { kind: "granted", expiresAt } as const;
		}),
});
