// A package anyone can see and book: not deleted, offered by its manager, not hidden by an admin.
export const PUBLIC_PACKAGE_MATCH = { isDeleted: false, isAvailable: true, hiddenByAdmin: false } as const;

// Pipeline stages that drop packages whose manager account is deactivated (they are hidden from the catalogue).
export const ACTIVE_MANAGER_STAGES = [
  { $lookup: { from: "user", localField: "managerId", foreignField: "_id", pipeline: [{ $project: { status: 1 } }], as: "_mgr" } },
  { $match: { "_mgr.status": { $ne: "inactive" } } },
];
