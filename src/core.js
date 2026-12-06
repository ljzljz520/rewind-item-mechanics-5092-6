/*
 * RewindCore — 倒带箱·归属剧场 领域核心（无依赖，浏览器经典脚本 / Node CJS 通用）
 *
 * 不变量：
 *  1. 每个物理身份 uid 在任意时刻只位于一个容器；倒带只回贴历史状态，绝不铸造新身份。
 *  2. 付款账户总额守恒；柜台冻结款是独立子账户，晚一拍发布台账。
 *  3. 通行资格必须有被消耗令牌的证据；错误补偿（补发/复制/直授）会被核对台识破。
 *  4. 倒带域之外的持有记录只追加、不删除，用于解释最后归属。
 */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.RewindCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function () {
  'use strict';

  const BOX_UID = 'RBX-0007';
  const BOX_MARKER = '⑦';
  const PRICE = 10;
  const MARKET_DOMAIN = 'bag:seller';
  const SHOP_COPY_UID = 'COPY-7';
  const SHOP_VOUCHER_UID = 'VOU-1';
  const SHOP_SHELVES = ['shelf:1', 'shelf:2'];

  const CONTAINER_DEFS = [
    ['ground:yard', { name: '庭院地面', kind: 'ground', zone: 'yard', x: 17, y: 74 }],
    ['pedestal', { name: '钟台基座', kind: 'pedestal', zone: 'yard', x: 39, y: 27 }],
    ['chest:chest1', { name: '旧归档木箱', kind: 'chest', zone: 'yard', x: 47, y: 76 }],
    ['bag:player', { name: '玩家背包', kind: 'bag', owner: 'player', zone: 'yard', x: 9, y: 47 }],
    ['bag:ashi', { name: '阿拾的挎包', kind: 'bag', owner: 'ashi', zone: 'yard', x: 27, y: 60 }],
    ['bag:seller', { name: '卖家口袋', kind: 'pocket', owner: 'seller', zone: 'market', x: 63, y: 47 }],
    ['counter:tray', { name: '柜台冻结盘', kind: 'tray', zone: 'market', x: 72, y: 74 }],
    ['bag:buyerA', { name: '买家阿卯的行囊', kind: 'bag', owner: 'buyerA', zone: 'market', x: 87, y: 26 }],
    ['bag:buyerB', { name: '买家阿辰的行囊', kind: 'bag', owner: 'buyerB', zone: 'market', x: 83, y: 60 }],
    ['door:east', { name: '东门', kind: 'door', zone: 'market', x: 94, y: 36 }],
    ['beyond:east', { name: '门后通道', kind: 'beyond', zone: 'market', x: 96, y: 15 }],
    ['shelf:1', { name: '陈列柜·壹号', kind: 'cabinet', zone: 'market', x: 66, y: 14 }],
    ['shelf:2', { name: '陈列柜·贰号', kind: 'cabinet', zone: 'market', x: 78, y: 14 }]
  ];

  const PEOPLE_DEFS = [
    ['player', { name: '你（倒带操作者）', x: 9, y: 47, activity: '站在庭院' }],
    ['ashi', { name: '阿拾（巡检归档员）', x: 27, y: 60, activity: '按路线巡检' }],
    ['seller', { name: '老贾（卖家）', x: 58, y: 26, activity: '看守摊位与口袋' }],
    ['buyerA', { name: '阿卯（买家甲）', x: 89, y: 22, activity: '在集市看货' }],
    ['buyerB', { name: '阿辰（买家乙）', x: 82, y: 62, activity: '在集市看货' }]
  ];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function createWorld() {
    const w = {
      tick: 0,
      seq: 0,
      rewinds: 0,
      log: [],
      objects: new Map(),
      containers: new Map(),
      people: new Map(),
      jobs: [],
      gate: null,
      money: { accounts: {}, initialTotal: 0, log: [] },
      counter: { ledger: [], pending: [] },
      door: { id: 'east-door', name: '东门', open: false, passages: [] },
      passes: { buyerA: false, buyerB: false },
      passEvidence: {},
      shop: {
        opened: false,
        copyUid: SHOP_COPY_UID,
        voucherUid: SHOP_VOUCHER_UID,
        receipts: [],      // 收据：只附货架号，不附身份 uid
        ledger: [],        // 寄售账本：货架号 + 身份 uid 对照
        seq: 0,
        lentTo: null,
        lentTick: null,
        returnedTick: null,
        voucherKeeper: null,
        custodyClock: null, // 区域钟读数（架上代存验证用）
        giftBasis: null,    // 已转赠新客：当时的依据
        outcome: 'idle'     // idle | custody | lent | gifted
      },
      market: {
        started: false,
        phase: 'idle', // idle | playing | B-paid | disputed | settled | cancelled
        tokenIds: ['TOK-A', 'TOK-B'],
        orderA: { id: 'A', price: PRICE, status: 'none' },
        orderB: { id: 'B', price: PRICE, status: 'none' },
        bAtDoor: false,
        wrongApplied: false,
        turnBackDone: false,
        beforeBTick: null,
        rewindReport: null
      },
      yard: { homeTick: null, ashied: false },
      note: ''
    };

    for (const [id, def] of CONTAINER_DEFS) {
      w.containers.set(id, { id, items: [], ...def });
    }
    for (const [id, def] of PEOPLE_DEFS) w.people.set(id, { id, ...def });

    const accounts = {
      'wallet:player': 0,
      'wallet:ashi': 0,
      'wallet:seller': 0,
      'wallet:buyerA': 10,
      'wallet:buyerB': 10,
      'frozen:orderA': 0,
      'frozen:orderB': 0
    };
    w.money.accounts = accounts;
    w.money.initialTotal = Object.values(accounts).reduce((a, b) => a + b, 0);
    w.money.log.push({ seq: ++w.seq, tick: 0, kind: 'INIT_MONEY', amounts: clone(accounts) });

    addObject(w, {
      uid: BOX_UID, marker: BOX_MARKER, kind: 'rewind-box', name: '倒带箱',
      form: 'closed', rewindable: ['form', 'loc'], singleton: true,
      loc: { cid: 'ground:yard' }, history: []
    });
    addObject(w, {
      uid: 'TOK-A', marker: '甲', kind: 'wind-token', name: '风刻令牌·甲',
      price: PRICE, form: 'intact', rewindable: ['form', 'loc'],
      loc: { cid: 'bag:seller' }, history: []
    });
    addObject(w, {
      uid: 'TOK-B', marker: '乙', kind: 'wind-token', name: '风刻令牌·乙',
      price: PRICE, form: 'intact', rewindable: ['form', 'loc'],
      loc: { cid: 'bag:seller' }, history: []
    });
    addObject(w, {
      uid: SHOP_COPY_UID, marker: '复', kind: 'loan-copy', name: '时光合订本·同一复制品',
      price: PRICE, form: 'intact', rewindable: ['loc'],
      loc: { cid: 'shelf:1' }, history: []
    });
    addObject(w, {
      uid: SHOP_VOUCHER_UID, marker: '凭', kind: 'consign-voucher', name: '寄售凭证',
      form: 'intact', loc: { cid: 'counter:tray' }, history: []
    });
    addObject(w, {
      uid: 'KEY-1', marker: '钥①', kind: 'cabinet-key', name: '壹号柜钥匙', opens: 'shelf:1',
      form: 'intact', loc: { cid: 'counter:tray' }, history: []
    });
    addObject(w, {
      uid: 'KEY-2', marker: '钥②', kind: 'cabinet-key', name: '贰号柜钥匙', opens: 'shelf:2',
      form: 'intact', loc: { cid: 'counter:tray' }, history: []
    });

    w.initialMembership = {};
    for (const [id, c] of w.containers) w.initialMembership[id] = c.items.slice();
    w.initialForms = {};
    for (const o of w.objects.values()) w.initialForms[o.uid] = o.form;

    record(w, { kind: 'INIT_WORLD', text: '世界时钟启动：庭院与集市同处一拍之中' });
    return w;
  }

  function addObject(w, o) {
    o.history = o.history || [];
    w.objects.set(o.uid, o);
    const c = w.containers.get(o.loc.cid);
    if (c && !c.items.includes(o.uid)) c.items.push(o.uid);
    o.history.push({ seq: ++w.seq, tick: w.tick, kind: 'INIT', uid: o.uid, to: o.loc.cid });
    return o;
  }

  function record(w, ev) {
    ev.seq = ++w.seq;
    ev.tick = w.tick;
    w.log.push(ev);
    return ev;
  }

  function schedule(w, delay, fn) {
    w.jobs.push({ at: w.tick + Math.max(1, delay), fn });
    w.jobs.sort((a, b) => a.at - b.at);
  }

  function publishCounterDue(w) {
    const due = w.counter.pending.filter((p) => !p.superseded && p.dueTick <= w.tick);
    for (const p of due) {
      p.superseded = true;
      w.counter.ledger.push({ id: p.id, order: p.order, tick: w.tick, text: p.text });
      record(w, { kind: 'COUNTER_PUBLISH', order: p.order, id: p.id, text: p.text });
    }
    w.counter.pending = w.counter.pending.filter((p) => !p.superseded);
  }

  function step(w, n) {
    const times = Math.max(1, n || 1);
    for (let i = 0; i < times; i++) {
      w.tick += 1;
      publishCounterDue(w);
      const dueJobs = w.jobs.filter((j) => j.at <= w.tick);
      w.jobs = w.jobs.filter((j) => j.at > w.tick);
      for (const j of dueJobs) {
        try { j.fn(w); } catch (e) { record(w, { kind: 'JOB_ERROR', error: String(e && e.message || e) }); }
      }
    }
    return w.tick;
  }

  function setActivity(w, pid, text) {
    const p = w.people.get(pid);
    if (p) p.activity = text;
  }

  /* ---------------- 门口经过记录（世界时钟关卡作者单独成册） ---------------- */

  function noteDoorPassage(w, actor, detail) {
    const order = w.door.passages.length + 1;
    const p = { order, actor, tick: w.tick };
    w.door.passages.push(p);
    record(w, { kind: 'DOOR_PASS', actor, order, text: '门口经过记录：第 ' + order + ' 位经过东门的是 ' + actor + (detail ? '（' + detail + '）' : '') });
    return p;
  }

  function doorPassages(w) {
    return w.door.passages.slice();
  }

  /* ---------------- 物权移动（唯一身份，永不复制） ---------------- */

  function move(w, uid, toCid, opts) {
    opts = opts || {};
    const o = w.objects.get(uid);
    if (!o) throw new Error('未知身份: ' + uid);
    const to = w.containers.get(toCid);
    if (!to) throw new Error('未知容器: ' + toCid);
    const fromCid = o.loc.cid;
    if (fromCid === toCid) return null;
    const from = w.containers.get(fromCid);
    if (from) from.items = from.items.filter((u) => u !== uid);
    if (!to.items.includes(uid)) to.items.push(uid);
    o.loc = { cid: toCid };
    const ev = record(w, {
      kind: 'MOVE', uid, marker: o.marker, from: fromCid, to: toCid,
      actor: opts.actor || null, reason: opts.reason || '', rewindId: opts.rewindId || null,
      detail: opts.detail || ''
    });
    o.history.push(ev);
    return ev;
  }

  function setForm(w, uid, form, opts) {
    opts = opts || {};
    const o = w.objects.get(uid);
    const from = o.form;
    if (from === form) return null;
    o.form = form;
    const ev = record(w, {
      kind: 'FORM', uid, marker: o.marker, from, to: form,
      actor: opts.actor || null, reason: opts.reason || '', rewindId: opts.rewindId || null
    });
    o.history.push(ev);
    return ev;
  }

  /* ---------------- 付款守恒 ---------------- */

  function moveMoney(w, from, to, amount, opts) {
    opts = opts || {};
    const a = w.money.accounts;
    if (a[from] === undefined || a[to] === undefined) throw new Error('未知资金账户 ' + from + ' -> ' + to);
    if (a[from] < amount) throw new Error('余额不足: ' + from + '=' + a[from] + ' 需要 ' + amount);
    a[from] -= amount;
    a[to] += amount;
    const ev = record(w, {
      kind: 'MONEY', from, to, amount, order: opts.order || null,
      reason: opts.reason || '', actor: opts.actor || null
    });
    w.money.log.push(ev);
    return ev;
  }

  function creditOutside(w, account, amount, reason) {
    const a = w.money.accounts;
    a[account] = (a[account] || 0) + amount;
    const ev = record(w, { kind: 'MONEY_WRONG_CREDIT', from: '_outside_compensation', to: account, amount, reason });
    w.money.log.push(ev);
    return ev;
  }

  /* ---------------- 历史快照重建（倒带检查点） ---------------- */

  function containerMembersAt(w, cid, k) {
    let members = (w.initialMembership[cid] || []).slice();
    for (const ev of w.log) {
      if (ev.tick > k) break;
      if (ev.kind !== 'MOVE') continue;
      if (ev.from === cid) members = members.filter((u) => u !== ev.uid);
      if (ev.to === cid && !members.includes(ev.uid)) members.push(ev.uid);
    }
    return members;
  }

  function objectLocAt(w, uid, k) {
    const o = w.objects.get(uid);
    let cid = o ? o.history.find((h) => h.kind === 'INIT').to : null;
    for (const ev of w.log) {
      if (ev.tick > k) break;
      if (ev.kind === 'MOVE' && ev.uid === uid) cid = ev.to;
    }
    return cid;
  }

  function objectFormAt(w, uid, k) {
    let form = w.initialForms[uid];
    for (const ev of w.log) {
      if (ev.tick > k) break;
      if (ev.kind === 'FORM' && ev.uid === uid) form = ev.to;
    }
    return form;
  }

  function targetKey(target) {
    return target.type === 'object' ? 'obj:' + target.uid : 'ctr:' + target.cid;
  }

  function normTarget(t) {
    if (!t || t.type) return t;
    if (t.kind === 'obj' || t.kind === 'object') return { type: 'object', uid: t.uid };
    if (t.kind === 'ctr' || t.kind === 'container') return { type: 'container', cid: t.cid };
    return t;
  }

  function checkpointsFor(w, rawTarget) {
    const target = normTarget(rawTarget);
    const out = [];
    if (target.type === 'object') {
      const o = w.objects.get(target.uid);
      if (!o) return out;
      const ticks = [0];
      for (const h of o.history) if (h.tick > 0 && !ticks.includes(h.tick)) ticks.push(h.tick);
      ticks.sort((a, b) => a - b);
      for (const k of ticks) {
        out.push({
          tick: k,
          locCid: objectLocAt(w, target.uid, k),
          form: objectFormAt(w, target.uid, k),
          label: describeLoc(objectLocAt(w, target.uid, k)) + ' · ' + (objectFormAt(w, target.uid, k) === 'consumed' ? '已消耗' : '形态完好')
        });
      }
    } else {
      const c = w.containers.get(target.cid);
      const ticks = [0];
      for (const ev of w.log) {
        if ((ev.kind === 'MOVE' && (ev.from === target.cid || ev.to === target.cid)) ||
            (ev.kind === 'REWIND' && ev.target === targetKey(target))) {
          if (!ticks.includes(ev.tick)) ticks.push(ev.tick);
        }
      }
      if (target.cid === MARKET_DOMAIN && w.market && w.market.beforeBTick != null && !ticks.includes(w.market.beforeBTick)) {
        ticks.push(w.market.beforeBTick);
      }
      ticks.sort((a, b) => a - b);
      for (const k of ticks) {
        const members = containerMembersAt(w, target.cid, k);
        out.push({ tick: k, members: members.slice(), label: (c ? c.name : target.cid) + ' · ' + (members.length ? members.join('、') : '空') });
      }
    }
    return out;
  }

  function describeLoc(cid) {
    const c = this && this.containers ? this.containers.get(cid) : null;
    const names = {
      'ground:yard': '庭院地面', pedestal: '钟台基座', 'chest:chest1': '旧归档木箱',
      'bag:player': '玩家背包', 'bag:ashi': '阿拾挎包', 'bag:seller': '卖家口袋',
      'counter:tray': '柜台冻结盘', 'bag:buyerA': '阿卯行囊', 'bag:buyerB': '阿辰行囊',
      'door:east': '东门', 'beyond:east': '门后通道',
      'shelf:1': '陈列柜·壹号', 'shelf:2': '陈列柜·贰号'
    };
    return names[cid] || (c ? c.name : cid);
  }

  /* ---------------- 倒带引擎：域内状态回贴，身份唯一，域外记录保留 ---------------- */

  function rewindNode(w, rawTarget, k, opts) {
    const target = normTarget(rawTarget);
    opts = opts || {};
    k = Math.max(0, Math.min(w.tick, Number(k) || 0));
    w.rewinds += 1;
    const rwId = 'RW-' + String(w.rewinds).padStart(2, '0');
    const tk = targetKey(target);
    const rw = record(w, {
      kind: 'REWIND', rwId, target: tk, targetType: target.type,
      uid: target.uid || null, cid: target.cid || null,
      checkpoint: k, actor: opts.actor || 'player',
      domain: target.type === 'container' ? target.cid : null
    });

    const moves = [];
    const restoredUids = [];

    if (target.type === 'container') {
      const desired = containerMembersAt(w, target.cid, k);
      for (const uid of desired) {
        const o = w.objects.get(uid);
        if (!o) continue;
        restoredUids.push(uid);
        if (o.loc.cid !== target.cid) {
          const ev = move(w, uid, target.cid, {
            actor: opts.actor || 'player', reason: 'rewind-restore', rewindId: rwId,
            detail: '倒带回贴：恢复到第 ' + k + ' 拍的容器成员'
          });
          if (ev) moves.push(ev);
        }
      }
    } else {
      const uid = target.uid;
      const desiredLoc = objectLocAt(w, uid, k);
      const desiredForm = objectFormAt(w, uid, k);
      restoredUids.push(uid);
      const o = w.objects.get(uid);
      if (o.loc.cid !== desiredLoc) {
        const ev = move(w, uid, desiredLoc, {
          actor: opts.actor || 'player', reason: 'rewind-restore', rewindId: rwId,
          detail: '倒带回贴：位置恢复到第 ' + k + ' 拍（同一身份）'
        });
        if (ev) moves.push(ev);
      }
      if (o.form !== desiredForm) {
        setForm(w, uid, desiredForm, { actor: opts.actor || 'player', reason: 'rewind-restore-form', rewindId: rwId });
      }
    }

    const outsideRecords = [];
    const conflicts = [];
    for (const uid of restoredUids) {
      const o = w.objects.get(uid);
      for (const h of o.history) {
        if (h.tick > k && h.kind !== 'INIT') {
          outsideRecords.push({ uid, tick: h.tick, kind: h.kind, from: h.from || null, to: h.to || null, actor: h.actor || null, reason: h.reason || '' });
        }
        if (h.tick > k && h.kind === 'MOVE' && target.type === 'container' &&
            h.from !== target.cid && h.to !== target.cid && h.reason !== 'rewind-restore') {
          conflicts.push({ uid, tick: h.tick, from: h.from, to: h.to, actor: h.actor });
        }
      }
    }

    const report = { rwId, target: tk, checkpoint: k, moves: moves.map((m) => ({ uid: m.uid, from: m.from, to: m.to })), outsideRecords, conflicts };
    w.lastRewind = report;
    record(w, {
      kind: 'REWIND_APPLIED', rwId, checkpoint: k,
      restored: restoredUids, moveCount: moves.length,
      outsideCount: outsideRecords.length, conflictCount: conflicts.length
    });
    return report;
  }

  /* ---------------- 核对：物权 / 付款 / 通行资格 / 三件套指标 ---------------- */

  function boxCounts(w, uid) {
    uid = uid || BOX_UID;
    const matrix = {};
    for (const c of w.containers.values()) matrix[c.id] = c.items.includes(uid) ? 1 : 0;
    const o = w.objects.get(uid);
    return {
      uid,
      exists: !!o,
      currentCid: o ? o.loc.cid : null,
      marker: o ? o.marker : null,
      matrix,
      ground: matrix['ground:yard'] || 0,
      playerBag: matrix['bag:player'] || 0,
      ashiBag: matrix['bag:ashi'] || 0,
      pedestal: matrix['pedestal'] || 0,
      chest: matrix['chest:chest1'] || 0,
      acrossAll: Object.values(matrix).reduce((a, b) => a + b, 0)
    };
  }

  function indicators(w) {
    const tokens = [...w.objects.values()].filter((o) => o.kind === 'wind-token');
    const consumed = tokens.filter((o) => o.form === 'consumed');
    const live = tokens.filter((o) => o.form !== 'consumed');
    const tokenByLoc = {};
    for (const t of tokens) tokenByLoc[t.loc.cid] = (tokenByLoc[t.loc.cid] || 0) + 1;
    const moneyTotal = Object.values(w.money.accounts).reduce((a, b) => a + b, 0);
    const evB = w.passEvidence.buyerB || null;
    return {
      passage: {
        buyerA: { granted: !!w.passes.buyerA, evidence: w.passEvidence.buyerA || null, ok: !!(w.passes.buyerA && w.passEvidence.buyerA && w.passEvidence.buyerA.kind === 'consumed-token') },
        buyerB: { granted: !!w.passes.buyerB, evidence: evB, ok: !!(w.passes.buyerB && evB && evB.kind === 'consumed-token') }
      },
      spendable: {
        seller: w.money.accounts['wallet:seller'],
        buyerA: w.money.accounts['wallet:buyerA'],
        buyerB: w.money.accounts['wallet:buyerB'],
        frozenOrderA: w.money.accounts['frozen:orderA'],
        frozenOrderB: w.money.accounts['frozen:orderB'],
        total: moneyTotal,
        initialTotal: w.money.initialTotal
      },
      items: {
        tokenIdentities: tokens.length,
        expectedTokenIdentities: w.market.tokenIds.length,
        liveTokens: live.length,
        consumedTokens: consumed.length,
        tokenByLoc,
        extraIdentities: tokens.filter((t) => !w.market.tokenIds.includes(t.uid)).map((t) => t.uid),
        box: boxCounts(w)
      }
    };
  }

  function checkInvariants(w) {
    const checks = [];
    const add = (id, label, ok, detail) => checks.push({ id, label, ok: !!ok, detail: detail || '' });

    let membershipOk = true;
    const detailParts = [];
    for (const c of w.containers.values()) {
      for (const uid of c.items) {
        const o = w.objects.get(uid);
        if (!o) { membershipOk = false; detailParts.push(c.id + ' 含未知身份 ' + uid); continue; }
        if (o.loc.cid !== c.id) { membershipOk = false; detailParts.push(uid + ' 位置 ' + o.loc.cid + ' 与成员表 ' + c.id + ' 不一致'); }
      }
    }
    for (const o of w.objects.values()) {
      const c = w.containers.get(o.loc.cid);
      if (!c || !c.items.includes(o.uid)) { membershipOk = false; detailParts.push(o.uid + ' 不在其声明容器中'); }
    }
    add('container-consistency', '容器成员表与物体当前位置双向一致', membershipOk, detailParts.join('；'));

    const box = boxCounts(w);
    add('box-singleton', '倒带箱同一身份 ⑦ 只存在一份（地面+背包+钟台+木箱合计=1）',
      box.exists && box.acrossAll === 1 && box.marker === BOX_MARKER,
      '当前位置=' + describeLoc(box.currentCid) + '；地面=' + box.ground + ' 玩家背包=' + box.playerBag + ' 阿拾挎包=' + box.ashiBag + ' 钟台=' + box.pedestal + ' 木箱=' + box.chest + '；跨容器合计=' + box.acrossAll);

    const ind = indicators(w);
    add('token-set', '风刻令牌身份集合守恒（始终 TOK-A / TOK-B 两件，倒带不复制）',
      ind.items.tokenIdentities === ind.items.expectedTokenIdentities && ind.items.extraIdentities.length === 0,
      '现有身份=' + tokensText(w) + (ind.items.extraIdentities.length ? '；多出复制件 ' + ind.items.extraIdentities.join('、') : ''));

    const moneyTotal = ind.spendable.total;
    add('money-conservation', '付款守恒：所有钱包与冻结账户总额不变（初始 ' + w.money.initialTotal + ' 币）',
      moneyTotal === w.money.initialTotal,
      '当前总额=' + moneyTotal + '；卖家可花=' + ind.spendable.seller + '；阿辰钱包=' + ind.spendable.buyerB + '；B单冻结=' + ind.spendable.frozenOrderB);

    add('pass-evidence-A', '阿卯的东门通行资格有消耗凭证（TOK-A 已在门旁消耗）',
      !w.passes.buyerA || ind.passage.buyerA.ok, JSON.stringify(ind.passage.buyerA.evidence || null));
    add('pass-evidence-B', '阿辰的通行资格必须有被消耗的令牌作凭证，直授/补发不算',
      ind.passage.buyerB.ok || !w.passes.buyerB,
      w.passes.buyerB ? ('证据=' + JSON.stringify(w.passEvidence.buyerB || null)) : '阿辰尚未获得通行资格');

    const mb = w.market;
    if (mb.phase === 'settled') {
      const settledMoney = w.money.log.some((e) => e.kind === 'MONEY' && e.order === 'B' && e.reason === 'settle-compensate');
      const handover = w.log.some((e) => e.kind === 'MOVE' && e.uid === 'TOK-B' && e.reason === 'compensate-handover');
      add('orderB-settled', 'B 单补偿交易：冻结 10 币已交割卖家、同一 TOK-B 已交阿辰',
        w.money.accounts['frozen:orderB'] === 0 && settledMoney && handover,
        'frozen:orderB=' + w.money.accounts['frozen:orderB']);
      add('orderB-pass', 'B 单闭环：阿辰消耗 TOK-B 后取得门后通行资格',
        ind.passage.buyerB.ok && w.objects.get('TOK-B').form === 'consumed',
        'TOK-B 形态=' + w.objects.get('TOK-B').form);
    } else if (mb.phase === 'cancelled') {
      const refund = w.money.log.some((e) => e.kind === 'MONEY' && e.order === 'B' && e.reason === 'refund-cancel');
      add('orderB-cancelled', 'B 单拒绝跨越：冻结款原路退回阿辰，TOK-B 留在卖家口袋，无通行资格',
        w.money.accounts['frozen:orderB'] === 0 && w.money.accounts['wallet:buyerB'] === 10 &&
        w.objects.get('TOK-B').loc.cid === MARKET_DOMAIN && !w.passes.buyerB && refund,
        '阿辰余额=' + w.money.accounts['wallet:buyerB'] + '；TOK-B 位置=' + describeLoc(w.objects.get('TOK-B').loc.cid));
    } else if (mb.phase === 'disputed' || mb.phase === 'B-paid') {
      add('orderB-frozen', 'B 单进行中：柜台冻结 10 币且未结算给卖家（卖家不可花）',
        w.money.accounts['frozen:orderB'] === 10 && w.money.accounts['wallet:seller'] === 10,
        'frozen:orderB=' + w.money.accounts['frozen:orderB'] + '；卖家钱包(含A单结算10)=' + w.money.accounts['wallet:seller']);
    }

    const passages = w.door.passages || [];
    const passageOk = passages.every((p, i) => p.order === i + 1) && passages.every((p, i) => i === 0 || p.tick >= passages[i - 1].tick);
    add('door-passage-order', '门口经过单独成册：角色经过门口的先后次序连续、拍点单调不减',
      passageOk, passages.map((p) => p.order + '.' + p.actor + '@t' + p.tick).join('，') || '尚无经过');

    const shop = w.shop;
    if (shop && shop.opened) {
      const copies = [...w.objects.values()].filter((o) => o.kind === 'loan-copy');
      add('shop-copy-identity', '时间商铺：同一复制品身份唯一（借阅与转赠都是同一 uid，未铸造副本）',
        copies.length === 1 && copies[0].uid === SHOP_COPY_UID,
        'loan-copy 件数=' + copies.length);
      add('shop-receipt-shelf-only', '收据只附货架号：不附身份 uid，过户须在账本与实柜间另验',
        shop.receipts.every((r) => typeof r.shelf === 'string' && r.shelf && !('uid' in r)),
        shop.receipts.map((r) => r.id + '@' + r.shelf).join('、') || '尚无收据');
      add('shop-no-borrowed-gift', '同价≠同物：借本未归时受赠人不能拿走借本',
        !(shop.lentTo && shop.giftBasis),
        shop.lentTo ? '借出中：' + shop.lentTo : '无未归借本');
      if (shop.giftBasis) {
        const b = shop.giftBasis;
        add('shop-gift-basis', '已转赠新客：留有当时的依据（收据＋账本＋可用钥匙柜号＋区域钟读数）',
          !!(b.receiptId && b.ledgerId && b.cabinet && b.custodyClock != null),
          JSON.stringify({ receipt: b.receiptId, ledger: b.ledgerId, cabinet: b.cabinet, clock: b.custodyClock }));
      }
    }

    const rewindMints = w.log.filter((e) => e.kind === 'REWIND').length;
    add('rewind-append-only', '每次倒带都追加 REWIND 记录且不删除域外持有记录',
      rewindMints === w.rewinds, 'REWIND 事件 ' + rewindMints + ' 条');

    const ok = checks.every((c) => c.ok);
    return { ok, checks, failed: checks.filter((c) => !c.ok) };
  }

  function tokensText(w) {
    return [...w.objects.values()].filter((o) => o.kind === 'wind-token').map((o) => o.uid + '(' + o.form + '@' + o.loc.cid + ')').join('，');
  }

  function marketEvidence(w) {
    const published = new Set(w.counter.ledger.map((e) => e.order));
    return {
      orderA: { published: published.has('A'), frozen: w.money.accounts['frozen:orderA'] },
      orderB: {
        published: published.has('B'),
        frozen: w.money.accounts['frozen:orderB'],
        pending: w.counter.pending.some((p) => p.order === 'B')
      },
      ledger: w.counter.ledger.slice()
    };
  }

  /* ---------------- 庭院：可拾取倒带箱的交互动作 ---------------- */

  function playerPickupBox(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid !== 'ground:yard') return false;
    move(w, BOX_UID, 'bag:player', { actor: 'player', reason: 'pickup', detail: '你拾取了倒带箱 ⑦，获得圈定倒转能力' });
    setActivity(w, 'player', '背着倒带箱');
    return true;
  }

  function playerPlaceBoxPedestal(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid !== 'bag:player') return false;
    move(w, BOX_UID, 'pedestal', { actor: 'player', reason: 'place-goal', detail: '把倒带箱放上钟台基座（局内目标：钟台归位）' });
    w.yard.homeTick = w.tick;
    setActivity(w, 'player', '钟台归位');
    return true;
  }

  function playerDropBox(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid !== 'bag:player') return false;
    move(w, BOX_UID, 'ground:yard', { actor: 'player', reason: 'drop', detail: '把倒带箱放回庭院地面' });
    setActivity(w, 'player', '放下倒带箱');
    return true;
  }

  function ashiPickupFromPedestal(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid !== 'pedestal') return false;
    setActivity(w, 'ashi', '走向钟台，巡检取箱');
    move(w, BOX_UID, 'bag:ashi', { actor: 'ashi', reason: 'external-pickup', detail: '阿拾巡检时拿起倒带箱（物件曾被另一个人拿起）' });
    return true;
  }

  function ashiPlaceInChest(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid !== 'bag:ashi') return false;
    setActivity(w, 'ashi', '把箱子归档进旧木箱');
    move(w, BOX_UID, 'chest:chest1', { actor: 'ashi', reason: 'archive-chest', detail: '阿拾把倒带箱放入旧归档木箱' });
    w.yard.ashied = true;
    return true;
  }

  function ashiPatrolReaction(w) {
    const o = w.objects.get(BOX_UID);
    if (o.loc.cid === 'pedestal') {
      setActivity(w, 'ashi', '巡检返回：见 ⑦ 已归位钟台，不再归档');
      record(w, { kind: 'PATROL_HOLD', actor: 'ashi', uid: BOX_UID, text: '阿拾的路线继续：确认钟台归位后离开' });
      return 'hold';
    }
    if (o.loc.cid === 'ground:yard') {
      setActivity(w, 'ashi', '巡检路线再次经过，收走地面箱子');
      move(w, BOX_UID, 'bag:ashi', { actor: 'ashi', reason: 'patrol-pickup', detail: '倒带之后世界继续：阿拾再次拿起 ⑦' });
      move(w, BOX_UID, 'chest:chest1', { actor: 'ashi', reason: 'archive-chest', detail: '阿拾再次把 ⑦ 放入旧木箱' });
      return 'recollect';
    }
    return 'none';
  }

  function scheduleYardArchival(w) {
    schedule(w, 3, () => ashiPickupFromPedestal(w));
    schedule(w, 5, () => ashiPlaceInChest(w));
  }

  /* ---------------- 集市：一对同价买卖剧本 ---------------- */

  function startMarketAct(w) {
    if (w.market.started) return;
    w.market.started = true;
    w.market.phase = 'playing';
    w.market.orderA.status = 'playing';
    record(w, { kind: 'ACT_START', act: 'market', text: '第二幕开启：柜台集市，一对同价（10 币）买卖' });
    schedule(w, 1, () => marketA_pay(w));
  }

  function marketA_pay(w) {
    w.market.orderA.status = 'frozen';
    moveMoney(w, 'wallet:buyerA', 'frozen:orderA', PRICE, { order: 'A', reason: 'pay-freeze', actor: 'buyerA' });
    w.counter.pending.push({ id: 'LED-A', order: 'A', dueTick: w.tick + 1, text: '台账 A：阿卯付 10 币，柜台冻结（晚一拍入账）' });
    record(w, { kind: 'DEAL', order: 'A', text: '买卖 A：阿卯以 10 币订购风刻令牌（同价对的第一单）' });
    schedule(w, 1, () => marketA_recordSettle(w));
  }

  function marketA_recordSettle(w) {
    publishCounterDue(w);
    moveMoney(w, 'frozen:orderA', 'wallet:seller', PRICE, { order: 'A', reason: 'settle', actor: 'counter' });
    move(w, 'TOK-A', 'bag:buyerA', { actor: 'seller', reason: 'trade-handover', detail: '老贾把令牌甲交给阿卯（A 单交割）' });
    w.market.orderA.status = 'settled';
    schedule(w, 1, () => marketA_consumeDoor(w));
  }

  function marketA_consumeDoor(w) {
    move(w, 'TOK-A', 'door:east', { actor: 'buyerA', reason: 'consume-at-door', detail: '阿卯在东门消耗令牌甲，风刻开启门闩' });
    setForm(w, 'TOK-A', 'consumed', { actor: 'buyerA', reason: 'consume' });
    w.door.open = true;
    w.passes.buyerA = true;
    w.passEvidence.buyerA = { kind: 'consumed-token', uid: 'TOK-A', tick: w.tick };
    const pa = w.people.get('buyerA');
    pa.x = 96; pa.y = 15; pa.activity = '已穿过东门，在门后继续活动';
    record(w, { kind: 'DOOR_OPEN', actor: 'buyerA', uid: 'TOK-A', text: '东门开启：阿卯消耗道具开门，取得门后通行资格并穿过' });
    noteDoorPassage(w, 'buyerA', '消耗 TOK-A 后穿过');
    schedule(w, 1, () => marketB_deal(w));
  }

  function marketB_deal(w) {
    w.market.phase = 'playing';
    w.market.orderB.status = 'agreed';
    w.market.beforeBTick = w.tick;
    record(w, { kind: 'DEAL', order: 'B', text: '买卖 B：阿辰以同样的 10 币订购令牌乙（同价对的第二单）' });
    setActivity(w, 'buyerB', '与老贾议价成交');
    schedule(w, 1, () => marketB_pay(w));
  }

  function marketB_pay(w) {
    w.market.orderB.status = 'frozen';
    moveMoney(w, 'wallet:buyerB', 'frozen:orderB', PRICE, { order: 'B', reason: 'pay-freeze', actor: 'buyerB' });
    w.counter.pending.push({ id: 'LED-B', order: 'B', dueTick: w.tick + 1, text: '台账 B：阿辰付 10 币，货款只在柜台冻结（记录晚一拍）' });
    move(w, 'TOK-B', 'bag:buyerB', { actor: 'seller', reason: 'trade-handover', detail: '老贾见到冻结盘里的 10 币，先把令牌乙交给阿辰；柜台台账尚未入账' });
    w.market.phase = 'B-paid';
    w.gate = 'market-evidence';
    setActivity(w, 'buyerB', '接过令牌乙，走向东门');
    schedule(w, 2, () => marketB_doorAttempt(w));
    record(w, { kind: 'EVIDENCE_GATE', text: '证据窗口：B 单货款已冻结、令牌已交付，但柜台记录晚一拍才到' });
  }

  function marketB_doorAttempt(w) {
    if (w.passes.buyerB || w.objects.get('TOK-B').form === 'consumed') return;
    const b = w.objects.get('TOK-B');
    const mb = w.market;
    if (mb.phase === 'settled' && b.loc.cid === 'bag:buyerB') {
      return marketB_consume(w);
    }
    if (b.loc.cid === 'bag:buyerB' && mb.phase !== 'disputed' && mb.phase !== 'cancelled') {
      return marketB_consume(w);
    }
    if (mb.phase === 'disputed') {
      mb.bAtDoor = true;
      const pb = w.people.get('buyerB');
      pb.x = 90; pb.y = 44;
      setActivity(w, 'buyerB', '到达东门，却发现令牌乙已被倒回卖家口袋');
      record(w, { kind: 'DOOR_BLOCKED', actor: 'buyerB', uid: 'TOK-B', text: '阿辰仍继续活动走到东门：手中没有令牌乙，在门前等候（买方活动未随倒带停止）' });
      return;
    }
    if (mb.phase === 'cancelled') {
      return marketB_turnBack(w);
    }
    schedule(w, 1, () => marketB_doorAttempt(w));
  }

  function marketB_consume(w) {
    move(w, 'TOK-B', 'door:east', { actor: 'buyerB', reason: 'consume-at-door', detail: '阿辰在东门消耗令牌乙' });
    setForm(w, 'TOK-B', 'consumed', { actor: 'buyerB', reason: 'consume' });
    w.door.open = true;
    w.passes.buyerB = true;
    w.passEvidence.buyerB = { kind: 'consumed-token', uid: 'TOK-B', tick: w.tick };
    w.market.bAtDoor = true;
    const pb = w.people.get('buyerB');
    pb.x = 96; pb.y = 15; pb.activity = '消耗令牌乙，穿过东门';
    record(w, { kind: 'DOOR_OPEN', actor: 'buyerB', uid: 'TOK-B', text: '阿辰消耗令牌乙合法开门，门后通行资格成立' });
    noteDoorPassage(w, 'buyerB', '消耗 TOK-B 后穿过');
  }

  function marketB_turnBack(w) {
    if (w.market.turnBackDone) return;
    w.market.turnBackDone = true;
    w.market.bAtDoor = false;
    const pb = w.people.get('buyerB');
    pb.x = 82; pb.y = 62; pb.activity = '拒绝跨越，持退款返回集市';
    setActivity(w, 'seller', '收回订单 B，令牌乙仍在口袋');
    record(w, { kind: 'B_TURN_BACK', actor: 'buyerB', text: '阿辰拒绝跨越东门，携带退回的 10 币离开' });
  }

  function runMarketToGate(w) {
    if (!w.market.started) startMarketAct(w);
    let guard = 0;
    while (w.market.phase !== 'B-paid' && guard < 40) { step(w, 1); guard++; }
    return w.market.phase === 'B-paid';
  }

  function rewindSellerPocket(w, checkpointTick) {
    const k = checkpointTick == null ? (w.market.beforeBTick || 4) : checkpointTick;
    const report = rewindNode(w, { type: 'container', cid: MARKET_DOMAIN }, k, { actor: 'player' });
    w.market.phase = 'disputed';
    w.market.orderB.status = 'disputed';
    w.market.rewindReport = report;
    w.gate = null;
    record(w, { kind: 'DECISION_OPEN', text: '卖家口袋已倒回交易前；买家阿辰仍在世界时钟中继续活动，等待抉择' });
    return report;
  }

  function resolveCompensate(w) {
    const mb = w.market;
    if (mb.phase !== 'disputed') throw new Error('当前阶段不能补偿交易: ' + mb.phase);
    if (mb.wrongApplied) throw new Error('请先撤销错误补偿注入');
    for (const p of w.counter.pending) if (p.order === 'B') p.superseded = true;
    w.counter.pending = w.counter.pending.filter((p) => !p.superseded);
    if (!w.counter.ledger.some((e) => e.order === 'B')) {
      w.counter.ledger.push({ id: 'LED-B-COMP', order: 'B', tick: w.tick, text: '台账 B（补偿对账）：冻结 10 币核对无误，补记入帐' });
      record(w, { kind: 'COUNTER_PUBLISH', order: 'B', id: 'LED-B-COMP', text: '晚到的柜台记录在补偿对账时补齐' });
    }
    moveMoney(w, 'frozen:orderB', 'wallet:seller', PRICE, { order: 'B', reason: 'settle-compensate', actor: 'counter' });
    move(w, 'TOK-B', 'bag:buyerB', { actor: 'player', reason: 'compensate-handover', detail: '补偿交易：把倒回口袋的同一身份 TOK-B 重新交割给阿辰（不复制）' });
    mb.phase = 'settled';
    mb.orderB.status = 'settled';
    w.gate = null;
    record(w, { kind: 'CHOICE_COMPENSATE', text: '选择补偿交易：凭柜台冻结记录对账，同一令牌交割，货款守恒' });
    schedule(w, 1, () => marketB_doorAttempt(w));
    return checkInvariants(w);
  }

  function resolveRefuse(w) {
    const mb = w.market;
    if (mb.phase !== 'disputed') throw new Error('当前阶段不能拒绝跨越: ' + mb.phase);
    if (mb.wrongApplied) throw new Error('请先撤销错误补偿注入');
    for (const p of w.counter.pending) if (p.order === 'B') p.superseded = true;
    w.counter.pending = w.counter.pending.filter((p) => !p.superseded);
    moveMoney(w, 'frozen:orderB', 'wallet:buyerB', PRICE, { order: 'B', reason: 'refund-cancel', actor: 'counter' });
    mb.phase = 'cancelled';
    mb.orderB.status = 'refunded';
    w.passes.buyerB = false;
    delete w.passEvidence.buyerB;
    w.gate = null;
    record(w, { kind: 'CHOICE_REFUSE', text: '选择拒绝跨越：B 单撤单，冻结款原路退回阿辰，TOK-B 留在卖家口袋' });
    schedule(w, 1, () => marketB_turnBack(w));
    schedule(w, 2, () => { if (w.market.phase === 'cancelled') marketB_turnBack(w); });
    return checkInvariants(w);
  }

  /* 错误补偿（故意的错误示范）：复制令牌 + 直授通行 + 虚增卖家余额，三件套同时露馅 */
  function applyWrongCompensation(w) {
    const mb = w.market;
    if (mb.wrongApplied) return checkInvariants(w);
    const copy = {
      uid: 'TOK-B-COPY', marker: '仿', kind: 'wind-token', name: '风刻令牌·乙（补发复制件）',
      price: PRICE, form: 'intact', rewindable: ['form', 'loc'],
      loc: { cid: 'bag:buyerB' }, history: []
    };
    addObject(w, copy);
    record(w, { kind: 'WRONG_MINT', uid: 'TOK-B-COPY', text: '错误补偿①：不核对物权，直接补发一枚新令牌（身份被复制）' });
    w.passes.buyerB = true;
    w.passEvidence.buyerB = { kind: 'wrong-free-grant', uid: null, tick: w.tick, note: '一键直授，无消耗凭证' };
    record(w, { kind: 'WRONG_PASS', actor: 'system', text: '错误补偿②：因东门已开就直授阿辰门后通行资格（无消耗）' });
    creditOutside(w, 'wallet:seller', PRICE, 'wrong-compensation-credit');
    record(w, { kind: 'WRONG_MONEY', text: '错误补偿③：不动柜台冻结款，又给卖家虚增 10 币可花余额（付款不守恒）' });
    mb.wrongApplied = true;
    return checkInvariants(w);
  }

  function undoWrongCompensation(w) {
    if (!w.market.wrongApplied) return checkInvariants(w);
    const copy = w.objects.get('TOK-B-COPY');
    if (copy) {
      const c = w.containers.get(copy.loc.cid);
      if (c) c.items = c.items.filter((u) => u !== 'TOK-B-COPY');
      w.objects.delete('TOK-B-COPY');
      record(w, { kind: 'WRONG_UNDO', uid: 'TOK-B-COPY', text: '撤销错误补偿：移除复制身份 TOK-B-COPY' });
    }
    w.money.accounts['wallet:seller'] = Math.max(0, w.money.accounts['wallet:seller'] - PRICE);
    record(w, { kind: 'WRONG_UNDO', text: '撤销错误补偿：冲回虚增的 10 币' });
    w.passes.buyerB = false;
    delete w.passEvidence.buyerB;
    w.market.wrongApplied = false;
    return checkInvariants(w);
  }

  /* ---------------- 时间商铺：借阅与转赠（独立于倒带引擎的交付接口，复用其历史重建） ---------------- */

  function openTimeShop(w) {
    const shop = w.shop;
    if (shop.opened) return false;
    shop.opened = true;
    shop.outcome = 'custody';
    record(w, { kind: 'SHOP_OPEN', text: '时间商铺开张：同一复制品在陈列柜代存，收据只附货架号' });
    return true;
  }

  function lendCopy(w, borrower) {
    const shop = w.shop;
    borrower = borrower || 'buyerA';
    if (!shop.opened) throw new Error('时间商铺尚未开张');
    if (shop.lentTo) throw new Error('同一复制品已借出（' + shop.lentTo + '），须先归还');
    if (shop.giftBasis) throw new Error('同一复制品已转赠，商铺不再持有');
    const copy = w.objects.get(shop.copyUid);
    const shelf = copy.loc.cid;
    if (SHOP_SHELVES.indexOf(shelf) < 0) throw new Error('同一复制品不在陈列柜中，无法办理借阅');
    move(w, copy.uid, 'bag:' + borrower, { actor: 'seller', reason: 'shop-lend', detail: '时间商铺借出同一复制品，借阅人 ' + borrower });
    shop.lentTo = borrower;
    shop.lentTick = w.tick;
    shop.outcome = 'lent';
    const receipt = { id: 'RC-' + (++shop.seq), kind: 'lend', shelf, tick: w.tick };
    shop.receipts.push(receipt);
    shop.ledger.push({ id: 'SL-' + shop.seq, kind: 'lend', uid: copy.uid, shelf, tick: w.tick, text: '账本：借出 ' + copy.uid + '（货架 ' + shelf + ' → ' + borrower + '）' });
    record(w, { kind: 'SHOP_LEND', uid: copy.uid, shelf, actor: borrower, text: '借阅：同一复制品借出给 ' + borrower + '；收据 ' + receipt.id + ' 只附货架号 ' + shelf });
    return receipt;
  }

  function returnCopy(w) {
    const shop = w.shop;
    if (!shop.opened) throw new Error('时间商铺尚未开张');
    if (!shop.lentTo) throw new Error('当前没有借出的复制品');
    const borrower = shop.lentTo;
    const receipt = shop.receipts.slice().reverse().find((r) => r.kind === 'lend');
    const shelf = receipt.shelf;
    move(w, shop.copyUid, shelf, { actor: borrower, reason: 'shop-return', detail: '借阅人按收据货架号归还同一复制品' });
    shop.lentTo = null;
    shop.returnedTick = w.tick;
    shop.outcome = 'custody';
    shop.ledger.push({ id: 'SL-' + (++shop.seq), kind: 'return', uid: shop.copyUid, shelf, tick: w.tick, text: '账本：归还 ' + shop.copyUid + ' 回货架 ' + shelf });
    record(w, { kind: 'SHOP_RETURN', uid: shop.copyUid, shelf, actor: borrower, text: '归还：同一复制品回到 ' + shelf + '（架上代存）' });
    return shelf;
  }

  function consignVoucher(w, keeper) {
    const shop = w.shop;
    keeper = keeper || 'ashi';
    if (!shop.opened) throw new Error('时间商铺尚未开张');
    move(w, shop.voucherUid, 'bag:' + keeper, { actor: 'seller', reason: 'consign-voucher', detail: '把寄售凭证交给另一角色（' + keeper + '）保管' });
    shop.voucherKeeper = keeper;
    record(w, { kind: 'SHOP_VOUCHER', uid: shop.voucherUid, actor: keeper, text: '寄售凭证已交 ' + keeper + '：账本与实柜之间多一道人手核对' });
    return keeper;
  }

  /* 验收：可用钥匙的柜号 = 账本登记的代存货架，且确有钥匙能开 */
  function shopAcceptance(w) {
    const shop = w.shop;
    const entry = shop.ledger.slice().reverse().find((e) => e.uid === shop.copyUid && e.shelf);
    const shelf = entry ? entry.shelf : null;
    const keys = [...w.objects.values()].filter((o) => o.kind === 'cabinet-key');
    const usableKey = keys.find((k) => k.opens === shelf) || null;
    return {
      usable: !!usableKey,
      cabinet: usableKey ? shelf : null,
      keyUid: usableKey ? usableKey.uid : null,
      ledgerShelf: shelf,
      keys: keys.map((k) => ({ uid: k.uid, opens: k.opens, usable: !!(usableKey && k.uid === usableKey.uid) }))
    };
  }

  /* 在账本与实际可打开的陈列柜间验证身份；区域钟读数复用倒带引擎的历史重建 */
  function verifyConsignment(w, custodyClock) {
    const shop = w.shop;
    const k = custodyClock == null ? w.tick : Math.max(0, Math.floor(Number(custodyClock) || 0));
    const acc = shopAcceptance(w);
    const locAt = objectLocAt(w, shop.copyUid, k);
    const reasons = [];
    if (!acc.ledgerShelf) reasons.push('账本尚无代存登记');
    else if (!acc.cabinet) reasons.push('没有能开账本货架 ' + acc.ledgerShelf + ' 的钥匙');
    if (acc.cabinet && locAt !== acc.cabinet) reasons.push('区域钟第 ' + k + ' 拍读数=' + describeLoc(locAt) + '，不在代存货架');
    if (!shop.voucherKeeper) reasons.push('寄售凭证尚未交给另一角色');
    return { ok: reasons.length === 0, custodyClock: k, ledgerShelf: acc.ledgerShelf, keyCabinet: acc.cabinet, keyUid: acc.keyUid, locAt, reasons };
  }

  function giftCopy(w, recipient, opts) {
    const shop = w.shop;
    opts = opts || {};
    recipient = recipient || 'buyerB';
    if (!shop.opened) throw new Error('时间商铺尚未开张');
    if (shop.giftBasis) throw new Error('同一复制品已转赠，不可重复过户');
    if (shop.lentTo) {
      throw new Error('借本未归：同一复制品仍在 ' + shop.lentTo + ' 手中；同价≠同物，受赠人不能拿走借本');
    }
    const custodyClock = opts.custodyClock != null ? opts.custodyClock : (shop.custodyClock != null ? shop.custodyClock : w.tick);
    const v = verifyConsignment(w, custodyClock);
    if (!v.ok) {
      shop.outcome = 'custody';
      record(w, { kind: 'SHOP_HOLD', uid: shop.copyUid, custodyClock: v.custodyClock, text: '暂缓过户（架上代存）：' + v.reasons.join('；') + '。不是拒绝所有过户——凭收据可换读数重验' });
      return { ok: false, outcome: 'custody', verify: v };
    }
    const copy = w.objects.get(shop.copyUid);
    const shelf = copy.loc.cid;
    move(w, copy.uid, 'bag:' + recipient, { actor: 'seller', reason: 'shop-gift', detail: '转赠：同一复制品过户给新客 ' + recipient });
    const receipt = { id: 'RC-' + (++shop.seq), kind: 'gift', shelf, tick: w.tick };
    shop.receipts.push(receipt);
    const entry = { id: 'SL-' + shop.seq, kind: 'gift', uid: copy.uid, shelf, tick: w.tick, text: '账本：转赠 ' + copy.uid + ' 给新客 ' + recipient };
    shop.ledger.push(entry);
    shop.giftBasis = {
      tick: w.tick,
      custodyClock: v.custodyClock,
      receiptId: receipt.id,
      ledgerId: entry.id,
      keyUid: v.keyUid,
      cabinet: v.keyCabinet,
      shelf,
      recipient,
      voucherKeeper: shop.voucherKeeper,
      note: '转赠当时的依据：收据 ' + receipt.id + '（只附货架号 ' + shelf + '）＋账本 ' + entry.id + '＋可用钥匙 ' + v.keyUid + ' 开 ' + v.keyCabinet + '＋区域钟第 ' + v.custodyClock + ' 拍读数在架＋寄售凭证在 ' + shop.voucherKeeper + ' 手中'
    };
    shop.outcome = 'gifted';
    record(w, { kind: 'SHOP_GIFT', uid: copy.uid, shelf, actor: recipient, custodyClock: v.custodyClock, text: '转赠成立：新客 ' + recipient + ' 接过同一复制品；依据留档（' + receipt.id + ' / ' + entry.id + '）' });
    return { ok: true, outcome: 'gifted', verify: v, basis: shop.giftBasis };
  }

  function shopEvidence(w) {
    const shop = w.shop;
    return {
      opened: shop.opened,
      outcome: shop.outcome,
      lentTo: shop.lentTo,
      receipts: clone(shop.receipts),
      ledger: clone(shop.ledger),
      acceptance: shopAcceptance(w),
      giftBasis: shop.giftBasis ? clone(shop.giftBasis) : null,
      voucherKeeper: shop.voucherKeeper
    };
  }

  /* 时间商铺确定性样件剧本：同一复制品先被借出、后被转赠；唯一可变输入是区域钟读数 custody_clock */
  function runDeliveryScenario(input) {
    input = input || {};
    const custodyClock = Number.isFinite(+input.custody_clock) ? Math.max(0, Math.floor(+input.custody_clock)) : 3;
    const borrower = input.borrower || 'buyerA';
    const recipient = input.recipient || 'buyerB';
    const keeper = input.voucher_keeper || 'ashi';
    const w = createWorld();
    const rows = [];
    const copyAt = () => w.objects.get(SHOP_COPY_UID).loc.cid;

    openTimeShop(w);
    rows.push({ tick: w.tick, type: 'SHOP_OPEN', actor: 'seller', uid: SHOP_COPY_UID, from: null, to: copyAt(), detail: '时间商铺开张：同一复制品架上代存，收据只附货架号' });

    step(w, 1);
    const lendReceipt = lendCopy(w, borrower);
    rows.push({ tick: w.tick, type: 'LEND', actor: borrower, uid: SHOP_COPY_UID, from: lendReceipt.shelf, to: 'bag:' + borrower, detail: '先被借出：收据 ' + lendReceipt.id + ' 只附货架号 ' + lendReceipt.shelf });

    step(w, 1);
    consignVoucher(w, keeper);
    rows.push({ tick: w.tick, type: 'VOUCHER', actor: 'seller', uid: SHOP_VOUCHER_UID, from: 'counter:tray', to: 'bag:' + keeper, detail: '寄售凭证交给另一角色（' + keeper + '），账本与实柜之间多一道人手' });

    step(w, 1);
    const backShelf = returnCopy(w);
    rows.push({ tick: w.tick, type: 'RETURN', actor: borrower, uid: SHOP_COPY_UID, from: 'bag:' + borrower, to: backShelf, detail: '归还：同一复制品回到代存货架（架上代存）' });

    step(w, 1);
    w.shop.custodyClock = custodyClock;
    const gift = giftCopy(w, recipient, { custodyClock });
    if (gift.ok) {
      rows.push({ tick: w.tick, type: 'GIFT', actor: 'seller', uid: SHOP_COPY_UID, from: gift.basis.shelf, to: 'bag:' + recipient, detail: '后被转赠：新客接过同一复制品；依据 ' + gift.basis.receiptId + ' / ' + gift.basis.ledgerId + ' 留档' });
    } else {
      rows.push({ tick: w.tick, type: 'HOLD', actor: 'seller', uid: SHOP_COPY_UID, from: null, to: copyAt(), detail: '区域钟第 ' + custodyClock + ' 拍读数落在借出窗口：暂缓过户（架上代存）' });
    }

    step(w, 1);
    noteDoorPassage(w, borrower, '借阅人离店');
    rows.push({ tick: w.tick, type: 'DOOR_PASS', actor: borrower, uid: null, from: 'door:east', to: 'beyond:east', detail: '门口经过记录：第 1 位（借阅人）' });
    if (gift.ok) {
      step(w, 1);
      noteDoorPassage(w, recipient, '新客带同一复制品离店');
      rows.push({ tick: w.tick, type: 'DOOR_PASS', actor: recipient, uid: SHOP_COPY_UID, from: 'door:east', to: 'beyond:east', detail: '门口经过记录：第 2 位（新客）' });
    }

    const checks = checkInvariants(w);
    const copyMoves = w.objects.get(SHOP_COPY_UID).history.filter((h) => h.kind === 'MOVE');
    const lastMove = copyMoves[copyMoves.length - 1];
    return {
      input: { custody_clock: custodyClock, borrower, recipient, voucher_keeper: keeper },
      copyUid: SHOP_COPY_UID,
      rows,
      outcome: gift.ok ? 'gifted' : 'custody',
      outcomeLabel: gift.ok ? '已转赠新客' : '架上代存',
      handover: lastMove ? { tick: lastMove.tick, from: lastMove.from, to: lastMove.to, actor: lastMove.actor } : null,
      acceptance: shopAcceptance(w),
      receipts: clone(w.shop.receipts),
      ledger: clone(w.shop.ledger),
      giftBasis: gift.ok ? clone(w.shop.giftBasis) : null,
      doorPassages: doorPassages(w),
      verify: gift.verify,
      checks: checks.checks,
      invariantsOk: checks.ok
    };
  }

  /* ---------------- 局内目标评分（按归属历史逐段解释，JS 与 Python 参照同规则） ---------------- */

  function scoreBoxResult(opts) {
    const { finalCid, hasRewind, rewindChanged, hasAshiPickup, identityOk } = opts;
    const lines = [];
    let score = 0;
    if (identityOk) { score += 15; lines.push('身份连续 +15：倒带前后都是同一标记 ' + BOX_MARKER + '（' + BOX_UID + '），地面/背包/箱内核对合计为 1，恢复形态没有复制所属物。'); }
    if (hasAshiPickup) { score += 5; lines.push('他人经手 +5：归属历史记录了阿拾拿起并放入旧木箱（物件曾被另一个人拿起），域外持有记录完整可解释最后归属。'); }
    if (finalCid === 'pedestal') { score += 60; lines.push('钟台归位 +60：箱子当前归属为钟台基座，局内目标达成。'); }
    else { lines.push('钟台归位 +0：箱子当前不在钟台（最后归属=' + describeLoc(finalCid) + '）。'); }
    if (hasRewind && rewindChanged) { score += 20; lines.push('倒带改局 +20：倒带操作把 ' + BOX_UID + ' 从阿拾归档后的木箱回贴到更早拍点，进度被倒带实际改变。'); }
    else if (hasRewind) { lines.push('倒带改局 +0：倒带未改变当前位置。'); }
    let status = 'carried';
    let progress = 55;
    if (finalCid === 'pedestal') { status = 'achieved'; progress = 100; }
    else if (finalCid === 'chest:chest1') { status = 'archived'; progress = 40; }
    else if (finalCid === 'ground:yard') { status = 'loose'; progress = 20; }
    return { score, progress, status, lines };
  }

  function liveBoxGoal(w) {
    const o = w.objects.get(BOX_UID);
    const hist = o.history;
    const hasRewind = w.log.some((e) => e.kind === 'REWIND' && (e.uid === BOX_UID || e.target === 'obj:' + BOX_UID));
    const lastRewind = [...w.log].reverse().find((e) => e.kind === 'REWIND' && e.target === 'obj:' + BOX_UID);
    const rewindApplied = [...w.log].reverse().find((e) => e.kind === 'REWIND_APPLIED' && e.restored && e.restored.includes(BOX_UID));
    const rewindChanged = !!(rewindApplied && rewindApplied.moveCount > 0);
    const hasAshiPickup = hist.some((h) => h.actor === 'ashi' && h.kind === 'MOVE' && h.to === 'bag:ashi');
    const checks = checkInvariants(w);
    const identityOk = checks.checks.find((c) => c.id === 'box-singleton').ok;
    const result = scoreBoxResult({ finalCid: o.loc.cid, hasRewind, rewindChanged, hasAshiPickup, identityOk });
    result.lastRewind = lastRewind || null;
    return result;
  }

  /* ---------------- 可拾取倒带箱：确定性参照剧本（供对照面板 / Node 夹具 / Python 交叉校验） ---------------- */

  function runBoxScenario(input) {
    input = input || {};
    const cp = input.rewind_checkpoint === 'start' ? 'start' : 'home';
    const firstPicker = input.first_picker === 'ashi' ? 'ashi' : 'player';
    const w = createWorld();
    const rows = [];

    const countsNow = () => boxCounts(w);
    const pushRow = (r) => { r.counts = countsNow(); rows.push(r); return r; };

    pushRow({ tick: 0, type: 'INIT', actor: null, uid: BOX_UID, marker: BOX_MARKER, from: null, to: 'ground:yard', detail: '倒带箱在庭院地面，身份标记 ⑦' });

    step(w, 1); // t1
    move(w, BOX_UID, 'bag:' + firstPicker, { actor: firstPicker, reason: 'pickup', detail: '首次拾取倒带箱（唯一输入之一：first_picker）' });
    pushRow({ tick: w.tick, type: 'PICKUP', actor: firstPicker, uid: BOX_UID, marker: BOX_MARKER, from: 'ground:yard', to: 'bag:' + firstPicker, detail: (firstPicker === 'player' ? '玩家' : '阿拾') + '拾取 ⑦' });

    step(w, 1); // t2
    move(w, BOX_UID, 'pedestal', { actor: firstPicker, reason: 'place-goal', detail: '把倒带箱放上钟台基座' });
    w.yard.homeTick = w.tick;
    pushRow({ tick: w.tick, type: 'PLACE_PEDESTAL', actor: firstPicker, uid: BOX_UID, marker: BOX_MARKER, from: 'bag:' + firstPicker, to: 'pedestal', detail: '⑦ 被放到钟台，局内目标一度达成（钟台拍=t2）' });

    step(w, 1); // t3
    move(w, BOX_UID, 'bag:ashi', { actor: 'ashi', reason: 'external-pickup', detail: '阿拾巡检拿起倒带箱' });
    pushRow({ tick: w.tick, type: 'EXTERNAL_PICKUP', actor: 'ashi', uid: BOX_UID, marker: BOX_MARKER, from: 'pedestal', to: 'bag:ashi', detail: '物件曾被另一个人（阿拾）拿起' });

    step(w, 1); // t4
    move(w, BOX_UID, 'chest:chest1', { actor: 'ashi', reason: 'archive-chest', detail: '阿拾把倒带箱放入旧木箱' });
    pushRow({ tick: w.tick, type: 'ARCHIVE_CHEST', actor: 'ashi', uid: BOX_UID, marker: BOX_MARKER, from: 'bag:ashi', to: 'chest:chest1', detail: '另一个角色已将 ⑦ 放入箱内' });

    step(w, 1); // t5
    const k = cp === 'home' ? w.yard.homeTick : 0;
    const desiredCid = cp === 'home' ? 'pedestal' : 'ground:yard';
    const report = rewindNode(w, { type: 'object', uid: BOX_UID }, k, { actor: 'player' });
    pushRow({
      tick: w.tick, type: 'REWIND', actor: 'player', uid: BOX_UID, marker: BOX_MARKER,
      from: 'chest:chest1', to: desiredCid, checkpoint: cp, checkpointTick: k,
      rwId: report.rwId, outsideCount: report.outsideRecords.length,
      detail: '圈定 ⑦ 倒转到「' + (cp === 'home' ? '钟台归位' : '最初地面') + '」拍；同一身份回贴，不复制'
    });

    step(w, 1); // t6 世界继续：阿拾的巡检反应
    const boxCidAfterRewind = w.objects.get(BOX_UID).loc.cid;
    if (boxCidAfterRewind === 'pedestal') {
      setActivity(w, 'ashi', '巡检返回：见 ⑦ 已归位钟台，不再归档');
      record(w, { kind: 'PATROL_HOLD', actor: 'ashi', uid: BOX_UID, text: '阿拾的路线继续：确认钟台归位后离开' });
      pushRow({ tick: w.tick, type: 'PATROL_HOLD', actor: 'ashi', uid: BOX_UID, marker: BOX_MARKER, from: null, to: null, detail: '阿拾继续巡检，见 ⑦ 已在钟台，停止归档' });
    } else if (boxCidAfterRewind === 'ground:yard') {
      setActivity(w, 'ashi', '巡检路线再次经过，收走地面箱子');
      move(w, BOX_UID, 'bag:ashi', { actor: 'ashi', reason: 'patrol-pickup', detail: '倒带之后世界继续：阿拾再次拿起 ⑦' });
      pushRow({ tick: w.tick, type: 'PICKUP', actor: 'ashi', uid: BOX_UID, marker: BOX_MARKER, from: 'ground:yard', to: 'bag:ashi', detail: '倒带后世界时钟继续：阿拾再次拿起被回贴到地面的 ⑦' });
      move(w, BOX_UID, 'chest:chest1', { actor: 'ashi', reason: 'archive-chest', detail: '阿拾再次把 ⑦ 放入旧木箱' });
      pushRow({ tick: w.tick, type: 'ARCHIVE_CHEST', actor: 'ashi', uid: BOX_UID, marker: BOX_MARKER, from: 'bag:ashi', to: 'chest:chest1', detail: '阿拾再次把 ⑦ 放入旧木箱——新的域外持有记录解释最后归属' });
    }

    const checks = checkInvariants(w);
    const finalCid = w.objects.get(BOX_UID).loc.cid;
    const goal = scoreBoxResult({
      finalCid,
      hasRewind: true,
      rewindChanged: true,
      hasAshiPickup: true,
      identityOk: checks.checks.find((c) => c.id === 'box-singleton').ok
    });

    return {
      input: { first_picker: firstPicker, rewind_checkpoint: cp },
      uid: BOX_UID, marker: BOX_MARKER,
      rows,
      final: { cid: finalCid, name: describeLoc(finalCid), form: w.objects.get(BOX_UID).form, counts: boxCounts(w) },
      outsideRecordsAtRewind: (w.lastRewind && w.lastRewind.outsideRecords) || [],
      checks: checks.checks,
      invariantsOk: checks.ok,
      score: goal
    };
  }

  /* 供应用启动的世界：庭院可交互；集市第二幕由用户开启 */
  function createAppWorld() {
    const w = createWorld();
    return w;
  }

  return {
    BOX_UID, BOX_MARKER, PRICE, MARKET_DOMAIN,
    SHOP_COPY_UID, SHOP_VOUCHER_UID, SHOP_SHELVES,
    createWorld, createAppWorld, step, schedule, record,
    addObject, move, setForm, moveMoney, creditOutside,
    containerMembersAt, objectLocAt, objectFormAt, checkpointsFor, describeLoc,
    rewindNode, rewindSellerPocket,
    checkInvariants, indicators, boxCounts, marketEvidence,
    playerPickupBox, playerPlaceBoxPedestal, playerDropBox,
    ashiPickupFromPedestal, ashiPlaceInChest, ashiPatrolReaction, scheduleYardArchival,
    startMarketAct, runMarketToGate, resolveCompensate, resolveRefuse,
    applyWrongCompensation, undoWrongCompensation,
    noteDoorPassage, doorPassages,
    openTimeShop, lendCopy, returnCopy, consignVoucher, giftCopy,
    shopAcceptance, verifyConsignment, shopEvidence, runDeliveryScenario,
    delivery: {
      open: openTimeShop, lend: lendCopy, giveBack: returnCopy, consign: consignVoucher,
      gift: giftCopy, verify: verifyConsignment, acceptance: shopAcceptance,
      passages: doorPassages, run: runDeliveryScenario
    },
    runBoxScenario, liveBoxGoal, scoreBoxResult
  };
});
