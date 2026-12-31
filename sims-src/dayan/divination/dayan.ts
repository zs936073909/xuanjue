/** 大衍筮法 — pure arithmetic, no rendering concerns. */

export type LineValue = 6 | 7 | 8 | 9;

export interface Line {
  value: LineValue;
  yang: boolean;
  moving: boolean;
}

/** Remainder after counting by fours; a clean division counts as 4. */
export const mod4 = (n: number) => n % 4 || 4;

/**
 * Split `n` stalks into two heaps, at least 4 on each side.
 * A rejection-sampled binomial mimics a split by hand and keeps the classical
 * yarrow odds (老阴 1/16 · 少阳 5/16 · 少阴 7/16 · 老阳 3/16).
 */
export function splitStalks(n: number, rand: () => number = Math.random): number {
  for (;;) {
    let left = 0;
    for (let i = 0; i < n; i++) if (rand() < 0.5) left++;
    if (left >= 4 && n - left >= 4) return left;
  }
}

export interface Change {
  start: number;
  left: number;
  right: number;
  remLeft: number;
  remRight: number;
  removed: number; // 挂一 + 两余
  remaining: number;
}

export function computeChange(start: number, left: number): Change {
  const right = start - left;
  const remLeft = mod4(left);
  const remRight = mod4(right - 1); // 挂一 is taken from the right heap
  const removed = 1 + remLeft + remRight;
  return { start, left, right, remLeft, remRight, removed, remaining: start - removed };
}

export function lineFromRemaining(remaining: number): Line {
  const value = remaining / 4;
  if (value !== 6 && value !== 7 && value !== 8 && value !== 9) {
    throw new Error(`Invalid Dayan remainder: ${remaining}`);
  }
  return { value, yang: value % 2 === 1, moving: value === 6 || value === 9 };
}

export const LINE_KIND: Record<LineValue, string> = { 6: "老阴", 7: "少阳", 8: "少阴", 9: "老阳" };

export function lineName(index: number, yang: boolean): string {
  const n = yang ? "九" : "六";
  if (index === 0) return `初${n}`;
  if (index === 5) return `上${n}`;
  return `${n}${["二", "三", "四", "五"][index - 1]}`;
}

// Trigrams keyed by bits read bottom → top.
const TRIGRAM_ORDER = ["111", "110", "101", "100", "011", "010", "001", "000"];
export const TRIGRAM_NAMES = ["乾 ☰", "兑 ☱", "离 ☲", "震 ☳", "巽 ☴", "坎 ☵", "艮 ☶", "坤 ☷"];

// Rows: upper trigram; columns: lower trigram.
const HEXAGRAMS: [number, string][][] = [
  [[1, "乾为天"], [10, "天泽履"], [13, "天火同人"], [25, "天雷无妄"], [44, "天风姤"], [6, "天水讼"], [33, "天山遁"], [12, "天地否"]],
  [[43, "泽天夬"], [58, "兑为泽"], [49, "泽火革"], [17, "泽雷随"], [28, "泽风大过"], [47, "泽水困"], [31, "泽山咸"], [45, "泽地萃"]],
  [[14, "火天大有"], [38, "火泽睽"], [30, "离为火"], [21, "火雷噬嗑"], [50, "火风鼎"], [64, "火水未济"], [56, "火山旅"], [35, "火地晋"]],
  [[34, "雷天大壮"], [54, "雷泽归妹"], [55, "雷火丰"], [51, "震为雷"], [32, "雷风恒"], [40, "雷水解"], [62, "雷山小过"], [16, "雷地豫"]],
  [[9, "风天小畜"], [61, "风泽中孚"], [37, "风火家人"], [42, "风雷益"], [57, "巽为风"], [59, "风水涣"], [53, "风山渐"], [20, "风地观"]],
  [[5, "水天需"], [60, "水泽节"], [63, "水火既济"], [3, "水雷屯"], [48, "水风井"], [29, "坎为水"], [39, "水山蹇"], [8, "水地比"]],
  [[26, "山天大畜"], [41, "山泽损"], [22, "山火贲"], [27, "山雷颐"], [18, "山风蛊"], [4, "山水蒙"], [52, "艮为山"], [23, "山地剥"]],
  [[11, "地天泰"], [19, "地泽临"], [36, "地火明夷"], [24, "地雷复"], [46, "地风升"], [7, "地水师"], [15, "地山谦"], [2, "坤为地"]],
];

export function hexagramOf(yangs: boolean[]) {
  const bits = yangs.map((y) => (y ? "1" : "0")).join("");
  const lower = TRIGRAM_ORDER.indexOf(bits.slice(0, 3));
  const upper = TRIGRAM_ORDER.indexOf(bits.slice(3, 6));
  const [number, name] = HEXAGRAMS[upper][lower];
  return { number, name, lower: TRIGRAM_NAMES[lower], upper: TRIGRAM_NAMES[upper] };
}
