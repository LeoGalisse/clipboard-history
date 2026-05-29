import system from 'system';

let count = 0;
let failed = 0;

export function ok(cond, msg) {
  count++;
  if (cond) {
    print(`  ✓ ${msg}`);
  } else {
    failed++;
    printerr(`  ✗ ${msg}`);
  }
}

export function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(a === e, `${msg} (got ${a}, want ${e})`);
}

export function finish() {
  print(`\n${count - failed}/${count} assertions passed`);
  if (failed > 0)
    system.exit(1);
}
