export const BALANCE_CHECK = Symbol("BALANCE_CHECK");

export type BalanceCheck = {
	hasPositiveBalance(userId: number): Promise<boolean>;
};

export const isOwner = ({
	ownerIds,
	userId,
}: {
	readonly ownerIds: readonly number[];
	readonly userId: number;
}): boolean => ownerIds.includes(userId);

export const noBalances: BalanceCheck = {
	hasPositiveBalance: async () => false,
};
