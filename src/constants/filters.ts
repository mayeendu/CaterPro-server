// A package anyone can see and book: not deleted, offered by its manager, not hidden by an admin.
export const PUBLIC_PACKAGE_MATCH = { isDeleted: false, isAvailable: true, hiddenByAdmin: false } as const;
