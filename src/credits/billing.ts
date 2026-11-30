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
	ownerIds,
}: {
	readonly ledger: Pick<CreditLedger, "recordUsage">;
	readonly models: Record<Tier, ModelPricing>;
	readonly ownerIds: readonly number[];
}): Billing => ({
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
