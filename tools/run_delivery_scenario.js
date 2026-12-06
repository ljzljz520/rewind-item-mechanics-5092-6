#!/usr/bin/env node
/*
 * run_delivery_scenario.js — 运行时间商铺交付样件（借阅→归还→转赠），
 * 输出交付历史、验收（可用钥匙的柜号）、当时的依据与门口经过记录。
 * 用法：node tools/run_delivery_scenario.js [样件.json]
 * 默认：reference/scenarios/delivery_gifted.json
 */
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const file = process.argv[2] || path.join(__dirname, '..', 'reference', 'scenarios', 'delivery_gifted.json');
const input = JSON.parse(fs.readFileSync(file, 'utf8'));
const r = C.runDeliveryScenario(input);
console.log(JSON.stringify(r, null, 2));
console.error('样件=%s 结局=%s 交接点=t%d %s→%s 验收柜号=%s 不变量=%s',
  path.basename(file), r.outcomeLabel,
  r.handover.tick, r.handover.from, r.handover.to,
  r.acceptance.cabinet || '无可用钥匙', r.invariantsOk ? '通过' : '异常');
if (!r.invariantsOk) process.exitCode = 2;
