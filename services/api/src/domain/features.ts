/** The seed stores features in the description after the tagline. */
export function featuresFrom(tagline: string, description: string): string[] {
  const rest = description.startsWith(tagline) ? description.slice(tagline.length) : description;
  return rest
    .trim()
    .replace(/\.$/, "")
    .split(". ")
    .map((s) => s.trim())
    .filter(Boolean);
}
