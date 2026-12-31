// 六爻 rules & the 64 hexagrams (King Wen sequence)

/** true = 背 (back, counts 3), false = 字 (front / inscription, counts 2) */
export type CoinFaces = [boolean, boolean, boolean];

export type LineValue = 6 | 7 | 8 | 9;

export interface Line {
  value: LineValue;
  faces: CoinFaces;
}

/** 3背=9 老阳, 3字=6 老阴, 1背2字=7 少阳, 2背1字=8 少阴 */
export function valueFromFaces(faces: CoinFaces): LineValue {
  return faces.reduce<number>((sum, back) => sum + (back ? 3 : 2), 0) as LineValue;
}

export const isYang = (v: LineValue) => v === 7 || v === 9;
export const isMoving = (v: LineValue) => v === 6 || v === 9;

export const LINE_INFO: Record<LineValue, { name: string; desc: string; mark: string }> = {
  9: { name: "老阳", desc: "三背 · 动爻", mark: "○" },
  6: { name: "老阴", desc: "三字 · 动爻", mark: "✕" },
  7: { name: "少阳", desc: "一背两字", mark: "" },
  8: { name: "少阴", desc: "两背一字", mark: "" },
};

/** 初九 / 六二 / … / 上六 */
export function lineTitle(index: number, yang: boolean): string {
  const num = yang ? "九" : "六";
  if (index === 0) return "初" + num;
  if (index === 5) return "上" + num;
  return num + ["二", "三", "四", "五"][index - 1];
}

// Trigram key: bits read bottom → top, 1 = yang
const TRIGRAMS: Record<string, { name: string; image: string; symbol: string }> = {
  "111": { name: "乾", image: "天", symbol: "☰" },
  "100": { name: "震", image: "雷", symbol: "☳" },
  "010": { name: "坎", image: "水", symbol: "☵" },
  "001": { name: "艮", image: "山", symbol: "☶" },
  "000": { name: "坤", image: "地", symbol: "☷" },
  "011": { name: "巽", image: "风", symbol: "☴" },
  "101": { name: "离", image: "火", symbol: "☲" },
  "110": { name: "兑", image: "泽", symbol: "☱" },
};

const ORDER = ["111", "100", "010", "001", "000", "011", "101", "110"];

// TABLE[lower][upper] with both axes in ORDER
const TABLE = [
  [1, 34, 5, 26, 11, 9, 14, 43],
  [25, 51, 3, 27, 24, 42, 21, 17],
  [6, 40, 29, 4, 7, 59, 64, 47],
  [33, 62, 39, 52, 15, 53, 56, 31],
  [12, 16, 8, 23, 2, 20, 35, 45],
  [44, 32, 48, 18, 46, 57, 50, 28],
  [13, 55, 63, 22, 36, 37, 30, 49],
  [10, 54, 60, 41, 19, 61, 38, 58],
];

