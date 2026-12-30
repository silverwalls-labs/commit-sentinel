/**
 * The `Name <email>` shape shared by the `signed-off-by` and `co-authored-by`
 * rules.
 *
 * Written as one anchored match plus an `indexOf` instead of a single
 * expression like `/^[^<>\r\n]+ <[^\s<>]+@[^\s<>]+>$/`: that expression
 * backtracks quadratically on hostile input (`Name <a@a@a@… b>`), while this
 * form runs in linear time and accepts exactly the same values.
 *
 * @param value - The trimmed trailer value to check.
 * @returns `true` when the value has the form `Name <email>` — a non-empty
 *   name without angle brackets, a space, then an address in angle brackets
 *   with at least one character on each side of its first `@`. An address
 *   with several `@` stays accepted.
 */
export function isNameAndEmail(value: string): boolean {
  const match = /^[^<>\r\n]+ <([^\s<>]+)>$/.exec(value);
  if (match === null) return false;
  const address = match[1]!;
  const at = address.indexOf('@', 1);
  return at !== -1 && at < address.length - 1;
}
