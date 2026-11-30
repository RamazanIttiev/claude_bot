export const isOwner = ({
	ownerIds,
	userId,
}: {
	readonly ownerIds: readonly number[];
	readonly userId: number;
}): boolean => ownerIds.includes(userId);
