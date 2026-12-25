/**
 * A path on this site, or the fallback.
 *
 * `?next=` and `?from=` sit in links that anyone can write and send to a
 * player, so every place that follows one goes through here. Only a plain
 * same-site path passes: a browser reads "//example.com" as another website,
 * and "/.//example.com" turns into that once the dots are resolved.
 */
export function safePath(value: unknown, fallback = "/"): string {
  return typeof value === "string" && /^(?!.*\/\/)\/[\w\-./?=&%]*$/.test(value) ? value : fallback;
}
