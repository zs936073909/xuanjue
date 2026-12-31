/** Drives the four operations (四营) → three changes (三变) → six lines. */
import { PILE_X, bundle, hung, mound, remainder, traySlot } from "../scene/layout";
import type { MarkerKey, Stage } from "../scene/Stage";
import {
  LINE_KIND,
  computeChange,
  lineFromRemaining,
  lineName,
  splitStalks,
  type Change,
  type Line,
} from "./dayan";

export const STEPS = ["分二", "挂一", "揲四", "归奇"] as const;
const NUM = ["一", "二", "三", "四", "五", "六"];

export type AutoMode = null | "line" | "hexagram";

export interface Snapshot {
  nextStep: number; // 0..3
  activeStep: number | null; // step currently animating
  change: number; // change in progress, 0..2
  history: Change[]; // completed changes of the current line
  lines: Line[];
  busy: boolean;
  auto: AutoMode;
  stopping: boolean;
  title: string;
  detail: string;
}

const ALL = Array.from({ length: 49 }, (_, i) => i + 1);
const INTRO = {
  title: "大衍之数五十，其用四十有九",
  detail: "一策横置于上象太极，静心默念所问，而后分蓍。",
};

export class RitualController {
  private center = [...ALL];
  private left: number[] = [];
  private right: number[] = [];
  private aside = 0; // the 挂一 stalk
  private remL: number[] = [];
  private remR: number[] = [];
  private bundlesL: number[][] = [];
  private bundlesR: number[][] = [];
  private leftCount = 0;
  private generation = 0;
  private speed = 1;
  private state: Snapshot = {
    nextStep: 0,
    activeStep: null,
    change: 0,
    history: [],
    lines: [],
    busy: false,
    auto: null,
    stopping: false,
    ...INTRO,
  };

  constructor(
    private stage: Stage,
    private emit: (s: Snapshot) => void,
  ) {
    emit({ ...this.state });
  }

  private set(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    this.emit(this.state);
  }

  /** 单步演示: perform exactly one operation. */
  async step() {
    if (this.state.busy) return;
    if (this.state.lines.length === 6) return this.reset();
    this.speed = 1;
    const gen = this.generation;
    this.set({ busy: true });
    await this.perform(gen);
    if (gen === this.generation) this.set({ busy: false });
  }

  async castLine() {
    await this.run("line");
  }

  async castHexagram() {
    await this.run("hexagram");
  }

  stop() {
    if (this.state.auto) this.set({ stopping: true });
  }

  dispose() {
    this.generation++;
    this.stage.cancel();
    this.state = { ...this.state, busy: false, auto: null, stopping: true, activeStep: null };
  }

  private async run(mode: "line" | "hexagram") {
    if (this.state.busy) return;
    if (this.state.lines.length === 6) await this.reset();
    this.speed = mode === "line" ? 0.38 : 0.25;
    const gen = this.generation;
    const goal = mode === "line" ? this.state.lines.length + 1 : 6;
    this.set({ busy: true, auto: mode, stopping: false });
    while (this.state.lines.length < goal && !this.state.stopping) {
      if (!(await this.perform(gen))) return;
      // a breath between lines so each result can be read
      const lineDone = this.state.nextStep === 0 && this.state.change === 0;
      await this.stage.wait(lineDone ? 0.9 : 0.08);
      if (gen !== this.generation) return;
    }
    this.set({ busy: false, auto: null, stopping: false });
  }

  async reset() {
    const gen = ++this.generation;
    this.stage.cancel();
    this.center = [...ALL];
    this.left = [];
    this.right = [];
    this.aside = 0;
    this.remL = [];
    this.remR = [];
    this.bundlesL = [];
    this.bundlesR = [];
    this.clearMarkers(true);
    this.stage.hexagram.setLines([]);
    this.set({
      nextStep: 0,
      activeStep: null,
      change: 0,
      history: [],
      lines: [],
      busy: true,
      auto: null,
      stopping: false,
      ...INTRO,
    });
    await this.stage.move(mound(this.center, 0), { duration: 0.9, stagger: 0.006, arc: 0.7 });
    if (gen === this.generation) this.set({ busy: false });
  }

