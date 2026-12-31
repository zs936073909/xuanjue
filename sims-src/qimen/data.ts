/**
 * Palace index convention used everywhere: clockwise from the top of the dial.
 * 0 离(S) · 1 坤(SW) · 2 兑(W) · 3 乾(NW) · 4 坎(N) · 5 艮(NE) · 6 震(E) · 7 巽(SE)
 */

export type Luck = "吉" | "平" | "凶";
export type RingKey = "heaven" | "stem" | "human" | "spirit";
export type Offsets = Record<RingKey, number>;
export type Dun = "阳" | "阴";

export interface Palace {
  gua: string;
  num: number; // Luoshu number
  numCn: string;
  dir: string;
  element: string;
  lines: [number, number, number]; // bottom → top, 1 = yang
  symbol: string;
}

export const PALACES: Palace[] = [
  { gua: "离", num: 9, numCn: "九", dir: "南", element: "火", lines: [1, 0, 1], symbol: "☲" },
  { gua: "坤", num: 2, numCn: "二", dir: "西南", element: "土", lines: [0, 0, 0], symbol: "☷" },
  { gua: "兑", num: 7, numCn: "七", dir: "西", element: "金", lines: [1, 1, 0], symbol: "☱" },
  { gua: "乾", num: 6, numCn: "六", dir: "西北", element: "金", lines: [1, 1, 1], symbol: "☰" },
  { gua: "坎", num: 1, numCn: "一", dir: "北", element: "水", lines: [0, 1, 0], symbol: "☵" },
  { gua: "艮", num: 8, numCn: "八", dir: "东北", element: "土", lines: [0, 0, 1], symbol: "☶" },
  { gua: "震", num: 3, numCn: "三", dir: "东", element: "木", lines: [1, 0, 0], symbol: "☳" },
  { gua: "巽", num: 4, numCn: "四", dir: "东南", element: "木", lines: [0, 1, 1], symbol: "☴" },
];

export interface Entry {
  name: string;
  full: string;
  luck: Luck;
  element: string;
  note: string;
}

// Ordered by home palace, clockwise from 离.
export const STARS: Entry[] = [
  { name: "英", full: "天英星", luck: "平", element: "火", note: "文明显达，利献策谒贵，忌急躁冒进。" },
  { name: "芮", full: "天芮星", luck: "凶", element: "土", note: "病符之星，宜受业结友，忌兴造远行。（天禽寄此）" },
  { name: "柱", full: "天柱星", luck: "凶", element: "金", note: "惊恐口舌，宜固守藏形，不宜出兵。" },
  { name: "心", full: "天心星", luck: "吉", element: "金", note: "医药谋略之星，利求医、决策、经商。" },
  { name: "蓬", full: "天蓬星", luck: "凶", element: "水", note: "大盗之星，利安边守营，忌嫁娶营商。" },
  { name: "任", full: "天任星", luck: "吉", element: "土", note: "厚载担当，利立业、求财、安居。" },
  { name: "冲", full: "天冲星", luck: "吉", element: "木", note: "雷动之星，利征伐行动，宜速不宜缓。" },
  { name: "辅", full: "天辅星", luck: "吉", element: "木", note: "文昌之星，利求学、考试、修造。" },
];

export const DOORS: Entry[] = [
  { name: "景", full: "景门", luck: "平", element: "火", note: "宜献策、文书、宣传，余事平平。" },
  { name: "死", full: "死门", luck: "凶", element: "土", note: "宜吊丧捕猎，百事忌之。" },
  { name: "惊", full: "惊门", luck: "凶", element: "金", note: "多惊恐官非，宜诉讼捕盗。" },
  { name: "开", full: "开门", luck: "吉", element: "金", note: "通达之门，利开业、见贵、远行。" },
  { name: "休", full: "休门", luck: "吉", element: "水", note: "休养和合，利谒贵、嫁娶、安营。" },
  { name: "生", full: "生门", luck: "吉", element: "土", note: "生机之门，利求财、置业、营造。" },
  { name: "伤", full: "伤门", luck: "凶", element: "木", note: "宜讨债捕猎，忌出行嫁娶。" },
  { name: "杜", full: "杜门", luck: "平", element: "木", note: "闭塞隐藏，宜避难、保密、防守。" },
];

