import { isOwner } from "../bot/access.js";
import type { Usage } from "../claude/claude-client.js";
import type { CreditLedger } from "./ledger.js";
import { holdFor, priceUsage, type Rates } from "./pricing.js";

export const BILLING = Symbol("BILLING");

export type Tier = "free" | "paid";

export type ModelPricing = {
	readonly model: string;
	readonly rates: Rates;
};

export type Billing = {
	record(input: { userId: number; usage: Usage; tier: Tier }): Promise<void>;
	reserve(input: { userId: number; inputChars: number }): Promise<bigint>;
	settle(input: {
		userId: number;
		usage: Usage;
		reserved: bigint;
	}): Promise<void>;
	release(input: { userId: number; reserved: bigint }): Promise<void>;
};

export const createBilling = ({
	ledger,
	models,
	ownerIds,
	maxOutputTokens,
}: {
	readonly ledger: Pick<
		CreditLedger,
		"recordUsage" | "reserve" | "settle" | "release"
	>;
	readonly models: Record<Tier, ModelPricing>;
	readonly ownerIds: readonly number[];
	readonly maxOutputTokens: number;
}): Billing => ({
	reserve: ({ userId, inputChars }) =>
		ledger.reserve({
			userId,
			maxCost: holdFor({
				rates: models.paid.rates,
				inputChars,
				maxOutputTokens,
			}),
		}),
	settle: async ({ userId, usage, reserved }) => {
		const { model, rates } = models.paid;
		await ledger.settle({
			userId,
			reserved,
			model,
			usage,
			cost: priceUsage({ usage, rates }),
		});
	},
	release: ({ userId, reserved }) => ledger.release({ userId, reserved }),
	record: async ({ userId, usage, tier }) => {
		const { model, rates } = models[tier];
		const owner = isOwner({ ownerIds, userId });
		await ledger.recordUsage({
			userId,
			model,
			usage,
			cost: priceUsage({ usage, rates }),
			billable: tier === "paid" && !owner,
			tier: owner ? "owner" : tier,
		});
	},
});
