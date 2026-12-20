// classics.js — 玄决古籍知识库与前端 RAG 检索模块（v0.3）
// 说明：
//   1. 数据全部来自本地 JSON，不依赖外部 API。
//   2. 加载一律异步（异步 XHR → fetch → Node fs），不再用同步 XHR：
//      索引 + 全量古籍 JSON 是 MB 级，同步拉取会把主线程卡死。
//   3. 首次加载索引后，对已加载段落建立倒排索引（tags + scenario + board_features + text）。
//   4. 加载失败置哨兵（_indexFailed / _bookFailed[id] / _fullFailed[id]），不再无限重试。
//   5. 同步 API（search / loadBook / searchInBook）读内存缓存；需要等数据的调用方用
//      searchAsync / loadIndex 返回的 Promise。全量加载分批进行，批与批之间让出事件循环。
(function(global){
  'use strict';

  const BASE = 'data/classics/';
  const LOAD_BATCH = 3;         // 全量加载每批本数，批间让出事件循环

  // 内部状态
  let _index = null;            // 索引对象
  let _indexPromise = null;     // 索引加载中的 Promise（同一时刻只发一次请求）
  let _indexFailed = false;     // 索引加载失败哨兵
  const _books = {};            // bookId -> bookData
  const _bookPromises = {};     // bookId -> 加载中的 Promise
  const _bookFailed = {};       // bookId -> 加载失败哨兵
  const _loadedIds = new Set(); // 已加载的 bookId
  let _allLoaded = false;       // 是否已全量加载
  let _allPromise = null;       // 全量加载中的 Promise
  const _inverted = {};         // token -> { passageId -> score }
  const _metaById = {};         // bookId -> meta
  const _metaByTitle = {};      // title -> meta
  const _fullPromises = {};     // bookId -> 全文加载中的 Promise
  const _fullFailed = {};       // bookId -> 全文加载失败哨兵

  // ---------- 环境工具 ----------
  function _env() {
    return (typeof window !== 'undefined' ? window : global) || {};
  }

  // 同步读盘只留给既无 XHR 也无 fetch 的环境（Node 单测）；
  // 浏览器里绝不走同步加载 —— 同步 XHR 会卡住主线程。
  function _loadTextSyncNode(url) {
    const g = _env();
    if (typeof g.XMLHttpRequest !== 'undefined' || typeof g.fetch === 'function') return null;
    if (typeof require !== 'undefined') {
      try {
        const fs = require('fs');
        const path = require('path');
        // url 形如 'data/classics/index.json'，以 classics.js 所在目录 ../ 为基准
        const base = path.dirname(__filename);
        const abs = path.resolve(base, '..', url);
        if (fs.existsSync(abs)) return fs.readFileSync(abs, 'utf8');
      } catch (e) {
        // 降级
      }
    }
    return null;
  }

  // 异步加载文本：异步 XHR → fetch → Node fs（均失败返回 null，由调用方置哨兵）
  function _loadTextAsync(url) {
    const g = _env();
    if (typeof g.XMLHttpRequest !== 'undefined') {
      return new Promise((res) => {
        try {
          const xhr = new g.XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.onload = () => {
            res(((xhr.status >= 200 && xhr.status < 300) || xhr.status === 0) ? xhr.responseText : null);
          };
          xhr.onerror = () => res(null);
          xhr.send(null);
        } catch (e) { res(null); }
      });
    }
    if (typeof g.fetch === 'function') {
      return g.fetch(url)
        .then((r) => (r && r.ok ? r.text() : null))
        .catch(() => null);
    }
    return Promise.resolve(_loadTextSyncNode(url));
  }

  // ---------- 索引与元数据 ----------
  function _buildMetaMap() {
    if (!_index || !_index.books) return;
    _index.books.forEach(b => {
      _metaById[b.id] = b;
      _metaByTitle[b.title] = b;
    });
  }

  function _metaOfPassage(p) {
    return _metaById[p._bookId] || _metaByTitle[p.book] || null;
  }

  // ---------- 分词 ----------
  function _tokenize(str) {
    if (str === null || str === undefined) return [];
    const s = String(str).toLowerCase();
    const out = [];
    // 中文字符单独成词
    const chinese = s.match(/[\u4e00-\u9fa5]/g);
    if (chinese) out.push(...chinese);
    // 英文/数字连续成词
    const other = s.replace(/[\u4e00-\u9fa5]/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
    out.push(...other);
    return out;
  }

  // ---------- 倒排索引 ----------
  function _addPassageToIndex(p) {
    const fields = [
      { val: p.tags, weight: 5 },
      { val: p.board_features, weight: 4 },
      { val: p.scenario, weight: 4 },
      { val: p.chapter, weight: 3 },
      { val: p.book, weight: 2 },
      { val: p.text, weight: 1 },
      { val: p.comment, weight: 1 }
    ];
    fields.forEach(f => {
      const arr = Array.isArray(f.val) ? f.val : [f.val];
      arr.forEach(item => {
        _tokenize(item).forEach(tok => {
          if (!_inverted[tok]) _inverted[tok] = {};
          if (!_inverted[tok][p.id]) _inverted[tok][p.id] = 0;
          _inverted[tok][p.id] += f.weight;
        });
      });
    });
  }

  function _addBookToIndex(bookData) {
    if (!bookData || !Array.isArray(bookData.passages)) return;
    bookData.passages.forEach(p => {
      p._bookId = bookData.id;
      _addPassageToIndex(p);
    });
  }

  function _allPassages() {
    const list = [];
    Object.values(_books).forEach(b => {
      if (b.passages) list.push(...b.passages);
    });
    return list;
  }

  // Node 单测环境：同步把全部古籍读进内存（无 XHR/fetch 时才生效）
  function _loadAllBooksSyncNode() {
    const idx = loadIndex();
    if (!idx || typeof idx.then === 'function' || !idx.books) return false;
    idx.books.forEach((b) => { loadBook(b.id); });
    _allLoaded = true;
    return true;
  }

  // 全量加载（异步分批）：每批 LOAD_BATCH 本，批与批之间让出事件循环，
  // 避免一次性 parse 7MB JSON 造成长时间卡顿。单本失败由 _bookFailed 哨兵兜住，不重试。
  function loadAllBooks() {
    if (_allLoaded) return Promise.resolve(true);
    if (_allPromise) return _allPromise;
    _allPromise = Promise.resolve(loadIndex()).then((idx) => {
      if (!idx || !Array.isArray(idx.books)) return false;
      const books = idx.books;
      let i = 0;
      const next = () => {
        if (i >= books.length) { _allLoaded = true; return true; }
        const slice = books.slice(i, i + LOAD_BATCH);
        i += LOAD_BATCH;
        return Promise.all(slice.map((b) => Promise.resolve(loadBook(b.id)))).then(() => {
          return new Promise((res) => setTimeout(res, 0)).then(next);
        });
      };
      return next();
    }).catch(() => false);
    return _allPromise;
  }

  // ---------- 公共 API ----------

  /**
   * 加载古籍索引 index.json
   * 已加载 → 返回索引对象；加载中 → 返回同一个 Promise；
   * 加载失败过 → 返回 null（哨兵，不再重试）。
   */
  function loadIndex() {
    if (_index) return _index;
    if (_indexFailed) return null;
    const text = _loadTextSyncNode(BASE + 'index.json');
    if (text) {
      try {
        _index = JSON.parse(text);
        _buildMetaMap();
        return _index;
      } catch (e) {
        _indexFailed = true;
        return null;
      }
    }
    if (!_indexPromise) {
      _indexPromise = _loadTextAsync(BASE + 'index.json').then((t) => {
        if (!t) { _indexFailed = true; return null; }
        try {
          _index = JSON.parse(t);
          _buildMetaMap();
          return _index;
        } catch (e) {
          _indexFailed = true;
          return null;
        }
      });
    }
    return _indexPromise;
  }

  /**
   * 加载某一本古籍全部段落
   * @param {string} bookId
   * @returns {Object|null|Promise}
   */
  function loadBook(bookId) {
    if (_books[bookId]) return _books[bookId];
    if (_bookFailed[bookId]) return null;
    const meta = _metaById[bookId];
    if (!meta) return null;
    const url = BASE + meta.shushu + '/' + bookId + '.json';
    const text = _loadTextSyncNode(url);
    if (text) {
      try {
        const data = JSON.parse(text);
        _books[bookId] = data;
        _loadedIds.add(bookId);
        _addBookToIndex(data);
        return data;
      } catch (e) {
        _bookFailed[bookId] = true;
        return null;
      }
    }
    if (!_bookPromises[bookId]) {
      _bookPromises[bookId] = _loadTextAsync(url).then((t) => {
        if (!t) { _bookFailed[bookId] = true; return null; }
        try {
          const data = JSON.parse(t);
          _books[bookId] = data;
          _loadedIds.add(bookId);
          _addBookToIndex(data);
          return data;
        } catch (e) {
          _bookFailed[bookId] = true;
          return null;
        }
      });
    }
    return _bookPromises[bookId];
  }

  /**
   * 检索古籍段落
   * @param {Object} opts
   *   shushu: string|string[]  术数分类（六爻/八字/梅花/大六壬/小六壬/塔罗）
   *   scenario: string         场景关键字
   *   board_features: string|string[] 盘面特征关键字
   *   query: string            自由关键词
   *   limit: number            返回条数上限（默认 20）
   * @returns {Array} passages
   */
  function search(opts) {
    opts = opts || {};
    if (!_index) loadIndex();
    if (!_index) return [];

    // 若使用 query 检索或按盘面特征检索，需要全量加载并建索引。
    // 浏览器里不能同步拉 7MB JSON：这里只发起异步分批加载并返回空，
    // 需要结果的调用方请用 searchAsync（await 后再取结果）。
    const hasQuery = !!(opts.query && String(opts.query).trim());
    const hasBoardFeatures = !!(opts.board_features && (Array.isArray(opts.board_features) ? opts.board_features.length : true));
    if ((hasQuery || hasBoardFeatures) && !_allLoaded) {
      if (!_loadAllBooksSyncNode()) { loadAllBooks(); return []; }
    }

    let pool = _allPassages();
    if (!pool.length) return [];

    // 按术数过滤
    if (opts.shushu) {
      const ss = Array.isArray(opts.shushu) ? opts.shushu : [opts.shushu];
      pool = pool.filter(p => {
        const meta = _metaOfPassage(p);
        if (!meta) return false;
        return ss.some(s => meta.shushu === s || meta.title === s || meta.id === s);
      });
    }

    // 按场景过滤
    if (opts.scenario) {
      const sc = String(opts.scenario);
      pool = pool.filter(p => p.scenario && p.scenario.includes(sc));
    }

    // 盘面特征加权评分：board_features 命中 +4，tags 命中 +3
    const bfKeys = opts.board_features
      ? (Array.isArray(opts.board_features) ? opts.board_features : [opts.board_features]).filter(Boolean)
      : [];
    const bfScores = {};
    if (bfKeys.length) {
      pool.forEach(p => {
        let s = 0;
        const pf = Array.isArray(p.board_features) ? p.board_features : [];
        const pt = Array.isArray(p.tags) ? p.tags : [];
        bfKeys.forEach(k => {
          const kw = String(k);
          if (pf.some(f => String(f).includes(kw))) s += 4;
          if (pt.some(t => String(t).includes(kw))) s += 3;
        });
        bfScores[p.id] = s;
      });
    }

    // 按 query 倒排评分 + 盘面特征评分排序
    if (hasQuery) {
      const qTokens = _tokenize(opts.query);
      const scores = {};
      qTokens.forEach(tok => {
        const hit = _inverted[tok];
        if (!hit) return;
        Object.keys(hit).forEach(id => {
          scores[id] = (scores[id] || 0) + hit[id];
        });
      });
      // 保留 query 命中或盘面特征命中的段落，盘面特征命中可补足 query 未覆盖处
      pool = pool.filter(p => (scores[p.id] || 0) > 0 || (bfScores[p.id] || 0) > 0);
      pool.sort((a, b) => ((scores[b.id] || 0) + (bfScores[b.id] || 0)) - ((scores[a.id] || 0) + (bfScores[a.id] || 0)));
    } else if (bfKeys.length) {
      // 无 query 时仅按盘面特征评分排序
      pool = pool.filter(p => (bfScores[p.id] || 0) > 0);
      pool.sort((a, b) => (bfScores[b.id] || 0) - (bfScores[a.id] || 0));
    }

    const limit = Number(opts.limit) || 20;
    return pool.slice(0, limit);
  }

  /**
   * 检索古籍段落（异步版）：先等索引（必要时等全量古籍分批加载完）再检索。
   * 浏览器里 query / board_features 检索必须走这里 —— 同步版在数据未就绪时只返回空数组。
   * @param {Object} opts 同 search
   * @returns {Promise<Array>} passages
   */
  function searchAsync(opts) {
    opts = opts || {};
    const hasQuery = !!(opts.query && String(opts.query).trim());
    const hasBoardFeatures = !!(opts.board_features && (Array.isArray(opts.board_features) ? opts.board_features.length : true));
    const ready = hasQuery || hasBoardFeatures ? loadAllBooks() : Promise.resolve(loadIndex());
    return Promise.resolve(ready).then(() => search(opts)).catch(() => []);
  }

  /**
   * 按术数类型从盘面结果中提取特征关键词数组
   * 用于 RAG 检索时对古籍段落做盘面特征加权
   * @param {string} shushu 术数名称（六爻/大六壬/八字/梅花易数/小六壬/塔罗）
   * @param {Object} result 排盘结果对象
   * @returns {string[]} 特征关键词数组
   */
  function extractBoardFeatures(shushu, result){
    if(!result)return [];
    const feats=[];
    try{
      if(shushu==='六爻'){
        // 用神、六亲、世应、空亡、月破、动爻、日辰生克
        if(result.yongShen&&result.yongShen.target)feats.push(result.yongShen.target);
        if(result.yaos)result.yaos.forEach(y=>{if(y.liuQin)feats.push(y.liuQin);if(y.dong)feats.push('动爻');});
        if(result.kongWang)feats.push('空亡','旬空');
        if(result.yuePo&&result.yuePo.zhi)feats.push('月破',result.yuePo.zhi+'破');
        if(result.dayRiRelation)feats.push(result.dayRiRelation);
        if(result.benGua)feats.push(result.benGua);
        if(result.bianGua)feats.push(result.bianGua);
      }else if(shushu==='大六壬'){
        // 初传、中传、末传、天将、空亡、返吟、伏吟、类神
        if(result.sanChuan){
          feats.push('初传','中传','末传');
          if(result.sanChuan.chu&&result.sanChuan.chu.zhi)feats.push(result.sanChuan.chu.zhi);
        }
        if(result.guiRen&&result.guiRen.label)feats.push(result.guiRen.label,'贵人');
        if(result.kongWang)feats.push('空亡','旬空');
        if(result.isFuYin)feats.push('伏吟');
        if(result.isFanYin)feats.push('返吟');
        if(result.leishenName)feats.push(result.leishenName,'类神');
        if(result.geju)result.geju.forEach(g=>feats.push(g));
      }else if(shushu==='八字'){
        // 日主强弱、用神、大运、流年、流月、十神
        if(result.dayStrong!==undefined)feats.push(result.dayStrong?'身强':'身弱');
        if(result.yongShen)feats.push('用神',result.yongShen);
        if(result.dayGan)feats.push('日主'+result.dayGan);
        if(result.pillars)result.pillars.forEach(p=>{if(p.ganShen)feats.push(p.ganShen);});
        if(result.daYun&&result.daYun.length)feats.push('大运','当前大运');
        if(result.liuNian)feats.push('流年');
      }else if(shushu==='梅花易数'){
        // 体卦、用卦、体用关系、互卦、变卦
        if(result.tiGua&&result.tiGua.n)feats.push('体卦',result.tiGua.n);
        if(result.yongGua&&result.yongGua.n)feats.push('用卦',result.yongGua.n);
        if(result.rel)feats.push(result.rel,'体用');
        if(result.huGua&&result.huGua.name)feats.push('互卦',result.huGua.name);
        if(result.bianGua&&result.bianGua.name)feats.push('变卦',result.bianGua.name);
        if(result.guaName)feats.push(result.guaName);
      }else if(shushu==='小六壬'){
        // 月宫、日宫、时宫、三宫生克、问事主题
        if(result.month)feats.push('月宫'+result.month);
        if(result.day)feats.push('日宫'+result.day);
        if(result.time)feats.push('时宫'+result.time);
        if(result.detail){
          feats.push(result.detail.attr,result.detail.wx,result.detail.ji);
          if(result.detail.ji==='吉')feats.push('吉');else if(result.detail.ji==='凶')feats.push('凶');
        }
      }else if(shushu==='塔罗'){
        if(result.cards)result.cards.forEach(c=>{feats.push(c.name);if(c.up)feats.push('正位');else feats.push('逆位');});
      }
    }catch(e){}
    return feats.filter(f=>f&&typeof f==='string');
  }

  /**
   * 生成段落引用文本
   * @param {Object} passage
   * @returns {string}
   */
  function formatCitation(passage) {
    if (!passage) return '';
    const text = String(passage.text || '').replace(/\s+/g, ' ');
    return `[${passage.book || ''}·${passage.chapter || ''}] ${text}`;
  }

  // ---------- 完整阅读 ----------
  const _fullTexts = {}; // bookId -> fullTextData

  /**
   * 加载某本书的完整文本（按章节）
   * @param {string} bookId
   * @returns {Object|null|Promise} {id,title,dynasty,author,chapters:[{title,text}],total_chars}
   */
  function loadFullText(bookId) {
    if (_fullTexts[bookId]) return _fullTexts[bookId];
    if (_fullFailed[bookId]) return null;
    const url = BASE + 'fulltext/' + bookId + '.json';
    const text = _loadTextSyncNode(url);
    if (text) {
      try {
        const data = JSON.parse(text);
        _fullTexts[bookId] = data;
        return data;
      } catch (e) { _fullFailed[bookId] = true; return null; }
    }
    if (!_fullPromises[bookId]) {
      _fullPromises[bookId] = _loadTextAsync(url).then((t) => {
        if (!t) { _fullFailed[bookId] = true; return null; }
        try {
          const data = JSON.parse(t);
          _fullTexts[bookId] = data;
          return data;
        } catch (e) { _fullFailed[bookId] = true; return null; }
      });
    }
    return _fullPromises[bookId];
  }

  /**
   * 获取所有书籍列表（含元数据）
   * @returns {Array} books
   */
  function getBookList() {
    if (!_index) loadIndex();
    if (!_index) return [];
    return _index.books || [];
  }

  /**
   * 按术数分类获取书籍列表
   * @param {string} shushu
   * @returns {Array} books
   */
  function getBooksByShushu(shushu) {
    return getBookList().filter(b => b.shushu === shushu);
  }

  /**
   * 在单本书内搜索段落
   * @param {string} bookId
   * @param {string} query
   * @param {number} limit
   * @returns {Array} passages
   */
  function searchInBook(bookId, query, limit) {
    if (!_index) loadIndex();
    if (!_index) return [];
    const meta = _metaById[bookId];
    if (!meta) return [];
    if (!_books[bookId]) loadBook(bookId);
    const book = _books[bookId];
    if (!book || !book.passages) return [];
    const q = String(query || '').trim();
    if (!q) return book.passages.slice(0, limit || 50);
    const qTokens = _tokenize(q);
    const scored = book.passages.map(p => {
      let score = 0;
      qTokens.forEach(tok => {
        const hit = _inverted[tok];
        if (hit && hit[p.id]) score += hit[p.id];
      });
      return { p, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    return scored.slice(0, limit || 50).map(x => x.p);
  }

  /**
   * 获取已加载段落总数（调试用）
   */
  function loadedCount() {
    return _allPassages().length;
  }

  /**
   * 重置内部状态（调试用）
   */
  function reset() {
    _index = null;
    _indexPromise = null;
    _indexFailed = false;
    _allPromise = null;
    Object.keys(_books).forEach(k => delete _books[k]);
    Object.keys(_bookPromises).forEach(k => delete _bookPromises[k]);
    Object.keys(_bookFailed).forEach(k => delete _bookFailed[k]);
    Object.keys(_fullPromises).forEach(k => delete _fullPromises[k]);
    Object.keys(_fullFailed).forEach(k => delete _fullFailed[k]);
    Object.keys(_fullTexts).forEach(k => delete _fullTexts[k]);
    _loadedIds.clear();
    _allLoaded = false;
    _vectorReason = '';
    Object.keys(_inverted).forEach(k => delete _inverted[k]);
    Object.keys(_metaById).forEach(k => delete _metaById[k]);
    Object.keys(_metaByTitle).forEach(k => delete _metaByTitle[k]);
  }

  /**
   * 语义检索（向量知识库，走服务端 /v1/kb/search）。
   * 未登录、离线、服务端未配置嵌入 Key 或索引缺失时返回 null，调用方回退到本地关键词检索；
   * 不可用的原因记在 vectorUnavailableReason() 里，供界面明示（不静默降级）。
   * @param {string} query 自然语言查询
   * @param {{k?:number}} [opts]
   * @returns {Promise<Array|null>}
   */
  let _vectorReason = '';
  function vectorUnavailableReason() { return _vectorReason; }
  async function searchVector(query, opts) {
    const q = String(query || '').trim();
    if (!q) return null;
    const k = (opts && opts.k) || 5;
    const g = _env();
    _vectorReason = '';
    try {
      let data = null;
      if (g.Cloud && typeof g.Cloud.req === 'function') {
        // 未登录直接不发请求：/v1/kb/search 已要求登录，白打一次必然 401，
        // 还会在控制台留下一条资源错误。
        let loggedIn = true;
        try { loggedIn = typeof g.Cloud.isLoggedIn !== 'function' || g.Cloud.isLoggedIn(); } catch (e) { loggedIn = false; }
        if (!loggedIn) { _vectorReason = 'logged_out'; return null; }
        data = await g.Cloud.req('/v1/kb/search', { method: 'POST', body: { query: q, k } });
      } else if (typeof g.fetch === 'function') {
        const r = await g.fetch('/v1/kb/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: q, k })
        });
        if (!r.ok) { _vectorReason = 'http_' + r.status; return null; }
        data = await r.json();
      } else {
        _vectorReason = 'no_transport';
        return null;
      }
      if (!data || !data.ok || !Array.isArray(data.results) || !data.results.length) { _vectorReason = 'empty'; return null; }
      return data.results.map((x) => ({
        id: x.id,
        book: x.book || '',
        chapter: x.chapter || '',
        text: x.text || '',
        comment: x.comment || '',
        scenario: x.scenario || '',
        tags: Array.isArray(x.tags) ? x.tags : [],
        source: x.source || '',
        score: x.score
      })).filter((p) => p.text);
    } catch (e) {
      // 未登录/401 之外的服务端或网络错误：记录原因后回退本地检索，绝不向外抛
      _vectorReason = (e && e.status === 401) ? 'logged_out'
        : ((e && e.code) || (e && e.body && e.body.error) || (e && e.message) || 'error');
      return null;
    }
  }

  global.ClassicLibrary = {
    loadIndex,
    loadBook,
    loadFullText,
    loadAllBooks,
    getBookList,
    getBooksByShushu,
    search,
    searchAsync,
    searchVector,
    vectorUnavailableReason,
    searchInBook,
    extractBoardFeatures,
    formatCitation,
    loadedCount,
    reset
  };
})(window);
