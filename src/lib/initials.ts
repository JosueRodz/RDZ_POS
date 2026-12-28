/** Initials for avatar badges: first letters of the first two name parts. */
export function initialsOf(name: string | null | undefined, fallback = "RP"): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}
