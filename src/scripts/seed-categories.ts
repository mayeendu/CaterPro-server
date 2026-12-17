// Adds the starter catering categories. Existing categories with the same name are left alone.
// Run with: npm run seed:categories
import { connectDB } from "../config/db.js";

const STARTER_CATEGORIES = [
  { name: "Wedding Catering", icon: "heart", description: "Full-service menus for holud, wedding and walima receptions, from welcome drinks to dessert." },
  { name: "Corporate Catering", icon: "briefcase", description: "Working lunches, conferences, product launches and office celebrations, served on schedule." },
  { name: "Birthday Party Catering", icon: "cake", description: "Party menus for children and adults, with snacks, mains and a dessert table." },
  { name: "Outdoor Event Catering", icon: "trees", description: "Barbecues, picnics and garden events, with food that travels and serves well outdoors." },
  { name: "Family Gathering Catering", icon: "users", description: "Home-style menus for reunions, Eid get-togethers and family dinners of every size." },
] as const;

const db = await connectDB();
const now = new Date();
let added = 0;
for (const category of STARTER_CATEGORIES) {
  const result = await db.collection("categories").updateOne(
    { name: category.name },
    { $setOnInsert: { ...category, image: null, createdAt: now, updatedAt: now } },
    { upsert: true, collation: { locale: "en", strength: 2 } }
  );
  added += result.upsertedCount;
}
console.log(`Categories: ${added} added, ${STARTER_CATEGORIES.length - added} already there.`);
process.exit(0);
