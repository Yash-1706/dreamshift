/** A saved card is sealed as one value: what the editor sends replaces all of it, and without a number it sends none of it.
 *  Says what is missing before a save would drop a typed field, an expiry that is not MM/YY ("1229"), or (`hidesExp`: it has
 *  an expiry the form does not show) the saved expiry. */
export function cardProblem(v: Record<string, string>, hidesExp: boolean): "number" | "expiry" | null {
  if (!v.number) return ["name", "exp", "cvc", "zip"].some((f) => v[f]?.trim()) ? "number" : null;
  return (hidesExp || v.exp?.trim()) && !/^\s*(0?[1-9]|1[0-2])\s*\/\s*(\d\d){1,2}\s*$/.test(v.exp ?? "") ? "expiry" : null;
}