  private clearMarkers(tray: boolean) {
    const keys: MarkerKey[] = ["heaven", "earth", "human", "countL", "countR"];
    if (tray) keys.push("tray0", "tray1", "tray2");
    keys.forEach((k) => this.stage.setMarker(k, ""));
  }

  private async perform(gen: number): Promise<boolean> {
    const step = this.state.nextStep;
    this.set({ activeStep: step });
    const ops = [this.divide, this.hangOne, this.countByFours, this.gatherRemainders];
    const ok = await ops[step].call(this, gen);
    if (ok) this.set({ activeStep: null });
    return ok;
  }

  /** 分二 — regather if needed, then split into heaven and earth. */
  private async divide(gen: number): Promise<boolean> {
    const s = this.speed;
    const { change, lines } = this.state;
    const newLine = change === 0 && lines.length > 0;

    if (newLine || change > 0) {
      this.clearMarkers(newLine);
      // ordered left → right so the heaps close without crossing
      this.center = newLine ? [...ALL] : [...[...this.bundlesL].reverse().flat(), ...this.bundlesR.flat()];
      this.bundlesL = [];
      this.bundlesR = [];
      this.set({
        history: newLine ? [] : this.state.history,
        title: newLine ? "合蓍 · 复归四十九" : `合蓍 · 余策 ${this.center.length}`,
        detail: newLine ? "收回全部蓍策，起下一爻。" : "归奇之策不复用，余策合而再分。",
      });
      await this.stage.move(mound(this.center, 0), { duration: 0.9 * s, stagger: 0.008 * s, arc: 0.9 });
      if (gen !== this.generation) return false;
    }

    const total = this.center.length;
    this.leftCount = splitStalks(total);
    this.left = this.center.slice(0, this.leftCount);
    this.right = this.center.slice(this.leftCount);
    this.center = [];
    this.set({
      title: `分二 · 以象两仪`,
      detail: `${total} 策信手中分：左(天) ${this.left.length} · 右(地) ${this.right.length}`,
    });
    await this.stage.move([...mound(this.left, -PILE_X), ...mound(this.right, PILE_X)], {
      duration: 1.15 * s,
      stagger: 0.006 * s,
      arc: 0.55,
    });
    if (gen !== this.generation) return false;
    this.stage.setMarker("heaven", `天 ${this.left.length}`);
    this.stage.setMarker("earth", `地 ${this.right.length}`);
    this.set({ nextStep: 1 });
    return true;
  }

  /** 挂一 — take one from the right heap. */
  private async hangOne(gen: number): Promise<boolean> {
    const s = this.speed;
    this.aside = this.right.shift()!;
    this.set({ title: "挂一 · 以象三才", detail: "自右策取一，悬置于天地之间，象人。" });
    await Promise.all([
      this.stage.move([[this.aside, hung(this.aside)]], { duration: 1.1 * s, arc: 1.5 }),
      this.stage.move(mound(this.right, PILE_X), { duration: 0.7 * s, delay: 0.3 * s, arc: 0.1 }),
    ]);
    if (gen !== this.generation) return false;
    this.stage.setMarker("earth", `地 ${this.right.length}`);
    this.stage.setMarker("human", "人 1");
    this.set({ nextStep: 2 });
    return true;
  }

