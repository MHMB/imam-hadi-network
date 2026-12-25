import { useRef } from "react";

/**
 * A key for one save.  Sending the same content again (slow network, a second
 * click) reuses the key, so the server stores it once; changed content gets a
 * new key.
 */
export function useClientKey(): (content: unknown) => string {
  const last = useRef<{ json: string; key: string } | null>(null);
  return (content) => {
    const json = JSON.stringify(content);
    if (last.current?.json !== json) last.current = { json, key: crypto.randomUUID() };
    return last.current.key;
  };
}