const DATA: [string, string][] = [
  ["乾为天", "元亨利贞。"],
  ["坤为地", "元亨，利牝马之贞。"],
  ["水雷屯", "元亨利贞，勿用有攸往，利建侯。"],
  ["山水蒙", "亨。匪我求童蒙，童蒙求我。"],
  ["水天需", "有孚，光亨，贞吉，利涉大川。"],
  ["天水讼", "有孚窒惕，中吉，终凶。"],
  ["地水师", "贞，丈人吉，无咎。"],
  ["水地比", "吉。原筮，元永贞，无咎。"],
  ["风天小畜", "亨。密云不雨，自我西郊。"],
  ["天泽履", "履虎尾，不咥人，亨。"],
  ["地天泰", "小往大来，吉亨。"],
  ["天地否", "否之匪人，不利君子贞，大往小来。"],
  ["天火同人", "同人于野，亨，利涉大川。"],
  ["火天大有", "元亨。"],
  ["地山谦", "亨，君子有终。"],
  ["雷地豫", "利建侯行师。"],
  ["泽雷随", "元亨利贞，无咎。"],
  ["山风蛊", "元亨，利涉大川。"],
  ["地泽临", "元亨利贞，至于八月有凶。"],
  ["风地观", "盥而不荐，有孚颙若。"],
  ["火雷噬嗑", "亨，利用狱。"],
  ["山火贲", "亨，小利有攸往。"],
  ["山地剥", "不利有攸往。"],
  ["地雷复", "亨。出入无疾，朋来无咎。"],
  ["天雷无妄", "元亨利贞，其匪正有眚。"],
  ["山天大畜", "利贞，不家食吉，利涉大川。"],
  ["山雷颐", "贞吉。观颐，自求口实。"],
  ["泽风大过", "栋桡，利有攸往，亨。"],
  ["坎为水", "习坎，有孚，维心亨，行有尚。"],
  ["离为火", "利贞，亨。畜牝牛吉。"],
  ["泽山咸", "亨，利贞，取女吉。"],
  ["雷风恒", "亨，无咎，利贞，利有攸往。"],
  ["天山遁", "亨，小利贞。"],
  ["雷天大壮", "利贞。"],
  ["火地晋", "康侯用锡马蕃庶，昼日三接。"],
  ["地火明夷", "利艰贞。"],
  ["风火家人", "利女贞。"],
  ["火泽睽", "小事吉。"],
  ["水山蹇", "利西南，不利东北；利见大人，贞吉。"],
  ["雷水解", "利西南。无所往，其来复吉。"],
  ["山泽损", "有孚，元吉，无咎，可贞。"],
  ["风雷益", "利有攸往，利涉大川。"],
  ["泽天夬", "扬于王庭，孚号有厉。"],
  ["天风姤", "女壮，勿用取女。"],
  ["泽地萃", "亨。王假有庙，利见大人。"],
  ["地风升", "元亨，用见大人，勿恤，南征吉。"],
  ["泽水困", "亨，贞，大人吉，无咎。"],
  ["水风井", "改邑不改井，无丧无得。"],
  ["泽火革", "己日乃孚，元亨利贞，悔亡。"],
  ["火风鼎", "元吉，亨。"],
  ["震为雷", "亨。震来虩虩，笑言哑哑。"],
  ["艮为山", "艮其背，不获其身，无咎。"],
  ["风山渐", "女归吉，利贞。"],
  ["雷泽归妹", "征凶，无攸利。"],
  ["雷火丰", "亨，王假之，勿忧，宜日中。"],
  ["火山旅", "小亨，旅贞吉。"],
  ["巽为风", "小亨，利有攸往，利见大人。"],
  ["兑为泽", "亨，利贞。"],
  ["风水涣", "亨。王假有庙，利涉大川。"],
  ["水泽节", "亨。苦节不可贞。"],
  ["风泽中孚", "豚鱼吉，利涉大川，利贞。"],
  ["雷山小过", "亨，利贞，可小事，不可大事。"],
  ["水火既济", "亨小，利贞，初吉终乱。"],
  ["火水未济", "亨。小狐汔济，濡其尾，无攸利。"],
];

export interface Hexagram {
  number: number;
  name: string;
  judgement: string;
  upper: { name: string; image: string; symbol: string };
  lower: { name: string; image: string; symbol: string };
  unicode: string;
  /** bottom → top */
  yang: boolean[];
}

export function hexagramFrom(yang: boolean[]): Hexagram {
  const key = (from: number) =>
    yang.slice(from, from + 3).map((y) => (y ? "1" : "0")).join("");
  const lower = key(0);
  const upper = key(3);
  const number = TABLE[ORDER.indexOf(lower)][ORDER.indexOf(upper)];
  const [name, judgement] = DATA[number - 1];
  return {
    number,
    name,
    judgement,
    upper: TRIGRAMS[upper],
    lower: TRIGRAMS[lower],
    unicode: String.fromCodePoint(0x4dc0 + number - 1),
    yang,
  };
}

export function readCast(lines: Line[]) {
  const primary = hexagramFrom(lines.map((l) => isYang(l.value)));
  const moving = lines
    .map((l, i) => (isMoving(l.value) ? i : -1))
    .filter((i) => i >= 0);
  const changed = moving.length
    ? hexagramFrom(lines.map((l) => (isMoving(l.value) ? !isYang(l.value) : isYang(l.value))))
    : null;
  return { primary, changed, moving };
}
