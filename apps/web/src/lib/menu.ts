import { activityName } from "./filters";
import type { Nav } from "./types";

export type MenuLink = { name: string; href: string };
export type MenuGroup = MenuLink & { links: MenuLink[] };
export type MenuItem = MenuLink & { groups: MenuGroup[] };

// Worn categories sit under Men, Women and Kids; the rest get their own entry.
const WORN = ["clothing", "footwear"];

const withGender = (path: string, gender: string) => `${path}?${new URLSearchParams({ gender })}`;

/** The main menu: who it is for, then kit by type, activities, brands and sale. Only what the range holds. */
export function buildMenu({ categories, activities, genders }: Nav): MenuItem[] {
  const children = (slug: string) => categories.filter((c) => c.parent === slug);
  const people: MenuItem[] = [["Men", "Men's"], ["Women", "Women's"], ["Kids", "Kids'"]]
    .filter(([, g]) => genders.some((x) => x.value === g))
    .map(([name, g]) => ({
      name,
      href: withGender("/shop", g),
      groups: categories.filter((c) => c.parent && WORN.includes(c.parent) && children(c.slug).length)
        .concat(categories.filter((c) => WORN.includes(c.slug) && children(c.slug).some((k) => !children(k.slug).length)))
        .map((c) => ({
          name: c.name,
          href: withGender(`/c/${c.slug}`, g),
          links: children(c.slug).filter((k) => !children(k.slug).length).map((k) => ({ name: k.name, href: withGender(`/c/${k.slug}`, g) })),
        })),
    }));
  const kit: MenuItem[] = categories
    .filter((c) => !c.parent && !WORN.includes(c.slug))
    .map((c) => ({
      name: c.name,
      href: `/c/${c.slug}`,
      groups: [{ name: `All ${c.name.toLowerCase()}`, href: `/c/${c.slug}`, links: children(c.slug).map((k) => ({ name: k.name, href: `/c/${k.slug}` })) }],
    }));
  return [
    ...people,
    ...kit,
    {
      name: "Activities", href: "/activities",
      groups: [{ name: "All activities", href: "/activities", links: activities.map((a) => ({ name: activityName(a.value), href: `/shop?activity=${a.value}` })) }],
    },
    { name: "Brands", href: "/brands", groups: [] },
    { name: "Sale", href: "/shop?sale=1", groups: [] },
  ];
}