  /** 揲四 — peel bundles of four, left heap first, then right. */
  private async countByFours(gen: number): Promise<boolean> {
    const s = this.speed;
    this.set({ title: "揲四 · 以象四时", detail: "四策一揲，先左后右，余数留于原处。" });

    const peel = (ids: number[], side: -1 | 1, startDelay: number) => {
      // count from the outer edge inwards; what is left stays near the middle
      const ordered = side === -1 ? [...ids] : [...ids].reverse();
      const rem = ordered.length % 4 || 4;
      const n = (ordered.length - rem) / 4;
      const bundles = Array.from({ length: n }, (_, k) => ordered.slice(k * 4, k * 4 + 4));
      const rest = ordered.slice(n * 4);
      const gap = 0.2 * s;
      const moves = bundles.map((b, k) =>
        this.stage.move(bundle(b, side, k), { duration: 0.85 * s, delay: startDelay + k * gap, arc: 0.85 }),
      );
      moves.push(
        this.stage.move(remainder(rest, side), { duration: 0.7 * s, delay: startDelay + n * gap, arc: 0.25 }),
      );
      return { bundles, rest, moves, end: startDelay + n * gap + 0.35 * s };
    };

    const l = peel(this.left, -1, 0);
    const r = peel(this.right, 1, l.end);
    this.bundlesL = l.bundles;
    this.bundlesR = r.bundles;
    this.remL = l.rest;
    this.remR = r.rest;
    this.stage.setMarker("heaven", "");
    this.stage.setMarker("earth", "");
    await Promise.all([...l.moves, ...r.moves]);
    if (gen !== this.generation) return false;

    this.stage.setMarker("heaven", `余 ${this.remL.length}`);
    this.stage.setMarker("earth", `余 ${this.remR.length}`);
    this.stage.setMarker("countL", `左 ${l.bundles.length} 揲`);
    this.stage.setMarker("countR", `右 ${r.bundles.length} 揲`);
    this.set({
      nextStep: 3,
      detail: `左 ${l.bundles.length} 揲余 ${this.remL.length} · 右 ${r.bundles.length} 揲余 ${this.remR.length}`,
    });
    return true;
  }

  /** 归奇 — move the hung stalk and both remainders to the lacquer tray. */
  private async gatherRemainders(gen: number): Promise<boolean> {
    const s = this.speed;
    const { change } = this.state;
    const odd = [this.aside, ...this.remL, ...this.remR];
    const remaining = (this.bundlesL.length + this.bundlesR.length) * 4;
    const before = remaining + odd.length;
    const result = computeChange(before, this.leftCount);
    if (result.remaining !== remaining) throw new Error("Dayan count mismatch");

    this.clearMarkers(false);
    this.set({ title: "归奇于扐 · 以象闰", detail: `挂一与两余共 ${odd.length} 策，归入漆盘。` });
    this.stage.flash();
    await this.stage.move(traySlot(odd, change), { duration: 1.2 * s, stagger: 0.05 * s, arc: 1.2 });
    if (gen !== this.generation) return false;
    this.stage.flash();
    this.stage.setMarker(`tray${change}` as MarkerKey, `${NUM[change]}变 ${odd.length}`);
    this.stage.setMarker("countL", `左 ${this.bundlesL.length} 揲`);
    this.stage.setMarker("countR", `右 ${this.bundlesR.length} 揲`);

    const history = [...this.state.history, result];
    if (change < 2) {
      this.set({
        nextStep: 0,
        change: change + 1,
        history,
        title: `第${NUM[change]}变毕 · 余 ${remaining} 策`,
        detail: `去 ${odd.length} 策，进入第${NUM[change + 1]}变。`,
      });
      return true;
    }

    const line = lineFromRemaining(remaining);
    const lines = [...this.state.lines, line];
    const name = lineName(lines.length - 1, line.yang);
    this.stage.hexagram.setLines(lines);
    this.set({
      nextStep: 0,
      change: 0,
      history,
      lines,
      title: `三变成爻 · ${name}（${LINE_KIND[line.value]}${line.moving ? "，动爻" : ""}）`,
      detail:
        `余 ${remaining} 策 ÷ 4 = ${line.value}。` +
        (lines.length === 6 ? "六爻已备，卦成。" : `再起第${NUM[lines.length]}爻。`),
    });
    return true;
  }
}
