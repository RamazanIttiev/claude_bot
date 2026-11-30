import { isOwner } from "../bot/access.js";
import type { Usage } from "../claude/claude-client.js";
import type { CreditLedger } from "./ledger.js";
import { priceUsage, type Rates } from "./pricing.js";

export const BILLING = Symbol("BILLING");

export type Tier = "free" | "paid";

export type ModelPricing = {
	readonly model: string;
	readonly rates: Rates;
};

export type Billing = {
	record(input: { userId: number; usage: Usage; tier: Tier }): Promise<void>;
};

export const createBilling = ({
	ledger,
	models,
	marginPercent,
	ownerIds,
}: {
	readonly ledger: Pick<CreditLedger, "recordUsage">;
	readonly models: Record<Tier, ModelPricing>;
	readonly marginPercent: number;
	readonly ownerIds: readonly number[];
}): Billing => ({
	record: async ({ userId, usage, tier }) => {
		const { model, rates } = models[tier];
		await ledger.recordUsage({
			userId,
			model,
			usage,
			cost: priceUsage({
				usage,
				rates,
				marginPercent: tier === "free" ? 0 : marginPercent,
			}),
			billable: tier === "paid" && !isOwner({ ownerIds, userId }),
		});
	},
});
