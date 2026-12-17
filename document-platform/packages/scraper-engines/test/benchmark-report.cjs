// Prints the benchmark for docs/scraper/BENCHMARKS.md: `pnpm --filter @docconv/scraper-engines benchmark`.
const { runBenchmark } = require('./benchmark.cjs');
runBenchmark().then(({ metrics, totals, pages }) => {
  console.log(JSON.stringify({ metrics, totals }, null, 2));
  for (const page of pages) {
    const problems = [...page.missingRecords, ...page.wrong, ...page.forbidden, ...page.status, ...page.text];
    console.log(`${page.fixture}: ${problems.length ? problems.join('; ') : 'all checks pass'}`);
  }
}).catch((error) => { console.error(error); process.exit(1); });
