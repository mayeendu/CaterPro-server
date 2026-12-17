import type { Document } from "mongodb";

// A package anyone can see and book: not deleted, offered by its manager, not hidden by an admin.
export const PUBLIC_PACKAGE_MATCH = { isDeleted: false, isAvailable: true, hiddenByAdmin: false } as const;

// Pipeline stages that drop packages whose manager account is deactivated (they are hidden from the catalogue).
export const ACTIVE_MANAGER_STAGES = [
  { $lookup: { from: "user", localField: "managerId", foreignField: "_id", pipeline: [{ $project: { status: 1 } }], as: "_mgr" } },
  { $match: { "_mgr.status": { $ne: "inactive" } } },
];

// Fields a package card needs, plus its category and manager.
export const PACKAGE_CARD_STAGES: Document[] = [
  { $lookup: { from: "categories", localField: "categoryId", foreignField: "_id", as: "category" } },
  {
    $project: {
      name: 1,
      description: 1,
      image: { $first: "$images" },
      pricePerPerson: 1,
      minGuests: 1,
      isAvailable: 1,
      hiddenByAdmin: 1,
      menuCount: { $size: "$menuItems" },
      category: { $let: { vars: { c: { $first: "$category" } }, in: { _id: "$$c._id", name: "$$c.name", icon: "$$c.icon" } } },
      manager: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  },
];