// Ordered in the traditional sequence starting from 值符.
export const SPIRITS: Entry[] = [
  { name: "值符", full: "值符", luck: "吉", element: "土", note: "诸神之首，所到之处百恶消散。" },
  { name: "腾蛇", full: "腾蛇", luck: "凶", element: "火", note: "虚惊怪异，缠绕反复，防虚诈。" },
  { name: "太阴", full: "太阴", luck: "吉", element: "金", note: "阴佑之神，利密谋、暗助、藏匿。" },
  { name: "六合", full: "六合", luck: "吉", element: "木", note: "和合之神，利婚姻、交易、中介。" },
  { name: "白虎", full: "白虎", luck: "凶", element: "金", note: "凶猛刚烈，防争斗、伤病、道路。" },
  { name: "玄武", full: "玄武", luck: "凶", element: "水", note: "盗耗暗昧，防失物、欺瞒、口舌。" },
  { name: "九地", full: "九地", luck: "吉", element: "土", note: "坚牢之神，宜屯兵固守、蓄积。" },
  { name: "九天", full: "九天", luck: "吉", element: "金", note: "威扬之神，宜扬兵布阵、高飞远举。" },
];

const mod = (n: number, m: number) => ((n % m) + m) % m;

const STEM_SEQ = ["戊", "己", "庚", "辛", "壬", "癸", "丁", "丙", "乙"];
const GAN = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const ZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const XUN_YI = ["戊", "己", "庚", "辛", "壬", "癸"];
export const JU_CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

export const HOURS = Array.from({ length: 60 }, (_, i) => GAN[i % 10] + ZHI[i % 12]);

export interface Ju {
  dun: Dun;
  ju: number; // 1..9
  hour: number; // 0..59 index into HOURS
}

/** Earth-plate stems keyed by Luoshu number 1..9. */
export function earthStems(dun: Dun, ju: number): Record<number, string> {
  const out: Record<number, string> = {};
  STEM_SEQ.forEach((s, i) => {
    const num = dun === "阳" ? mod(ju - 1 + i, 9) + 1 : mod(ju - 1 - i, 9) + 1;
    out[num] = s;
  });
  return out;
}

const idxOfNum = (num: number) => PALACES.findIndex((p) => p.num === (num === 5 ? 2 : num));

/** 转盘 layout: where every ring must rotate to for a given 局 and 时辰. */
export function computeChart({ dun, ju, hour }: Ju) {
  const stems = earthStems(dun, ju);
  const numOfStem = (s: string) => Number(Object.keys(stems).find((k) => stems[Number(k)] === s));

  const xun = Math.floor(hour / 10);
  const step = hour % 10;
  const yi = XUN_YI[xun];
  const hourStem = step === 0 ? yi : GAN[step];

  const p0 = numOfStem(yi);
  const source = idxOfNum(p0);
  const starTarget = idxOfNum(numOfStem(hourStem));

  let doorNum = dun === "阳" ? mod(p0 - 1 + step, 9) + 1 : mod(p0 - 1 - step, 9) + 1;
  if (doorNum === 5) doorNum = 2;

  const heaven = mod(starTarget - source, 8);
  const offsets: Offsets = {
    heaven,
    stem: heaven,
    human: mod(idxOfNum(doorNum) - source, 8),
    // 值符 sits on home slot 4 (坎) of the spirit ring.
    spirit: mod(starTarget - 4, 8),
  };

  return {
    offsets,
    zhiFu: STARS[source].full,
    zhiShi: DOORS[source].full,
    xunShou: `甲${ZHI[mod(-xun * 2, 12)]}${yi}`,
  };
}

/** Home slot of spirit j: clockwise for 阳遁, counter-clockwise for 阴遁. */
export const spiritSlot = (j: number, dun: Dun) => (dun === "阳" ? mod(4 + j, 8) : mod(4 - j, 8));

export function readPalace(palace: number, offsets: Offsets, dun: Dun, ju: number) {
  const stems = earthStems(dun, ju);
  const home = (ring: RingKey) => mod(palace - offsets[ring], 8);
  const spiritHome = home("spirit");
  const spirit = SPIRITS.find((_, j) => spiritSlot(j, dun) === spiritHome)!;
  const stemHome = home("stem");
  const carried = stems[PALACES[stemHome].num] + (PALACES[stemHome].num === 2 ? stems[5] : "");
  return {
    palace: PALACES[palace],
    star: STARS[home("heaven")],
    door: DOORS[home("human")],
    spirit,
    heavenStem: carried,
    earthStem: stems[PALACES[palace].num] + (PALACES[palace].num === 2 ? stems[5] : ""),
  };
}

export const PRESETS: { label: string; hint: string; value: Ju }[] = [
  { label: "伏吟", hint: "阳一局 甲子时", value: { dun: "阳", ju: 1, hour: 0 } },
  { label: "青龙返首", hint: "阳一局 丙寅时", value: { dun: "阳", ju: 1, hour: 2 } },
  { label: "冬至上元", hint: "阳一局 庚午时", value: { dun: "阳", ju: 1, hour: 6 } },
  { label: "夏至上元", hint: "阴九局 丁卯时", value: { dun: "阴", ju: 9, hour: 3 } },
  { label: "立秋中元", hint: "阴五局 壬申时", value: { dun: "阴", ju: 5, hour: 8 } },
];
