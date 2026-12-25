/** Finding a job by registration, reference or driver, on the server, so an old job can be found too. */

const MODERN = /^([a-z]{2}\d{2})\s*([a-z]{1,3})$/i;

/**
 * The typed text as a "contains" pattern. A registration is found with or without its
 * space. Characters that mean something to the database's search are dropped.
 */
export function jobPattern(typed: string): string | null {
  const text = typed.replace(/[^\p{L}\p{N}\s/#.&'-]/gu, " ").trim().slice(0, 60);
  if (!text) return null;
  const reg = MODERN.exec(text);
  return `%${reg ? `${reg[1]}%${reg[2]}` : text.replace(/\s+/g, "%")}%`;
}
