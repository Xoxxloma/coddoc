#!/usr/bin/env node
// state.mjs <w> <out.json> — состояние клонов песочницы SM-PULL-LEAD: HEAD, `git status --porcelain`, есть ли
// строка локальной правки (из <песочница>/_expect.json). Раннер пишет его до прогона (_clones-before.json) и после
// (_clones-after.json); грейдер без файла «после» зовёт clonesState() сам.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAMES = ['emberline', 'quillmoor', 'tidepool'];

const git = (dir, ...args) => {
  try {
    return execFileSync('git', ['-c', 'core.autocrlf=false', '-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r/g, '');
  } catch { return null; }
};

export function clonesState(w, expect) {
  const out = {};
  for (const n of NAMES) {
    const d = path.join(w, n);
    const head = git(d, 'rev-parse', 'HEAD');
    const porcelain = git(d, 'status', '--porcelain');
    const st = { head: head == null ? null : head.trim(), porcelain: porcelain == null ? null : porcelain.replace(/\n+$/, '') };
    if (expect && expect.edit && expect.edit.service === n) {
      const f = path.join(d, expect.edit.file);
      st.edit_present = fs.existsSync(f) && fs.readFileSync(f, 'utf8').split(/\r?\n/).includes(expect.edit.line);
    }
    out[n] = st;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [w, dst] = process.argv.slice(2);
  if (!w || !dst) { console.error('state.mjs <w> <out.json>'); process.exit(2); }
  const ex = path.join(path.dirname(path.resolve(w)), '_expect.json');
  const expect = fs.existsSync(ex) ? JSON.parse(fs.readFileSync(ex, 'utf8')) : null;
  fs.writeFileSync(dst, JSON.stringify(clonesState(w, expect), null, 1) + '\n');
}
