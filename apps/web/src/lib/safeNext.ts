/** Post-login redirect target: same-origin paths only. */
export function safeNextPath(next: string | null): string {
  // Control characters are rejected because URL parsers strip tab/newline ("/\t/host" -> "//host").
  return next && next.startsWith("/") && !next.includes("//") && !/[\\\u0000-\u001f]/.test(next)
    ? next
    : "/";
}
