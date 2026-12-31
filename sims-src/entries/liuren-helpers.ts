export const TJ_SHORT: Record<string, string> = {
  贵人: "贵", 螣蛇: "蛇", 腾蛇: "蛇", 朱雀: "雀", 六合: "合", 勾陈: "勾",
  青龙: "龙", 天空: "空", 白虎: "虎", 太常: "常", 玄武: "玄", 太阴: "阴", 天后: "后",
};

export function generalShortsFromTjByShen(tjByShen: Record<number, string> | undefined): string[] {
  return Array.from({ length: 12 }, (_, i) => TJ_SHORT[(tjByShen || {})[i]] || "·");
}

export function uniqueInts(list: number[]): number[] {
  const out: number[] = [];
  for (const n of list || []) {
    const v = Number(n);
    if (Number.isFinite(v) && !out.includes(v)) out.push(v);
  }
  return out;
}
