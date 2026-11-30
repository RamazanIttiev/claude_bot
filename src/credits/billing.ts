import type { BalanceCheck } from "../bot/access.js";
import { isOwner } from "../bot/access.js";
import type { Usage } from "../claude/claude-client.js";
import type { CreditLedger } from "./ledger.js";
import { priceUsage, type Rates } from "./pricing.js";

export const BILLING = Symbol("BILLING");

export type Billing = BalanceCheck & {
	record(input: { userId: number; usage: Usage }): Promise<void>;
};

export const createBilling = ({
	ledger,
	model,
	rates,
	marginPercent,
	ownerIds,
}: {
	readonly ledger: Pick<CreditLedger, "balanceOf" | "recordUsage">;
	readonly model: string;
	readonly rates: Rates;
	readonly marginPercent: number;
	readonly ownerIds: readonly number[];
}): Billing => ({
	hasPositiveBalance: async (userId) => (await ledger.balanceOf(userId)) > 0n,
	record: async ({ userId, usage }) => {
		await ledger.recordUsage({
			userId,
			model,
			usage,
			cost: priceUsage({ usage, rates, marginPercent }),
			billable: !isOwner({ ownerIds, userId }),
		});
	},
});
