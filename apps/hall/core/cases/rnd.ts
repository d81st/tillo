/** Случайность, которую можно повторить: одно и то же зерно — один и тот же вечер */
export function random(seed: number) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  return { rnd, int, pick: <T>(a: readonly T[]): T => a[int(0, a.length - 1)], chance: (p: number) => rnd() < p };
}
