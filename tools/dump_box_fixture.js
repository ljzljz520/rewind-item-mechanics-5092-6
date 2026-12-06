#!/usr/bin/env node
/*
 * dump_box_fixture.js — 用交互实现的同一核心运行倒带箱 home 剧本，
 * 导出归属历史 JSON 夹具，供 reference/cross_check.py 与 Python 参照程序并排校验。
 * 用法：node tools/dump_box_fixture.js
 */
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const result = C.runBoxScenario({ rewind_checkpoint: 'home', first_picker: 'player' });
const outDir = path.join(__dirname, '..', 'tests', 'fixtures');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'box_history_js.json');
fs.writeFileSync(outFile, JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log('wrote', outFile);
console.log('rows=%d invariantsOk=%s score=%d(%s) final=%s',
  result.rows.length, result.invariantsOk, result.score.score, result.score.status, result.final.cid);
