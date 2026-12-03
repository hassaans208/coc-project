export const MAX_HOPS = 8;

export function hasExceededHopLimit(hops: number): boolean {
  return hops >= MAX_HOPS;
}
