// Stands in for `next start`: answers on the port it is given.
const fs = require('fs');
const http = require('http');

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
if (fs.existsSync('broken')) {
  console.error('stub next: broken');
  process.exit(1);
}
const apiResponses = {
  '/api/category': {
    success: true,
    data: [
      {
        slug: 'phones',
        successorCategories: [{ slug: 'accessories', successorCategories: [] }],
      },
    ],
  },
  '/api/product/slugs': {
    success: true,
    data: ['iphone-16'],
  },
};

http
  .createServer((req, res) => {
    console.log(`request ${req.url}`);
    if (fs.existsSync('failing')) {
      res.writeHead(500).end(process.cwd());
      return;
    }
    const payload = apiResponses[req.url];
    if (payload) {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(payload));
      return;
    }
    res.writeHead(200).end(process.cwd());
  })
  .listen(Number(arg('-p')), () => console.log('stub next: ready'));
process.on('SIGTERM', () => process.exit(143));
