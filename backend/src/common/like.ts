/** Postgres LIKE treats % and _ as wildcards and a backslash as the escape character. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
