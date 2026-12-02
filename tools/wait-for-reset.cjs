// Waits until Claude plan usage is below a threshold again (used while porting with Claude Code).
// Usage: node web/tools/wait-for-reset.cjs [threshold=95]
// Refreshes usage with ~/.claude/usage-check.js, and while the 5-hour or weekly figure is at or over
// the threshold, sleeps until that window's reset time (+2 min), then checks again. Exits 0 when clear.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const threshold = Number(process.argv[2] || 95);
const dir = path.join(os.homedir(), '.claude');
const checker = path.join(dir, 'usage-check.js');
const snapshot = path.join(dir, 'usage-snapshot.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function read() {
  try { console.log(execFileSync(process.execPath, [checker], { encoding: 'utf8' }).trim()); }
  catch (e) { console.log('usage-check failed: ' + e.message); }
  try { return JSON.parse(fs.readFileSync(snapshot, 'utf8')).rate_limits || {}; }
  catch { return {}; }
}

(async () => {
  for (;;) {
    const rl = read();
    const over = ['five_hour', 'seven_day']
      .map((k) => ({ k, w: rl[k] }))
      .filter(({ w }) => w && w.used_percentage != null && w.used_percentage >= threshold);
    if (over.length === 0 && (rl.five_hour || rl.seven_day)) {
      console.log(`[${new Date().toISOString()}] usage below ${threshold}%: continue`);
      return;
    }
    let wait = 10 * 60 * 1000; // unknown usage: re-check in 10 minutes
    for (const { k, w } of over) {
      const t = Date.parse(w.resets_at) - Date.now() + 2 * 60 * 1000;
      console.log(`[${new Date().toISOString()}] ${k} at ${w.used_percentage}%, resets ${w.resets_at}`);
      if (t > 0) wait = Math.max(t, 60 * 1000);
    }
    console.log(`sleeping ${(wait / 60000).toFixed(1)} min`);
    await sleep(wait);
  }
})();
