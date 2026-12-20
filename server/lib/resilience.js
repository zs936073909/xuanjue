// 通用稳定性原语：可取消等待、指数退避（带抖动）、熔断器。
//
// 为什么自己实现而不直接引入 cockatiel / p-retry：
//   这里只需要「超时 + 退避 + 熔断」三件小事，而且调用点都自带 AbortController
//   （要能真正中止出站 fetch 释放连接）。引入通用策略库反而要绕一层才能把
//   AbortSignal 传进去；实现保持零依赖、可单测，行为与成熟库一致：
//   - 退避带 ±25% 抖动，避免多个请求同时重试形成惊群；
//   - 熔断器在连续失败后打开一段时间，半开时只放一个探测请求。

export function abortError(message = 'aborted') {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

/** 可被 AbortSignal 中断的 sleep */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortError());
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** 第 attempt 次重试前的等待时间（attempt 从 0 开始） */
export function backoffDelay(attempt, base = 200, max = 2000) {
  const exp = Math.min(max, base * Math.pow(2, Math.max(0, attempt)));
  return Math.round(exp * (0.75 + Math.random() * 0.5));
}

export class CircuitBreaker {
  /**
   * @param {{failureThreshold?:number, openMs?:number, now?:()=>number}} opts
   */
  constructor(opts = {}) {
    this.failureThreshold = opts.failureThreshold || 3;
    this.openMs = opts.openMs || 30000;
    this.now = opts.now || Date.now;
    this.state = 'closed'; // closed | open | half-open
    this.failures = 0;
    this.openedUntil = 0;
  }

  /** 是否允许发起请求；熔断打开期间直接拒绝（半开时放行探测） */
  canPass() {
    if (this.state === 'open') {
      if (this.now() >= this.openedUntil) {
        this.state = 'half-open';
        return true;
      }
      return false;
    }
    return true;
  }

  onSuccess() {
    this.failures = 0;
    this.state = 'closed';
    this.openedUntil = 0;
  }

  onFailure() {
    this.failures += 1;
    if (this.state === 'half-open' || this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedUntil = this.now() + this.openMs;
    }
  }

  status() {
    return {
      state: this.state,
      failures: this.failures,
      retryAfterMs: this.state === 'open' ? Math.max(0, this.openedUntil - this.now()) : 0
    };
  }

  reset() {
    this.state = 'closed';
    this.failures = 0;
    this.openedUntil = 0;
  }
}
