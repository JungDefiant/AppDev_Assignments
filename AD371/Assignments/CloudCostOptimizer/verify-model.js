/* verify-model.js — extracts the pure cost model from index.html and validates the math.
   Run:  node verify-model.js   (from the CloudCostOptimizer folder) */
'use strict';
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const m = html.match(/\/\*MODEL-START\*\/([\s\S]*?)\/\*MODEL-END\*\//);
if (!m) { console.error('FAIL: model markers not found'); process.exit(1); }
const model = new Function(m[1] + '\nreturn { PRICE, BASELINE, RECOMMENDED, clampNum, calc };')();
const { PRICE, BASELINE, RECOMMENDED, clampNum, calc } = model;

const approx = (a, b, eps = 0.01) => Math.abs(a - b) < eps;
let failures = 0;
function assert(name, cond, extra = ''){
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra ? '  → ' + extra : ''));
  if (!cond) failures++;
}

const b = calc(BASELINE), r = calc(RECOMMENDED);
const savings = b.total - r.total, pct = (savings / b.total) * 100;

console.log('— Baseline (canonical profile) —');
assert('compute  = $485.89', approx(b.compute, 485.89), b.compute.toFixed(2));
assert('database = $374.88', approx(b.database, 374.88), b.database.toFixed(2));
assert('network  = $352.85', approx(b.network, 352.85), b.network.toFixed(2));
assert('storage  = $118.30', approx(b.storage, 118.30), b.storage.toFixed(2));
assert('TOTAL    = $1,331.92', approx(b.total, 1331.92), b.total.toFixed(2));
assert('RDS IOPS free (12/GB gp3 baseline)', b.detail.rdsIops === 0);

console.log('— Recommended plan (4 levers) —');
assert('compute  = $170.06', approx(r.compute, 170.06), r.compute.toFixed(2));
assert('database = $188.35', approx(r.database, 188.35), r.database.toFixed(2));
assert('network  = $227.85', approx(r.network, 227.85), r.network.toFixed(2));
assert('storage  = $89.02',  approx(r.storage, 89.02), r.storage.toFixed(2));
assert('TOTAL    = $675.28', approx(r.total, 675.28), r.total.toFixed(2));
assert('savings  = $656.64 (49.3%)', approx(savings, 656.64) && approx(pct, 49.30, 0.05),
       savings.toFixed(2) + ' / ' + pct.toFixed(2) + '%');
assert('integrity: optimized + savings = baseline',
       approx(r.total + savings, b.total, 1e-9));

console.log('— Individual levers —');
assert('lever 1 only: right-size+SP saves $315.83',
  approx(b.compute - calc(Object.assign({}, BASELINE, { ec2Size:'t3.large', billingMode:'sp1yr' })).compute, 315.83));
assert('lever 2 only: Redis + downscale saves $186.53',
  approx(b.database - calc(Object.assign({}, BASELINE, { dbSize:'db.t4g.medium', dbStorageGB:200, redisOn:true })).database, 186.53));
assert('lever 3 only: CDN+endpoint saves $125.00',
  approx(b.network - calc(Object.assign({}, BASELINE, { cdnOn:true, s3EndpointOn:true })).network, 125.00));
assert('lever 4 only: lifecycle saves $29.28',
  approx(b.storage - calc(Object.assign({}, BASELINE, { lifecycle:'ia', archivePct:0.6 })).storage, 29.28));

console.log('— Edge cases (no NaN / no crash) —');
const zero = calc(Object.assign({}, BASELINE, {
  clientEgressGB:0, s3BoundGB:0, crossAzGB:0, s3GB:0, putK:0, getK:0, ec2Count:1, dbStorageGB:0, iops:0
}));
assert('all-zero inputs → finite totals', [zero.compute, zero.database, zero.network, zero.storage, zero.total]
  .every(Number.isFinite), 'total=' + zero.total);
const huge = calc(Object.assign({}, BASELINE, {
  ec2Count:16, ec2Size:'t3.2xlarge', dbSize:'db.m5.xlarge', clientEgressGB:100000, s3GB:200000, getK:1000000
}));
assert('extreme max inputs → finite totals', [huge.compute, huge.database, huge.network, huge.storage, huge.total]
  .every(Number.isFinite), 'total=' + huge.total.toFixed(2));
const bad = calc(Object.assign({}, BASELINE, { ec2Count: NaN, s3GB: undefined, archivePct: 'garbage' }));
assert('NaN/undefined garbage → model sanitizes internally, still finite',
  Number.isFinite(bad.total), 'total=' + bad.total);
assert('clampNum: NaN→default, clamps bounds',
  clampNum(NaN, 0, 10, 5) === 5 && clampNum(999, 0, 10, 5) === 10 && clampNum(-50, 0, 10, 5) === 0);

console.log('— Anti-hallucination spot checks vs AWS list prices —');
assert('t3.xlarge $0.1664/h', PRICE.ec2['t3.xlarge'] === 0.1664);
assert('NAT processing $0.045/GB', PRICE.natPerGB === 0.045);
assert('internet egress $0.09/GB (first 10TB)', PRICE.egressPerGB === 0.09);
assert('S3 Standard $0.023/GB', PRICE.s3Std === 0.023);
assert('db.m5.large $0.178/h (README rate card)', PRICE.rds['db.m5.large'] === 0.178);
assert('cache.t4g.medium $0.065/h (README rate card)', PRICE.redis['cache.t4g.medium'] === 0.065);

console.log(failures === 0 ? '\nALL CHECKS PASSED ✓' : '\n' + failures + ' CHECK(S) FAILED ✗');
process.exit(failures === 0 ? 0 : 1);
