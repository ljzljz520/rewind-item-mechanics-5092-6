/*
 * RewindApp — 交互界面控制器（依赖全局 RewindCore；无构建、无外部资源）
 */
(function () {
  'use strict';
  const C = window.RewindCore;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const S = {
    w: C.createAppWorld(),
    ui: {
      tab: 'history',
      sel: { kind: 'obj', uid: C.BOX_UID },
      cpTick: null,
      cmp: 'start',
      shopClock: 2,
      playing: true,
      speed: 800,
      scroll: {}
    },
    lasso: null,
    toastTimer: null
  };
  window.RewindApp = { S, reset: resetAll, render, runBox: (inp) => C.runBoxScenario(inp || {}) };

  const TYPE_LABEL = {
    INIT: '初始化', INIT_WORLD: '世界启动', MOVE: '归属移动', FORM: '形态恢复',
    MONEY: '付款移动', MONEY_WRONG_CREDIT: '错误虚增余额', COUNTER_PUBLISH: '柜台记录到达',
    REWIND: '倒带', REWIND_APPLIED: '倒带回贴完成', DEAL: '同价买卖',
    DOOR_OPEN: '开门·通行', DOOR_BLOCKED: '门前受阻', EVIDENCE_GATE: '证据不足窗口',
    DECISION_OPEN: '抉择时刻', CHOICE_COMPENSATE: '补偿交易', CHOICE_REFUSE: '拒绝跨越',
    WRONG_MINT: '错误复制身份', WRONG_PASS: '错误直授通行', WRONG_MONEY: '错误补偿款',
    WRONG_UNDO: '撤销错误补偿', B_TURN_BACK: '买家折返', PATROL_HOLD: '巡检继续',
    ACT_START: '幕次开启', JOB_ERROR: '调度错误', DOOR_PASS: '门口经过',
    SHOP_OPEN: '商铺开张', SHOP_LEND: '借阅', SHOP_RETURN: '归还',
    SHOP_VOUCHER: '寄售凭证转交', SHOP_GIFT: '转赠', SHOP_HOLD: '暂缓过户'
  };
  const ACTOR_NAME = { player: '你（玩家）', ashi: '阿拾', seller: '老贾', buyerA: '阿卯', buyerB: '阿辰', counter: '柜台', system: '系统' };
  const CID_NAME = {
    'ground:yard': '庭院地面', pedestal: '钟台基座', 'chest:chest1': '旧归档木箱',
    'bag:player': '玩家背包', 'bag:ashi': '阿拾挎包', 'bag:seller': '卖家口袋',
    'counter:tray': '柜台冻结盘', 'bag:buyerA': '阿卯行囊', 'bag:buyerB': '阿辰行囊',
    'door:east': '东门', 'beyond:east': '门后通道',
    'shelf:1': '陈列柜·壹号', 'shelf:2': '陈列柜·贰号'
  };
  const WORLD_CIDS = new Set(['ground:yard', 'pedestal', 'chest:chest1', 'counter:tray', 'door:east', 'beyond:east', 'shelf:1', 'shelf:2']);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function actorName(a) { return ACTOR_NAME[a] || (a ? a : ''); }
  function cidName(c) { return CID_NAME[c] || c; }
  function targetLabel(t) {
    if (!t) return '未选择';
    if (t.kind === 'obj') { const o = S.w.objects.get(t.uid); return o ? o.name + ' ' + o.marker : t.uid; }
    return cidName(t.cid);
  }
  function targetKeyOf(t) { return t.kind === 'obj' ? 'obj:' + t.uid : 'ctr:' + t.cid; }
  function currentSelKey() { return S.ui.sel ? targetKeyOf(S.ui.sel) : null; }

  function toast(msg, bad) {
    let el = $('#toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => { el.className = ''; }, 3200);
  }

  /* ============================ 时钟 ============================ */
  let clockTimer = null;
  function startClock() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      if (S.ui.playing && !S.w.gate) C.step(S.w);
      render();
    }, S.ui.speed);
  }

  function resetAll() {
    S.w = C.createAppWorld();
    S.ui.sel = { kind: 'obj', uid: C.BOX_UID };
    S.ui.cpTick = null;
    S.ui.shopClock = 2;
    S.ui.tab = 'history';
    S.ui.scroll = {};
    syncTabButtons();
    render();
    toast('场景已重置：世界时钟从第 0 拍重新启动');
  }

  /* ============================ 场景渲染 ============================ */
  function bagChips(cid) {
    const c = S.w.containers.get(cid);
    if (!c || !c.items.length) return '<span class="bag-chip" style="opacity:.5">空</span>';
    return c.items.map((uid) => {
      const o = S.w.objects.get(uid);
      const cls = uid === C.BOX_UID ? 'chip-box' : (o.kind === 'wind-token' ? 'chip-token' : '');
      const consumed = o.form === 'consumed' ? ' chip-consumed' : '';
      return '<span class="bag-chip ' + cls + consumed + '" title="' + esc(o.name) + '">' + esc(o.marker) + (o.form === 'consumed' ? '✓' : '') + '</span>';
    }).join('');
  }

  function isGuidePulse(key) {
    const w = S.w;
    const box = w.objects.get(C.BOX_UID);
    const phase = w.market.phase;
    if (key === 'obj:' + C.BOX_UID) {
      if (box.loc.cid === 'ground:yard' && !box.history.some((h) => h.kind === 'MOVE' && h.actor === 'player')) return true;
      if (box.loc.cid === 'chest:chest1' && w.yard.ashied && !w.log.some((e) => e.kind === 'REWIND' && e.target === 'obj:' + C.BOX_UID)) return true;
    }
    if (key === 'ctr:' + C.MARKET_DOMAIN && (phase === 'B-paid' || phase === 'disputed')) return phase === 'B-paid';
    return false;
  }

  function renderScene() {
    const w = S.w;
    const selKey = currentSelKey();
    const stationLayer = $('#station-layer');
    const objectLayer = $('#object-layer');

    const personCards = [...w.people.values()].map((p) => {
      const bagCid = 'bag:' + p.id;
      const bag = w.containers.get(bagCid);
      const key = 'ctr:' + bagCid;
      const sel = selKey === key ? ' sel' : '';
      const pulse = isGuidePulse(key) ? ' guide-pulse' : '';
      const avatarChar = { player: '你', ashi: '拾', seller: '贾', buyerA: '卯', buyerB: '辰' }[p.id] || p.name[0];
      return '' +
        '<div class="station char' + sel + pulse + '" data-select="' + key + '" data-x="' + p.x + '" data-y="' + p.y + '" style="left:' + p.x + '%;top:' + p.y + '%">' +
          '<div class="st-avatar avatar-' + p.id + '">' + esc(avatarChar) + '</div>' +
          '<div class="st-name">' + esc(p.name) + '</div>' +
          '<div class="st-sub">' + esc(p.activity) + '</div>' +
          (bag ? '<div class="bag-chips">' + bagChips(bagCid) + '</div>' : '') +
        '</div>';
    }).join('');

    const stationDefs = [
      { cid: 'pedestal', title: '钟台基座', sub: '局内目标点', icon: '⚙' },
      { cid: 'chest:chest1', title: '旧归档木箱', sub: '阿拾的归档处', icon: '▤' },
      { cid: C.MARKET_DOMAIN, title: '卖家口袋', sub: '本幕唯一可倒回域', icon: '◈' },
      { cid: 'counter:tray', title: '柜台冻结盘', sub: '货款冻结 · 台账晚一拍', icon: '❖' },
      { cid: 'shelf:1', title: '陈列柜·壹号', sub: '时间商铺·代存货架', icon: '▣' },
      { cid: 'shelf:2', title: '陈列柜·贰号', sub: '时间商铺·副柜', icon: '▣' },
      { cid: 'door:east', title: w.door.open ? '东门（已开启）' : '东门（关闭）', sub: w.door.open ? '门后通道已通' : '需消耗令牌', icon: '🚪' }
    ];
    const stationCards = stationDefs.map((d) => {
      const c = w.containers.get(d.cid);
      const key = 'ctr:' + d.cid;
      const sel = selKey === key ? ' sel' : '';
      const pulse = isGuidePulse(key) ? ' guide-pulse' : '';
      let extra = '';
      if (d.cid === 'counter:tray') {
        const fb = w.money.accounts['frozen:orderB'] || 0;
        const fa = w.money.accounts['frozen:orderA'] || 0;
        extra = '<div class="bag-chips"><span class="bag-chip" style="color:#ffd98a">A冻结 ' + fa + '币</span><span class="bag-chip" style="color:#ffd98a">B冻结 ' + fb + '币</span></div>';
      } else if (d.cid === 'door:east') {
        extra = '<div class="bag-chips">' +
          '<span class="bag-chip ' + (w.passes.buyerA ? 'chip-token' : '') + '">阿卯' + (w.passes.buyerA ? '✓通行' : '—') + '</span>' +
          '<span class="bag-chip ' + (w.passes.buyerB ? 'chip-token' : '') + '">阿辰' + (w.passes.buyerB ? '✓通行' : '—') + '</span></div>';
      } else {
        extra = '<div class="bag-chips">' + bagChips(d.cid) + '</div>';
      }
      return '' +
        '<div class="station station-card' + sel + pulse + '" data-select="' + key + '" data-x="' + c.x + '" data-y="' + c.y + '" style="left:' + c.x + '%;top:' + c.y + '%">' +
          '<div class="st-name">' + d.icon + ' ' + esc(d.title) + '</div>' +
          '<div class="st-sub">' + esc(d.sub) + '</div>' + extra +
        '</div>';
    }).join('');

    const worldObjs = [...w.objects.values()].filter((o) => WORLD_CIDS.has(o.loc.cid));
    const colocate = {};
    for (const o of worldObjs) (colocate[o.loc.cid] = colocate[o.loc.cid] || []).push(o);
    const objectTokens = worldObjs.map((o) => {
      const group = colocate[o.loc.cid];
      const idx = group.indexOf(o);
      const shift = group.length > 1 ? (idx - (group.length - 1) / 2) * 5 : 0;
      const c = w.containers.get(o.loc.cid);
      const ox = c.x + shift;
      const key = 'obj:' + o.uid;
      const sel = selKey === key ? ' sel' : '';
      const pulse = isGuidePulse(key) ? ' guide-pulse' : '';
      const kindCls = o.uid === C.BOX_UID ? 'marker-box'
        : (o.kind === 'wind-token' ? (o.uid.indexOf('COPY') >= 0 ? 'marker-copy' : 'marker-token')
        : (o.kind === 'loan-copy' ? 'marker-loan'
        : (o.kind === 'consign-voucher' ? 'marker-voucher'
        : (o.kind === 'cabinet-key' ? 'marker-key' : 'marker-token'))));
      const consumed = o.form === 'consumed' ? ' consumed' : '';
      const rwTag = w.lastRewind && w.lastRewind.moves && w.lastRewind.moves.some((m) => m.uid === o.uid) ? '<span class="rewind-tag">RW</span>' : '';
      return '' +
        '<div class="obj-token ' + kindCls + consumed + sel + pulse + '" data-select="' + key + '" data-x="' + ox + '" data-y="' + c.y + '" style="left:' + ox + '%;top:' + c.y + '%">' +
          rwTag +
          '<div class="obj-marker">' + esc(o.marker) + '</div>' +
          '<div class="obj-label">' + esc(o.name.replace(/·.*/, '')) + '</div>' +
        '</div>';
    }).join('');

    stationLayer.innerHTML = personCards + stationCards;
    objectLayer.innerHTML = objectTokens;
    $('#gate-badge').hidden = !w.gate;
    $('#clock-tick').textContent = '第 ' + w.tick + ' 拍';
    const mm = String(Math.floor(w.tick / 60)).padStart(2, '0');
    const ss = String(w.tick % 60).padStart(2, '0');
    $('#clock-time').textContent = 'T+' + mm + ':' + ss;
    $('#btn-play').textContent = S.ui.playing ? '⏸ 暂停时钟' : '▶ 继续时钟';
  }

  /* ============================ 面板：归属历史 ============================ */
  function renderHistoryPanel() {
    const t = S.ui.sel;
    if (!t) { $('#panel-history').innerHTML = '<p class="sub">在场景中点击或圈定一个物件，即可读出归属历史。</p>'; return; }
    let head = '';
    let items = [];
    if (t.kind === 'obj') {
      const o = S.w.objects.get(t.uid);
      const cls = o.uid === C.BOX_UID ? 'm-box' : 'm-token';
      head = '<div class="sel-head"><div class="sel-marker ' + cls + '">' + esc(o.marker) + '</div>' +
        '<div><div class="sh-title">' + esc(o.name) + ' <span class="badge info mono">' + esc(o.uid) + '</span></div>' +
        '<div class="sh-meta">当前位置：' + esc(cidName(o.loc.cid)) + ' ｜ 形态：' + esc(o.form) +
        (o.singleton ? ' ｜ 唯一身份（倒带前后同一标记）' : '') + '</div></div></div>';
      items = o.history.slice().sort((a, b) => a.seq - b.seq);
    } else {
      const c = S.w.containers.get(t.cid);
      head = '<div class="sel-head"><div class="sel-marker m-ctr">◈</div><div>' +
        '<div class="sh-title">' + esc(c.name) + ' <span class="badge info mono">' + esc(c.id) + '</span></div>' +
        '<div class="sh-meta">当前成员：' + (c.items.length ? c.items.map((u) => { const o = S.w.objects.get(u); return esc(o.marker + ' ' + o.name); }).join('、') : '空') + '</div></div></div>';
      items = S.w.log.filter((e) =>
        (e.kind === 'MOVE' && (e.from === t.cid || e.to === t.cid)) ||
        (e.kind === 'REWIND' && e.target === 'ctr:' + t.cid) ||
        (e.kind === 'REWIND_APPLIED' && false));
    }

    const latestRewindK = (() => {
      if (t.kind !== 'obj') return null;
      const rws = items.filter((h) => h.kind === 'REWIND');
      return rws.length ? rws[rws.length - 1].checkpoint : null;
    })();

    const html = head +
      '<h3>归属历史（只追加，不删除）</h3>' +
      (items.length ? '<ul class="timeline">' + items.map((ev) => tlItem(ev, latestRewindK)).join('') + '</ul>'
        : '<p class="sub">尚无归属事件。</p>') +
      '<div class="scope-note">读法：每条记录都带拍点与行为人；倒带会追加 <b>REWIND</b> 并把同一身份回贴到历史拍点，' +
      '晚于回贴点的域外持有记录（如阿拾把箱子放入木箱、买家接过令牌）仍然保留，用来解释最后归属。</div>';
    $('#panel-history').innerHTML = html;
  }

  function tlItem(ev, latestRewindK) {
    const kind = ev.kind;
    const isRw = kind === 'REWIND' || kind === 'REWIND_APPLIED';
    const isBad = ['WRONG_MINT', 'WRONG_PASS', 'WRONG_MONEY', 'DOOR_BLOCKED'].includes(kind);
    const isGood = ['CHOICE_COMPENSATE', 'CHOICE_REFUSE', 'DOOR_OPEN'].includes(kind);
    const dotText = isRw ? 'RW' : (kind === 'MONEY' ? '¥' : (kind === 'COUNTER_PUBLISH' ? '账' : '•'));
    const flow = (ev.from || ev.to) ? '<div class="tl-flow">' + esc(cidName(ev.from)) + ' → ' + esc(cidName(ev.to)) + '</div>' : '';
    const detail = ev.detail || ev.text || '';
    const tags = [];
    if (kind === 'REWIND') tags.push('<span class="mini-tag domain">倒带域：' + esc(ev.domain || ev.target) + '｜回到第 ' + ev.checkpoint + ' 拍</span>');
    if (kind === 'REWIND_APPLIED') tags.push('<span class="mini-tag">回贴身份：' + esc((ev.restored || []).join('、')) + '</span><span class="mini-tag keep">保留域外记录 ' + ev.outsideCount + ' 条</span>');
    if (ev.rewindId) tags.push('<span class="mini-tag domain">' + esc(ev.rewindId) + ' 回贴</span>');
    if (latestRewindK != null && ev.tick > latestRewindK && kind !== 'REWIND') tags.push('<span class="mini-tag keep">晚于回贴点 · 保留记录</span>');
    if (kind === 'MOVE' && ev.reason === 'rewind-restore') tags.push('<span class="mini-tag domain">同一身份恢复，未复制</span>');
    return '<li class="tl-item' + (isRw ? ' is-rewind' : '') + (isBad ? ' is-bad' : '') + (isGood ? ' is-good' : '') + '">' +
      '<div class="tl-dot">' + dotText + '</div>' +
      '<div class="tl-body"><div class="tl-line1">' +
        '<span class="tl-tick">t=' + ev.tick + '</span>' +
        '<span class="tl-type">' + esc(TYPE_LABEL[kind] || kind) + '</span>' +
        (ev.actor ? '<span class="tl-actor">@' + esc(actorName(ev.actor)) + '</span>' : '') +
        (ev.uid ? '<span class="badge info mono">' + esc(ev.uid) + '</span>' : '') +
      '</div>' + flow +
      (detail ? '<div class="tl-detail">' + esc(detail) + '</div>' : '') +
      (tags.length ? '<div class="tl-tagrow">' + tags.join('') + '</div>' : '') +
      '</div></li>';
  }

  /* ============================ 面板：倒带 ============================ */
  function renderRewindPanel() {
    const t = S.ui.sel;
    const w = S.w;
    if (!t) { $('#panel-rewind').innerHTML = '<p class="sub">先在场景中圈定一个物件或容器。</p>'; return; }
    const cps = C.checkpointsFor(w, t);
    if (S.ui.cpTick == null || !cps.some((c) => c.tick === S.ui.cpTick)) {
      if (t.kind === 'ctr' && t.cid === C.MARKET_DOMAIN && w.market.beforeBTick != null) S.ui.cpTick = w.market.beforeBTick;
      else if (t.kind === 'obj' && t.uid === C.BOX_UID && w.yard.homeTick != null) S.ui.cpTick = w.yard.homeTick;
      else S.ui.cpTick = cps.length ? cps[cps.length - 1].tick : 0;
    }
    const lockedMarket = t.kind === 'ctr' && t.cid === C.MARKET_DOMAIN && w.market.started && (w.market.phase === 'B-paid' || w.market.phase === 'disputed');
    const scopeText = t.kind === 'ctr' && t.cid === C.MARKET_DOMAIN
      ? '本幕倒带回域绑定【卖家口袋】：只能回贴口袋的成员历史；柜台台账、买家行囊、东门记录都在域外，只保留不回滚。'
      : (t.kind === 'obj' && t.uid === C.BOX_UID
        ? '倒带箱自身的可倒带属性（位置/形态）有逐拍历史；回贴使用同一身份标记 ⑦，不会铸造第二个箱子。'
        : '该目标的可倒带属性已保存历史；倒带为域内回贴，世界时钟与其他角色继续前进。');

    const report = w.lastRewind;
    $('#panel-rewind').innerHTML =
      '<h2>圈定倒转</h2><p class="sub">目标：<b>' + esc(targetLabel(t)) + '</b>（' + esc(targetKeyOf(t)) + '）</p>' +
      '<div class="scope-note' + (lockedMarket ? ' locked' : '') + '">' + esc(scopeText) + '</div>' +
      '<h3>选择回贴拍点</h3><div class="cp-list">' +
      cps.slice().reverse().map((c) =>
        '<button type="button" class="cp-item' + (c.tick === S.ui.cpTick ? ' sel' : '') + '" data-act="cp-pick" data-arg="' + c.tick + '">' +
          '<span class="cp-radio"></span><span class="cp-main"><span class="cp-title">第 ' + c.tick + ' 拍</span>' +
          '<div class="cp-meta">' + esc(c.label) + '</div></span></button>').join('') +
      '</div>' +
      '<button class="btn btn-teal" data-act="do-rewind" style="width:100%;padding:11px;font-size:14px">⏪ 倒转到第 ' + S.ui.cpTick + ' 拍（同一身份回贴）</button>' +
      (report ? '<div class="scope-note" style="margin-top:12px">最近倒带 ' + esc(report.rwId) + ' → 第 ' + report.checkpoint + ' 拍：回贴移动 ' + report.moves.length + ' 项；' +
        '域外保留记录 ' + report.outsideRecords.length + ' 条；域界冲突标记 ' + report.conflicts.length + ' 条。<br>' +
        (report.outsideRecords.length ? '域外记录：' + report.outsideRecords.slice(0, 6).map((r) => 't' + r.tick + ' ' + TYPE_LABEL[r.kind] + (r.to ? '→' + cidName(r.to) : '')).join('；') : '无') +
        '</div>' : '') +
      '<p class="sub" style="margin-top:10px">提示：倒带后切到「归属历史」读链，切到「核对台」看三件套与守恒。</p>';
  }

  /* ============================ 面板：商铺交付（时间商铺 · 借阅与转赠） ============================ */
  const SHOP_SAMPLE_BASE = { borrower: 'buyerA', recipient: 'buyerB', voucher_keeper: 'ashi' };

  function shopSampleCol(r, title) {
    const rowsHtml = r.rows.map((row) =>
      '<tr><td>t' + row.tick + '</td><td>' + esc(row.type) + '</td><td>' + esc(actorName(row.actor) || '—') + '</td><td>' +
      esc((row.from ? cidName(row.from) : '—') + '→' + (row.to ? cidName(row.to) : '—')) + '</td></tr>').join('');
    return '<div class="cmp-col-head">' + esc(title) + ' <span class="badge ' + (r.outcome === 'gifted' ? 'ok' : 'warn') + '">' + esc(r.outcomeLabel) + '</span></div>' +
      '<table class="cmp-table"><thead><tr><th>拍</th><th>事件</th><th>行为人</th><th>交付</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      '<div class="cmp-foot">' +
        '<span>角色交接点：<b>t' + r.handover.tick + ' ' + esc(cidName(r.handover.from)) + ' → ' + esc(cidName(r.handover.to)) + '</b></span>' +
        '<span>验收 · 可用钥匙的柜号：<b>' + (r.acceptance.cabinet ? esc(cidName(r.acceptance.cabinet)) + '（' + esc(r.acceptance.keyUid) + '）' : '无可用钥匙') + '</b></span>' +
        '<span>收据（只附货架号）：' + esc(r.receipts.map((x) => x.id + '＠' + cidName(x.shelf)).join('、') || '无') + '</span>' +
        '<span>门口经过先后：' + esc(r.doorPassages.map((p) => p.order + '.' + actorName(p.actor) + '@t' + p.tick).join(' → ') || '无') + '</span>' +
      '</div>' +
      (r.giftBasis
        ? '<div class="scope-note">已转赠新客 · 当时的依据：' + esc(r.giftBasis.note) + '</div>'
        : '<div class="scope-note locked">架上代存：区域钟第 ' + r.input.custody_clock + ' 拍的读数落在借出窗口，身份核对未过；' +
          '复制品留在' + esc(cidName('shelf:1')) + '。不是拒绝所有过户——凭收据换一处区域钟读数即可重验。</div>');
  }

  function renderShopPanel() {
    const w = S.w;
    const ev = C.shopEvidence(w);
    const copy = w.objects.get(C.SHOP_COPY_UID);
    const voucher = w.objects.get(C.SHOP_VOUCHER_UID);
    const passages = C.doorPassages(w);
    const clockVal = S.ui.shopClock == null ? 2 : S.ui.shopClock;
    const acc = ev.acceptance;

    const outcomeBadge = !ev.opened ? '<span class="badge">未开张</span>'
      : ev.outcome === 'gifted' ? '<span class="badge ok">已转赠新客</span>'
      : ev.outcome === 'lent' ? '<span class="badge warn">借出中</span>'
      : '<span class="badge info">架上代存</span>';

    const canLend = ev.opened && !ev.lentTo && !ev.giftBasis && C.SHOP_SHELVES.indexOf(copy.loc.cid) >= 0;
    const canReturn = ev.opened && !!ev.lentTo;
    const canVoucher = ev.opened && voucher.loc.cid === 'counter:tray';
    const canGift = ev.opened && !ev.lentTo && !ev.giftBasis;

    const actions = [];
    if (!ev.opened) actions.push('<button class="btn btn-warn" data-act="shop-open">▶ 时间商铺开张</button>');
    if (canLend) actions.push('<button class="btn btn-primary" data-act="shop-lend">① 借出复制品（阿卯借阅）</button>');
    if (canReturn) actions.push('<button class="btn btn-primary" data-act="shop-return">② 归还（按收据货架号回架）</button>');
    if (canVoucher) actions.push('<button class="btn" data-act="shop-voucher">寄售凭证交给阿拾</button>');
    if (canGift) actions.push('<button class="btn btn-success" data-act="shop-gift">③ 转赠给新客阿辰</button>');

    const shelfRun = C.runDeliveryScenario(Object.assign({ custody_clock: clockVal }, SHOP_SAMPLE_BASE));
    const giftedRun = C.runDeliveryScenario(Object.assign({ custody_clock: 3 }, SHOP_SAMPLE_BASE));

    $('#panel-shop').innerHTML =
      '<h2>时间商铺 · 借阅与转赠</h2>' +
      '<p class="sub">交付接口独立于倒带引擎，但复用其历史重建：同一复制品先被借出、后被转赠；收据只附货架号，' +
      '身份在账本与实际可打开的陈列柜之间核对（可用钥匙的柜号）。</p>' +
      '<div class="goal-card"><div class="goal-top"><div class="goal-name">🏪 商铺柜台（当前世界）</div>' + outcomeBadge + '</div>' +
        '<div class="kv"><span>同一复制品 ' + esc(C.SHOP_COPY_UID) + '</span><b>' + esc(cidName(copy.loc.cid)) + '</b></div>' +
        '<div class="kv"><span>寄售凭证 ' + esc(C.SHOP_VOUCHER_UID) + '</span><b>' + esc(cidName(voucher.loc.cid)) + (ev.voucherKeeper ? '（' + esc(actorName(ev.voucherKeeper)) + '保管）' : '') + '</b></div>' +
        '<div class="kv"><span>验收 · 可用钥匙的柜号</span><b class="' + (acc.usable ? 'green' : 'gold') + '">' +
          (acc.cabinet ? esc(cidName(acc.cabinet)) + '（' + esc(acc.keyUid) + '）' : '暂无（账本尚无代存登记）') + '</b></div>' +
        '<div class="kv"><span>收据册（只附货架号）</span><b>' + esc(ev.receipts.map((r) => r.id + '＠' + cidName(r.shelf)).join('、') || '空') + '</b></div>' +
        '<div>寄售账本：' + esc(ev.ledger.map((l) => l.id + '·' + l.kind + '·' + l.uid + '＠' + cidName(l.shelf)).join('；') || '空') + '</div>' +
        (ev.giftBasis ? '<div class="scope-note">已转赠新客 · 当时的依据：' + esc(ev.giftBasis.note) + '</div>' : '') +
        '<div class="goal-actions">' + actions.join('') + '</div>' +
        '<div class="kv" style="margin-top:8px"><span>门口经过先后（单独成册）</span><b>' +
          esc(passages.map((p) => p.order + '.' + actorName(p.actor) + '@t' + p.tick).join(' → ') || '尚无经过') + '</b></div>' +
      '</div>' +
      '<h3>两份可修改样件：只差一处区域钟读数</h3>' +
      '<div class="cmp-control"><label for="shop-clock">「架上代存」区域钟读数</label>' +
        '<select id="shop-clock">' + [0, 1, 2, 3, 4, 5].map((k) =>
          '<option value="' + k + '"' + (k === clockVal ? ' selected' : '') + '>custody_clock = ' + k + '（第 ' + k + ' 拍读数）</option>').join('') + '</select>' +
        '<span class="cmp-input-chip">左：delivery_shelf.json → ' + clockVal + '</span>' +
        '<span class="cmp-input-chip">右：delivery_gifted.json → 3</span></div>' +
      '<div class="cmp-grid"><div class="cmp-col">' + shopSampleCol(shelfRun, '样件一 · 架上代存') + '</div>' +
      '<div class="cmp-col right">' + shopSampleCol(giftedRun, '样件二 · 已转赠新客') + '</div></div>' +
      '<div class="cmp-note">样件文件：<code>reference/scenarios/delivery_shelf.json</code> 与 <code>delivery_gifted.json</code>，仅 <b>custody_clock</b> 一处不同。' +
      '读数落在借出窗口（第 1–2 拍）→ 架上代存；落在归还之后（第 3 拍起）→ 已转赠新客。调换一处区域钟读数并重开，世界时钟关卡作者即可重新校对角色交接点。' +
      '命令行同款：<code>npm run delivery -- reference/scenarios/delivery_shelf.json</code>。</div>';

    const sc = $('#shop-clock');
    if (sc) sc.addEventListener('change', () => { S.ui.shopClock = Number(sc.value); render(); });
  }

  /* ============================ 面板：核对台 ============================ */
  function renderVerifyPanel() {
    const w = S.w;
    const ind = C.indicators(w);
    const chk = C.checkInvariants(w);
    const ev = C.marketEvidence(w);
    const pB = ind.passage.buyerB;
    const box = ind.items.box;

    const indCard = (title, alarm, good, body) =>
      '<div class="ind-card ' + (alarm ? 'alarm' : (good ? 'good' : '')) + '"><div class="ind-head"><span class="ind-title">' + title + '</span>' +
      '<span class="badge ' + (alarm ? 'bad' : (good ? 'ok' : 'warn')) + '">' + (alarm ? '异常' : (good ? '一致' : '待决')) + '</span></div><div class="ind-body">' + body + '</div></div>';

    const passageBody =
      '<div class="kv"><span>阿卯（A单）通行资格</span><b class="' + (ind.passage.buyerA.ok ? 'green' : 'red') + '">' + (w.passes.buyerA ? '已授予·有消耗凭证 TOK-A' : '未授予') + '</b></div>' +
      '<div class="kv"><span>阿辰（B单）通行资格</span><b class="' + (pB.ok ? 'green' : (w.passes.buyerB ? 'red' : 'gold')) + '">' +
        (pB.ok ? '已授予·消耗 TOK-B 凭证' : (w.passes.buyerB ? '已直授·无消耗凭证（错误）' : '未授予')) + '</b></div>' +
      '<div>东门物理状态：' + (w.door.open ? '已开启（A 单令牌消耗所致）' : '关闭') + '；门开 ≠ 每人都有通行资格。</div>';

    const moneyBody =
      '<div class="kv"><span>卖家可花余额（钱包）</span><b class="' + (ind.spendable.seller === 20 && w.market.phase !== 'settled' ? 'red' : 'green') + '">' + ind.spendable.seller + ' 币</b></div>' +
      '<div class="kv"><span>阿辰钱包</span><b>' + ind.spendable.buyerB + ' 币</b></div>' +
      '<div class="kv"><span>B 单柜台冻结（不可花）</span><b class="gold">' + ind.spendable.frozenOrderB + ' 币</b></div>' +
      '<div class="kv"><span>资金总额 / 初始</span><b class="' + (ind.spendable.total === ind.spendable.initialTotal ? 'green' : 'red') + '">' + ind.spendable.total + ' / ' + ind.spendable.initialTotal + ' 币</b></div>' +
      '<div>柜台台账 B：' + (ev.orderB.published ? '已到达（晚一拍记录已入账）' : '<b class="gold">尚未到达——可见证据不足的中间状态</b>') + '</div>';

    const itemBody =
      '<div class="kv"><span>风刻令牌身份件数</span><b class="' + (ind.items.tokenIdentities === 2 ? 'green' : 'red') + '">' + ind.items.tokenIdentities + ' 件（应有 2：甲/乙）</b></div>' +
      '<div class="kv"><span>其中可使用 / 已消耗</span><b>' + ind.items.liveTokens + ' / ' + ind.items.consumedTokens + '</b></div>' +
      (ind.items.extraIdentities.length ? '<div class="kv"><span>复制出的多余身份</span><b class="red">' + esc(ind.items.extraIdentities.join('、')) + '</b></div>' : '') +
      '<div>位置分布：' + esc(Object.entries(ind.items.tokenByLoc).map(([k, v]) => cidName(k) + '×' + v).join('，') || '无') + '</div>' +
      '<div class="kv"><span>倒带箱 ⑦ 跨容器合计</span><b class="' + (box.acrossAll === 1 ? 'green' : 'red') + '">' + box.acrossAll + ' 份（身份 ' + esc(box.marker) + ' / ' + esc(box.uid) + '）</b></div>';

    const matrixRows = [
      ['地面', box.ground], ['玩家背包', box.playerBag], ['阿拾挎包', box.ashiBag], ['钟台基座', box.pedestal], ['旧木箱', box.chest]
    ];
    const matrix = '<table class="count-matrix"><tr><th>核查侧</th>' + matrixRows.map(([n]) => '<th>' + n + '</th>').join('') + '<th>合计</th></tr>' +
      '<tr><td>⑦ 数量</td>' + matrixRows.map(([, v]) => '<td class="' + (v ? 'hit' : '') + '">' + v + '</td>').join('') +
      '<td class="' + (box.acrossAll === 1 ? 'hit' : '') + '">' + box.acrossAll + '</td></tr></table>';

    const wrongBox = w.market.wrongApplied;
    $('#panel-verify').innerHTML =
      '<h2>核对台：错误补偿会被三件套一起揭穿</h2><p class="sub">每次动作后实时重算物权、付款与通行凭证。</p>' +
      '<div class="ind-grid">' +
        indCard('① 门后通行资格', !ind.passage.buyerB.ok && w.passes.buyerB, ind.passage.buyerA.ok && ind.passage.buyerB.ok, passageBody) +
        indCard('② 可花余额与付款守恒', ind.spendable.total !== ind.spendable.initialTotal || (w.market.wrongApplied), ind.spendable.total === ind.spendable.initialTotal, moneyBody) +
        indCard('③ 道具件数与身份唯一', ind.items.tokenIdentities !== 2 || box.acrossAll !== 1, ind.items.tokenIdentities === 2 && box.acrossAll === 1, itemBody) +
      '</div>' +
      '<h3>倒带箱 ⑦：地面与背包两边核查（同一身份标记）</h3>' + matrix +
      '<h3>守恒与物权检查</h3><ul class="check-list">' +
        chk.checks.map((c) => '<li class="check-row"><span class="check-icon ' + (c.ok ? 'pass' : 'fail') + '">' + (c.ok ? '✓' : '✕') + '</span>' +
          '<div><b>' + esc(c.label) + '</b>' + (c.detail ? '<div class="check-detail">' + esc(c.detail) + '</div>' : '') + '</div></li>').join('') +
      '</ul>' +
      '<div class="lab-box" style="margin-top:14px"><h4>错误补偿演示（故意的错误做法）</h4>' +
        '<p>不倒贴历史、不核对域外记录，而是直接补发一枚令牌、给阿辰直授通行、再给卖家虚增 10 币。观察上面三张卡片同时变红。</p>' +
        '<div class="lab-actions">' +
          (wrongBox
            ? '<button class="btn btn-warn" data-act="wrong-undo">↩ 撤销错误补偿注入</button>'
            : '<button class="btn btn-danger" data-act="wrong-apply">⚡ 注入错误补偿（补发+直授+虚增）</button>') +
          '<button class="btn btn-ghost btn-small" data-act="go-tab" data-arg="goal">去选择正确的补偿/拒绝</button>' +
        '</div></div>';
  }

  /* ============================ 面板：目标/局面 ============================ */
  function renderGoalPanel() {
    const w = S.w;
    const goal = C.liveBoxGoal(w);
    const box = w.objects.get(C.BOX_UID);
    const market = w.market;

    const yardActions = [];
    if (box.loc.cid === 'ground:yard' && !box.history.some((h) => h.kind === 'MOVE' && h.actor === 'player'))
      yardActions.push('<button class="btn btn-primary" data-act="yard-pickup">① 拾取倒带箱 ⑦</button>');
    if (box.loc.cid === 'bag:player') {
      yardActions.push('<button class="btn btn-primary" data-act="yard-place">② 放到钟台基座（达成目标）</button>');
      yardActions.push('<button class="btn" data-act="yard-drop">放回地面</button>');
    }
    if (box.loc.cid === 'chest:chest1' || box.loc.cid === 'pedestal')
      yardActions.push('<button class="btn btn-teal" data-act="select-box-rewind">③ 圈定 ⑦ 并打开倒带</button>');

    const marketStep = {
      idle: '集市一幕尚未开启',
      playing: '集市剧本推进中…',
      'B-paid': 'B 单货款冻结、台账未到，等待倒回卖家口袋',
      disputed: '卖家口袋已倒回交易前，等待抉择',
      settled: '补偿交易完成：物权与付款全部闭环',
      cancelled: '拒绝跨越完成：撤单退款，权属清晰'
    }[market.phase];

    let marketChoices = '';
    if (market.phase === 'disputed') {
      marketChoices = '<div class="choice-grid">' +
        '<button class="btn btn-success" data-act="mkt-compensate">补偿交易<br><small>凭冻结记录对账：同一 TOK-B 交割阿辰，10 币结算卖家，再合法消耗开门</small></button>' +
        '<button class="btn btn-danger" data-act="mkt-refuse">拒绝跨越<br><small>撤单：冻结 10 币退回阿辰，TOK-B 留卖家口袋，阿辰不获通行</small></button>' +
      '</div>';
    } else if (market.phase === 'B-paid') {
      marketChoices = '<div class="goal-actions"><button class="btn btn-primary" data-act="mkt-do-rewind">⏪ 倒回卖家口袋到交易前（第 ' + (market.beforeBTick ?? 4) + ' 拍）</button>' +
        '<button class="btn btn-ghost" data-act="gate-release">不干预，让时钟继续（基线）</button></div>';
    } else if (market.phase === 'settled' || market.phase === 'cancelled') {
      marketChoices = '<div class="goal-actions"><button class="btn btn-ghost" data-act="reset-all">↺ 重演整个场景</button>' +
        '<button class="btn" data-act="go-tab" data-arg="verify">查看守恒核对</button></div>';
    } else if (!market.started) {
      marketChoices = '<div class="goal-actions"><button class="btn btn-warn" data-act="market-start">▶ 开启集市一幕（一对同价买卖）</button></div>';
    }

    $('#panel-goal').innerHTML =
      '<h2>局内目标与局面解释</h2>' +
      '<div class="goal-card"><div class="goal-top"><div class="goal-name">🎯 钟台归位 · 倒带箱 ⑦</div><div class="goal-score">' + goal.score + '</div></div>' +
        '<div class="progress"><i style="width:' + goal.progress + '%"></i></div>' +
        '<div class="sub">进度 ' + goal.progress + '% ｜ 局面：' + ({ achieved: '已归位钟台', archived: '被阿拾归档入木箱', loose: '在庭院地面', carried: '在角色背包中' })[goal.status] + '</div>' +
        '<ul class="score-lines">' + goal.lines.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>' +
        '<div class="goal-actions">' + yardActions.join('') + '</div>' +
      '</div>' +
      '<div class="trade-card"><div class="goal-top"><div class="goal-name">🏪 同价买卖对（单价 ' + C.PRICE + ' 币）</div>' +
        '<span class="badge ' + (market.phase === 'settled' ? 'ok' : market.phase === 'cancelled' ? 'info' : market.phase === 'disputed' ? 'warn' : '') + '">' + esc(marketStep) + '</span></div>' +
        '<div class="trade-row"><span class="order-tag a">A 单</span><div><b>阿卯 → 风刻令牌甲</b><br><span class="muted">已消耗道具开东门，门后通行资格成立；10 币已结算卖家</span></div><span class="badge ok">闭环</span></div>' +
        '<div class="trade-row"><span class="order-tag b">B 单</span><div><b>阿辰 → 风刻令牌乙</b><br><span class="muted">10 币只在柜台冻结，台账晚一拍；倒带域仅限卖家口袋</span></div><span class="badge ' + (market.phase === 'settled' ? 'ok' : market.phase === 'cancelled' ? 'info' : 'warn') + '">' +
          ({ idle: '未开始', playing: '进行中', 'B-paid': '冻结待倒回', disputed: '倒带争议', settled: '补偿闭环', cancelled: '撤单退款' })[market.phase] + '</span></div>' +
        marketChoices +
      '</div>';
  }

  /* ============================ 面板：并排对照（只改一处输入） ============================ */
  function renderComparePanel() {
    const cp = S.ui.cmp === 'home' ? 'home' : 'start';
    const left = C.runBoxScenario({ rewind_checkpoint: 'home' });
    const right = C.runBoxScenario({ rewind_checkpoint: cp });
    const rowTable = (r, side) => {
      const maxRows = Math.max(left.rows.length, right.rows.length);
      const rows = r.rows;
      const diffIndexes = new Set();
      if (side === 'right' && cp !== 'home') {
        rows.forEach((row, i) => { const l = left.rows[i]; if (!l || JSON.stringify(pickRow(row)) !== JSON.stringify(pickRow(l))) diffIndexes.add(i); });
      }
      const body = [];
      for (let i = 0; i < maxRows; i++) {
        const row = rows[i];
        if (!row) { body.push('<tr><td colspan="4" class="muted">—</td></tr>'); continue; }
        const diff = diffIndexes.has(i) ? ' class="diff"' : '';
        body.push('<tr' + diff + '><td>t' + row.tick + '</td><td>' + esc(row.type) + '</td><td>' + esc(row.actor || '—') + '</td><td>' +
          esc((row.from ? cidName(row.from) : '—') + '→' + (row.to ? cidName(row.to) : '—')) + '</td></tr>');
      }
      return '<table class="cmp-table"><thead><tr><th>拍</th><th>事件</th><th>行为人</th><th>归属</th></tr></thead><tbody>' + body.join('') + '</tbody></table>' +
        '<div class="cmp-foot"><span>最终归属：<b>' + esc(r.final.name) + '</b> ｜ 跨容器数量：' + r.final.counts.acrossAll + '</span>' +
        '<span>评分：<b style="color:var(--gold)">' + r.score.score + '</b>（' + r.score.status + '）｜ 校验：' +
        '<span class="badge ' + (r.invariantsOk ? 'ok' : 'bad') + '">' + (r.invariantsOk ? '守恒通过' : '异常') + '</span></span></div>';
    };
    $('#panel-compare').innerHTML =
      '<h2>归属历史并排核对</h2><p class="sub">参照程序同一剧本；右栏只允许改动<b>一处输入</b>：倒回拍点。</p>' +
      '<div class="cmp-control"><label for="cmp-input">右栏唯一输入</label>' +
        '<select id="cmp-input"><option value="home"' + (cp === 'home' ? ' selected' : '') + '>rewind_checkpoint = home（钟台归位拍 t2）</option>' +
        '<option value="start"' + (cp === 'start' ? ' selected' : '') + '>rewind_checkpoint = start（最初地面拍 t0）</option></select>' +
        '<span class="cmp-input-chip">左：{"rewind_checkpoint":"home"}</span>' +
        '<span class="cmp-input-chip">右：{"rewind_checkpoint":"' + cp + '"}</span>' +
      '</div>' +
      '<div class="cmp-grid"><div class="cmp-col"><div class="cmp-col-head">A 基线 · 钟台拍 <span class="badge ok">' + left.score.score + '分</span></div>' + rowTable(left, 'left') + '</div>' +
      '<div class="cmp-col right"><div class="cmp-col-head">B 改动一处 · ' + (cp === 'home' ? '同 A' : '地面拍') + ' <span class="badge ' + (right.invariantsOk ? 'ok' : 'bad') + '">' + right.score.score + '分</span></div>' + rowTable(right, 'right') + '</div></div>' +
      '<div class="cmp-note">两栏都包含 <b>t3 阿拾拿起 ⑦</b>（“物件曾被另一个人拿起”）与 t4 入箱记录；倒带前后身份标记始终是 <b>⑦ / RBX-0007</b>，' +
      '每一行的地面+背包+钟台+木箱计数合计恒为 1 —— 恢复形态不会复制所属物。命令行同款核对：<code>npm run compare</code>；' +
      '独立 Python 参照与 JS 夹具交叉校验：<code>npm run crosscheck</code>。</div>';
    const sel = $('#cmp-input');
    if (sel) sel.addEventListener('change', () => { S.ui.cmp = sel.value; render(); });
  }
  function pickRow(r) { return { tick: r.tick, type: r.type, actor: r.actor, from: r.from, to: r.to }; }

  /* ============================ 面板：日志 ============================ */
  function renderLogPanel() {
    const logs = S.w.log.slice().reverse().slice(0, 220);
    $('#panel-log').innerHTML = '<h2>世界时钟事件日志</h2><p class="sub">柜台记录晚一拍发布；所有事件只追加。</p>' +
      '<ul class="log-list">' + logs.map((e) =>
        '<li class="log-item kind-' + esc(e.kind) + '"><span class="log-tick">t' + e.tick + '</span>' +
        '<span class="log-kind">' + esc(TYPE_LABEL[e.kind] || e.kind) + '</span>' +
        '<span class="log-text">' + esc(e.text || e.detail || '') + '</span></li>').join('') + '</ul>';
  }

  /* ============================ 引导条 / 顶栏徽章 / 跑马灯 ============================ */
  function renderGuide() {
    const w = S.w;
    const box = w.objects.get(C.BOX_UID);
    const m = w.market;
    let title = '', text = '', actions = [];

    if (m.phase === 'disputed') {
      const ev = C.marketEvidence(w).orderB;
      title = '⚖ 中间状态：卖家口袋已倒回，证据仍在汇合';
      text = '同一身份 TOK-B（乙）已从阿辰行囊回贴进卖家口袋；阿辰没有随倒带停止，仍走向东门。' +
        (ev.published ? '柜台晚到的台账现已到达，可见证据完整。' : '柜台 B 单记录还差一拍才到——此刻台账中查不到 B 单，属于可见证据不足状态（冻结盘里的 10 币是仅有的物证）。') +
        '请选择：按记录补偿交易，或拒绝跨越。';
      actions = [
        { act: 'mkt-compensate', label: '✅ 补偿交易（对账交割）', cls: 'btn-success' },
        { act: 'mkt-refuse', label: '🚫 拒绝跨越（撤单退款）', cls: 'btn-danger' },
        { act: 'go-tab', arg: 'verify', label: '查看三件套核对', cls: 'btn' }
      ];
    } else if (m.phase === 'B-paid') {
      title = '🏪 证据窗口：一对同价买卖的第二单停在这里';
      text = 'A 单阿卯已消耗令牌甲开门并穿过；B 单阿辰的 10 币只在柜台冻结，台账记录晚一拍。你能倒回的只有【卖家口袋】——圈定它，倒回到 B 交易前（第 ' + (m.beforeBTick ?? 4) + ' 拍）。';
      actions = [
        { act: 'mkt-do-rewind', label: '⏪ 立即倒回卖家口袋', cls: 'btn-primary' },
        { act: 'select-pocket', label: '🔍 先圈定口袋看拍点', cls: 'btn' },
        { act: 'gate-release', label: '不干预，推进基线', cls: 'btn-ghost' }
      ];
    } else if (m.phase === 'settled') {
      title = '✅ 补偿交易闭环';
      text = '冻结 10 币已结算卖家（卖家可花 20 = A单10 + B单10），同一 TOK-B 重新交割阿辰并在东门消耗取得凭证；物权唯一、付款总额 20 守恒。可在核对台查看全部通过项。';
      actions = [
        { act: 'go-tab', arg: 'verify', label: '打开核对台', cls: 'btn-teal' },
        { act: 'reset-all', label: '↺ 再演一次', cls: 'btn-ghost' }
      ];
    } else if (m.phase === 'cancelled') {
      title = '🚫 拒绝跨越闭环';
      text = 'B 单撤销：柜台冻结的 10 币原路退回阿辰（阿辰余额 10），TOK-B 始终是同一身份、留在卖家口袋；阿辰折返，不获得门后通行资格。付款与物权守恒。';
      actions = [
        { act: 'go-tab', arg: 'verify', label: '打开核对台', cls: 'btn-teal' },
        { act: 'reset-all', label: '↺ 再演一次', cls: 'btn-ghost' }
      ];
    } else if (!m.started) {
      if (box.loc.cid === 'ground:yard' && !box.history.some((h) => h.kind === 'MOVE' && h.actor === 'player')) {
        title = '① 开场样例：世界时钟已经启动';
        text = '庭院地面上的金色箱子带同一身份标记 ⑦（RBX-0007），它就是可拾取的倒带箱。点击场景中的 ⑦ 或按下按钮拾取；也可以按住舞台拖出圈选框。';
        actions = [
          { act: 'yard-pickup', label: '拾取倒带箱 ⑦', cls: 'btn-primary' },
          { act: 'go-tab', arg: 'compare', label: '先看并排参照对照', cls: 'btn' }
        ];
      } else if (box.loc.cid === 'bag:player') {
        title = '② 倒带箱已入背包，局内目标：钟台归位';
        text = '把 ⑦ 放到钟台基座即可推进目标；时钟不会停，阿拾的巡检路线随后会经过钟台。';
        actions = [{ act: 'yard-place', label: '放到钟台基座', cls: 'btn-primary' }];
      } else if (box.loc.cid === 'pedestal') {
        title = '③ 箱子已归位钟台，阿拾正在路上';
        text = '局内目标进度已到 100；世界时钟继续，阿拾按巡检路线会拿起箱子并归档进旧木箱——那是“另一个角色的持有记录”。';
        actions = [
          { act: 'go-tab', arg: 'goal', label: '看目标得分解释', cls: 'btn' },
          { act: 'market-start', label: '开启集市第二幕 →', cls: 'btn-warn' }
        ];
      } else if (box.loc.cid === 'chest:chest1') {
        title = '④ 阿拾已把 ⑦ 放入旧木箱';
        text = '现在圈定倒带箱，选择「钟台归位」拍倒转：同一身份从木箱回贴钟台，不会复制；阿拾的拿起/入箱记录保留在归属历史中解释这段经过。';
        actions = [
          { act: 'select-box-rewind', label: '圈定 ⑦ 并倒回钟台拍', cls: 'btn-teal' },
          { act: 'market-start', label: '或先开启集市第二幕', cls: 'btn-warn' }
        ];
      } else if (box.loc.cid === 'ground:yard') {
        title = '④′ ⑦ 被回贴到地面';
        text = '倒带已改变位置；阿拾的下一轮巡检仍在继续，可能再次收走它——最后归属由倒带之后的新记录解释。';
        actions = [{ act: 'select-box-rewind', label: '重新选择拍点', cls: 'btn-teal' }, { act: 'market-start', label: '开启集市第二幕', cls: 'btn-warn' }];
      } else {
        title = '庭院样例进行中';
        text = '可以自由圈定任意物件倒转，并在归属历史中核对链。';
        actions = [{ act: 'market-start', label: '开启集市第二幕', cls: 'btn-warn' }];
      }
    } else {
      title = '集市剧本推进中';
      text = '一对同价买卖正在世界时钟中展开，请留意柜台记录的一拍延迟。';
      actions = [{ act: 'go-tab', arg: 'log', label: '看世界日志', cls: 'btn' }];
    }

    $('#guide-bar').innerHTML =
      '<div class="guide-text"><span class="gt-title">' + esc(title) + '</span>' + esc(text) + '</div>' +
      '<div class="guide-actions">' + actions.map((a) => '<button class="btn ' + a.cls + '" data-act="' + a.act + '"' + (a.arg ? ' data-arg="' + esc(a.arg) + '"' : '') + '>' + esc(a.label) + '</button>').join('') + '</div>';

    const last = w.log[w.log.length - 1];
    $('#ticker').innerHTML = last
      ? '<b>t' + last.tick + '</b> [' + esc(TYPE_LABEL[last.kind] || last.kind) + '] ' + esc(last.text || last.detail || '')
      : '世界时钟运行中…';

    const chk = C.checkInvariants(w);
    $('#top-badges').innerHTML =
      '<button class="top-pill ' + (chk.ok ? 'ok' : 'bad') + '" data-act="go-tab" data-arg="verify">' +
        (chk.ok ? '✓ 物权/付款/通行 全部守恒' : '✕ ' + chk.failed.length + ' 项核对异常') + '</button>' +
      (w.gate ? '<button class="top-pill" data-act="gate-release">证据窗口驻留中 · 点此放行时钟</button>' : '');
  }

  /* ============================ 总渲染 ============================ */
  function render() {
    renderScene();
    renderHistoryPanel();
    renderRewindPanel();
    renderShopPanel();
    renderVerifyPanel();
    renderGoalPanel();
    renderComparePanel();
    renderLogPanel();
    renderGuide();
    syncTabPanels();
    const panels = $('.panels');
    if (panels && S.ui.scroll[S.ui.tab] != null) panels.scrollTop = S.ui.scroll[S.ui.tab];
  }

  function syncTabButtons() {
    $$('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.ui.tab));
    syncTabPanels();
  }
  function syncTabPanels() {
    $$('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === S.ui.tab));
  }
  function switchTab(name) {
    S.ui.tab = name;
    syncTabButtons();
    const panels = $('.panels');
    if (panels) panels.scrollTop = S.ui.scroll[name] || 0;
  }

  /* ============================ 交互动作 ============================ */
  function setSel(t, tab) {
    S.ui.sel = t;
    S.ui.cpTick = null;
    if (tab) switchTab(tab);
    render();
  }

  function doRewind() {
    const t = S.ui.sel;
    if (!t) return;
    const k = S.ui.cpTick == null ? 0 : S.ui.cpTick;
    let report;
    if (t.kind === 'ctr' && t.cid === C.MARKET_DOMAIN && S.w.market.started &&
        (S.w.market.phase === 'B-paid' || S.w.market.phase === 'disputed')) {
      report = C.rewindSellerPocket(S.w, k);
      toast('已倒回卖家口袋到第 ' + k + ' 拍：同一 TOK-B 回贴，域外记录保留');
    } else {
      report = C.rewindNode(S.w, t, k, { actor: 'player' });
      if (t.kind === 'obj' && t.uid === C.BOX_UID) {
        scheduleBoxPatrolReaction();
        toast('已倒转 ⑦ 到第 ' + k + ' 拍：身份标记不变，未复制所属物');
      } else {
        toast('倒带完成：回贴 ' + report.moves.length + ' 项，保留域外记录 ' + report.outsideRecords.length + ' 条');
      }
    }
    render();
    if (S.ui.tab === 'rewind') { /* stay to read report */ }
  }

  function scheduleBoxPatrolReaction() {
    C.schedule(S.w, 2, () => { C.ashiPatrolReaction(S.w); render(); });
  }

  function handleAct(act, arg) {
    const w = S.w;
    try {
      switch (act) {
        case 'go-tab': switchTab(arg || 'history'); break;
        case 'reset-all': resetAll(); break;
        case 'yard-pickup':
          if (C.playerPickupBox(w)) toast('已拾取 ⑦ 倒带箱：圈定倒转能力已就绪');
          else toast('箱子当前不在地面', true);
          render(); break;
        case 'yard-place':
          if (C.playerPlaceBoxPedestal(w)) {
            if (!w.yard.archivalScheduled) { w.yard.archivalScheduled = true; C.scheduleYardArchival(w); }
            toast('⑦ 已归位钟台，目标进度改变；阿拾的巡检路线将继续');
          } else toast('箱子不在背包中，无法放置', true);
          render(); break;
        case 'yard-drop': C.playerDropBox(w); render(); break;
        case 'select-box-rewind':
          setSel({ kind: 'obj', uid: C.BOX_UID }, 'rewind');
          break;
        case 'select-pocket':
          setSel({ kind: 'ctr', cid: C.MARKET_DOMAIN }, 'rewind');
          break;
        case 'market-start':
          C.startMarketAct(w);
          S.ui.playing = true;
          toast('集市一幕开启：A 单正在上演，B 单将在证据窗口驻留');
          render(); break;
        case 'shop-open':
          C.openTimeShop(w);
          toast('时间商铺开张：同一复制品架上代存，收据只附货架号');
          render(); break;
        case 'shop-lend': {
          const r = C.lendCopy(w, 'buyerA');
          toast('已借出：收据 ' + r.id + ' 只附货架号 ' + cidName(r.shelf));
          render(); break;
        }
        case 'shop-return':
          C.returnCopy(w);
          toast('已归还：同一复制品回到代存货架（架上代存）');
          render(); break;
        case 'shop-voucher':
          C.consignVoucher(w, 'ashi');
          toast('寄售凭证已交阿拾保管：账本与实柜之间多一道人手');
          render(); break;
        case 'shop-gift': {
          const g = C.giftCopy(w, 'buyerB');
          if (g.ok) toast('已转赠新客：依据已留档（' + g.basis.receiptId + ' / ' + g.basis.ledgerId + '）');
          else toast('暂缓过户（架上代存）：' + g.verify.reasons.join('；'), true);
          render(); break;
        }
        case 'mkt-do-rewind':
          S.ui.sel = { kind: 'ctr', cid: C.MARKET_DOMAIN };
          C.rewindSellerPocket(w, w.market.beforeBTick);
          toast('卖家口袋已倒回 B 交易前；阿辰仍在继续活动');
          switchTab('history');
          render(); break;
        case 'mkt-compensate': {
          const chk = C.resolveCompensate(w);
          toast(chk.ok ? '补偿交易已对账交割，守恒检查通过（门后消耗凭证将在下一拍成立）' : '补偿已执行，部分核对项待后续拍点闭合');
          render(); break;
        }
        case 'mkt-refuse':
          C.resolveRefuse(w);
          toast('已拒绝跨越：B 单撤单退款，TOK-B 留在卖家口袋');
          render(); break;
        case 'wrong-apply':
          C.applyWrongCompensation(w);
          toast('错误补偿已注入：请看核对台三张卡片同时报警', true);
          switchTab('verify'); render(); break;
        case 'wrong-undo':
          C.undoWrongCompensation(w);
          toast('错误补偿已撤销，守恒恢复');
          render(); break;
        case 'gate-release':
          w.gate = null;
          S.ui.playing = true;
          render();
          toast('时钟放行：世界继续按自己的路线前进');
          break;
        case 'cp-pick':
          S.ui.cpTick = Number(arg);
          render(); break;
        case 'do-rewind': doRewind(); break;
        default: break;
      }
    } catch (e) {
      toast('操作被规则拒绝：' + (e.message || e), true);
      render();
    }
  }

  /* ============================ 圈选（lasso） ============================ */
  function pctFromEvent(e) {
    const stage = $('#stage');
    const r = stage.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * 100,
      y: ((e.clientY - r.top) / r.height) * 100,
      px: e.clientX - r.left, py: e.clientY - r.top,
      w: r.width, h: r.height
    };
  }
  function initLasso() {
    const stage = $('#stage');
    const rect = $('#lasso-rect');
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const p = pctFromEvent(e);
      S.lasso = { x0: p.px, y0: p.py, x1: p.px, y1: p.py, moved: false };
      rect.setAttribute('x', p.px); rect.setAttribute('y', p.py);
      rect.setAttribute('width', 0); rect.setAttribute('height', 0);
      rect.classList.add('drawing');
    });
    window.addEventListener('pointermove', (e) => {
      const l = S.lasso;
      if (!l) return;
      const p = pctFromEvent(e);
      l.x1 = p.px; l.y1 = p.py;
      if (Math.abs(l.x1 - l.x0) > 6 || Math.abs(l.y1 - l.y0) > 6) l.moved = true;
      const x = Math.min(l.x0, l.x1), y = Math.min(l.y0, l.y1);
      rect.setAttribute('x', x); rect.setAttribute('y', y);
      rect.setAttribute('width', Math.abs(l.x1 - l.x0));
      rect.setAttribute('height', Math.abs(l.y1 - l.y0));
    });
    window.addEventListener('pointerup', (e) => {
      const l = S.lasso;
      S.lasso = null;
      rect.classList.remove('drawing');
      if (!l || !l.moved) return;
      S.lassoJustEnded = true;
      const stageRect = $('#stage').getBoundingClientRect();
      const bx = [Math.min(l.x0, l.x1), Math.max(l.x0, l.x1)].map((v) => (v / stageRect.width) * 100);
      const by = [Math.min(l.y0, l.y1), Math.max(l.y0, l.y1)].map((v) => (v / stageRect.height) * 100);
      const hits = $$('[data-select]', $('#stage')).filter((node) => {
        const x = Number(node.dataset.x), y = Number(node.dataset.y);
        return x >= bx[0] - 1.5 && x <= bx[1] + 1.5 && y >= by[0] - 1.5 && y <= by[1] + 1.5;
      });
      if (!hits.length) { toast('圈选范围内没有可圈定目标'); return; }
      const centerX = (bx[0] + bx[1]) / 2, centerY = (by[0] + by[1]) / 2;
      hits.sort((a, b) => {
        const da = (Number(a.dataset.x) - centerX) ** 2 + (Number(a.dataset.y) - centerY) ** 2;
        const db = (Number(b.dataset.x) - centerX) ** 2 + (Number(b.dataset.y) - centerY) ** 2;
        return da - db;
      });
      const node = hits[0];
      const [kind, id] = node.dataset.select.split(':');
      setSel(kind === 'obj' ? { kind: 'obj', uid: id } : { kind: 'ctr', cid: id }, 'history');
      toast('圈定到 ' + hits.length + ' 个目标，已选择：' + targetLabel(S.ui.sel));
    });
  }

  /* ============================ 启动 ============================ */
  function init() {
    document.addEventListener('click', (e) => {
      if (S.lassoJustEnded) { S.lassoJustEnded = false; return; }
      const btn = e.target.closest('[data-act]');
      if (btn) { handleAct(btn.dataset.act, btn.dataset.arg); return; }
      const node = e.target.closest('[data-select]');
      if (node && $('#stage').contains(node)) {
        const key = node.dataset.select;
        const [kind, id] = key.split(':');
        setSel(kind === 'obj' ? { kind: 'obj', uid: id } : { kind: 'ctr', cid: id }, 'history');
      }
    });

    $$('#tabs .tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    $('#btn-play').addEventListener('click', () => { S.ui.playing = !S.ui.playing; render(); });
    $('#btn-step').addEventListener('click', () => { C.step(S.w, 1); render(); });
    $('#btn-reset').addEventListener('click', resetAll);
    $('#speed').addEventListener('change', (e) => { S.ui.speed = Number(e.target.value); startClock(); });
    $('.panels').addEventListener('scroll', () => { S.ui.scroll[S.ui.tab] = $('.panels').scrollTop; }, { passive: true });

    initLasso();
    syncTabButtons();
    render();
    startClock();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
