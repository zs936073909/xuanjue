export const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"] as const;

/** Heavenly Generals in ring order. */
export const GENERALS = ["贵", "蛇", "雀", "合", "勾", "龙", "空", "虎", "常", "玄", "阴", "后"] as const;
export const GENERAL_NAMES = ["贵人", "螣蛇", "朱雀", "六合", "勾陈", "青龙", "天空", "白虎", "太常", "玄武", "太阴", "天后"];

/** The ring is inscribed with 贵人 at its home palace 丑, then proceeds clockwise. */
export const generalAt = (branch: number) => mod(branch - 1, 12);

/** Month-general (月将) names, indexed by branch. */
export const YUEJIANG_NAMES = ["神后", "大吉", "功曹", "太冲", "天罡", "太乙", "胜光", "小吉", "传送", "从魁", "河魁", "登明"];
/** The mid-qi (中气) after which each month-general governs. */
export const YUEJIANG_TERMS = ["大寒", "冬至", "小雪", "霜降", "秋分", "处暑", "大暑", "夏至", "小满", "谷雨", "春分", "雨水"];

export const HOUR_RANGES = [
  "23–01", "01–03", "03–05", "05–07", "07–09", "09–11",
  "11–13", "13–15", "15–17", "17–19", "19–21", "21–23",
];

/** Stems lodged in each earth palace (十干寄宫). */
export const LODGED_STEMS = ["", "癸", "甲", "", "乙", "丙戊", "", "丁己", "庚", "", "辛", "壬"];

export function mod(n: number, m: number) {
  return ((n % m) + m) % m;
}

/** Clockwise angle from the top of the board (午 at top, 子 at bottom). */
export const branchAngle = (i: number) => ((i - 6) * Math.PI) / 6;

/** Heaven branch resting over a given earth branch, when 月将 is placed on 占时. */
export const heavenOver = (earth: number, yuejiang: number, hour: number) => mod(earth + yuejiang - hour, 12);

/** Approximate 月将 and 占时 for a local date (solar-term dates vary by about a day). */
export function fromDate(d: Date) {
  const hour = mod(Math.floor((d.getHours() + 1) / 2), 12);
  const md = (d.getMonth() + 1) * 100 + d.getDate();
  // [start date of mid-qi, month-general branch]
  const table: [number, number][] = [
    [120, 0], [219, 11], [321, 10], [420, 9], [521, 8], [621, 7],
    [723, 6], [823, 5], [923, 4], [1023, 3], [1122, 2], [1222, 1],
  ];
  let yuejiang = 1; // before 大寒 the 冬至 general 丑 still governs
  for (const [start, b] of table) if (md >= start) yuejiang = b;
  return { yuejiang, hour };
}
