export type Loaded =
  | { state: "loading" | "failed" | "none" }
  | { state: "ok"; format: string; width: number; height: number; bytes: number };

export const categories = ["Car", "Commercial", "Performance", "Historic"] as const;
export type Category = (typeof categories)[number];

const groups: Partial<Record<Category, string[]>> = {
  Commercial: ["DAF", "Scania", "Renault Trucks", "Mitsubishi Fuso", "LDV", "IVECO", "MAN", "MAXUS", "Isuzu", "LEVC", "DFSK"],
  Performance: ["Morgan", "Caterham", "TVR", "Noble", "Ariel", "Bugatti", "Pagani", "Koenigsegg", "Rimac", "Aston Martin",
    "Bentley", "Ferrari", "Lamborghini", "McLaren", "Rolls-Royce", "Maserati", "Lotus"],
  Historic: ["Rover", "Vanden Plas", "Austin", "Triumph", "Reliant", "Saab"],
};

export function categoryOf(name: string): Category {
  return categories.find(c => groups[c]?.includes(name)) ?? "Car";
}

export interface Filters {
  query: string;
  collection: "all" | "existing" | "new";
  category: "all" | Category;
  problems: boolean;
}

export function filterBadges<T extends { name: string; isNew: boolean }>(
  badges: T[], { query, collection, category, problems }: Filters, assets: Record<string, Loaded>,
): T[] {
  const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return badges.filter(b => {
    const state = assets[b.name]?.state;
    return fold(b.name).includes(fold(query.trim()))
      && (collection === "all" || (collection === "new") === b.isNew)
      && (category === "all" || categoryOf(b.name) === category)
      && (!problems || state === "failed" || state === "none");
  });
}
