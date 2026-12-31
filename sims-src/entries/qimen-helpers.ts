import { PALACES, SPIRITS, spiritSlot, type Dun, type Offsets } from "../qimen/data";

const mod8 = (n: number) => ((n % 8) + 8) % 8;

const STAR_HOME: Record<string, number> = {
  天英: 0, 天芮: 1, 禽芮: 1, 天禽: 1, 天芮星: 1,
  天柱: 2, 天心: 3, 天蓬: 4, 天任: 5, 天冲: 6, 天辅: 7,
};

const DOOR_HOME: Record<string, number> = {
  景门: 0, 死门: 1, 惊门: 2, 开门: 3, 休门: 4, 生门: 5, 伤门: 6, 杜门: 7,
};

const SPIRIT_IDX: Record<string, number> = {
  值符: 0, 腾蛇: 1, 螣蛇: 1, 太阴: 2, 六合: 3, 白虎: 4, 玄武: 5, 九地: 6, 九天: 7,
};

export function parseQimenJu(info: { ju?: string } | undefined): { dun: Dun; ju: number } {
  const s = String((info && info.ju) || "");
  const dun: Dun = s.includes("阳") ? "阳" : "阴";
  const cn: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const mCn = s.match(/[一二三四五六七八九]/);
  const mNum = s.match(/[1-9]/);
  const ju = mCn ? cn[mCn[0]] : mNum ? Number(mNum[0]) : 1;
  return { dun, ju: ju >= 1 && ju <= 9 ? ju : 1 };
}

function vote(cands: number[]): number {
  const count: Record<number, number> = {};
  let best = 0, bestN = -1;
  for (const c of cands) {
    count[c] = (count[c] || 0) + 1;
    if (count[c] > bestN) { bestN = count[c]; best = c; }
  }
  return best;
}

/**
 * Derive ring rotation offsets directly from the engine's nine-palace result so the
 * 3D dial always shows the exact chart computed by qimendunjia-standalone.
 */
export function offsetsFromEnginePalaces(
  palaces: Array<{ num?: number; key?: string | number; star?: string; gate?: string; god?: string }>,
  dun: Dun,
): { offsets: Offsets; consistent: boolean } {
  const h: number[] = [], u: number[] = [], sp: number[] = [];
  for (let s = 0; s < 8; s++) {
    const num = PALACES[s].num;
    const ep = (palaces || []).find((p) => Number(p.key != null ? p.key : p.num) === num);
    if (!ep) continue;
    if (ep.star && STAR_HOME[ep.star] != null) h.push(mod8(s - STAR_HOME[ep.star]));
    if (ep.gate && DOOR_HOME[ep.gate] != null) u.push(mod8(s - DOOR_HOME[ep.gate]));
    if (ep.god && SPIRIT_IDX[ep.god] != null) sp.push(mod8(s - spiritSlot(SPIRIT_IDX[ep.god], dun)));
  }
  const heaven = vote(h);
  const human = vote(u);
  const spirit = vote(sp);
  const consistent =
    h.length > 0 && u.length > 0 && sp.length > 0 &&
    h.every((v) => v === heaven) && u.every((v) => v === human) && sp.every((v) => v === spirit);
  return { offsets: { heaven, stem: heaven, human, spirit }, consistent };
}

export const QIMEN_SPIRIT_ORDER = SPIRITS.map((s) => s.name);
