// Stands in for `next start`: answers on the port it is given.
const fs = require('fs');
const http = require('http');

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
if (fs.existsSync('broken')) {
  console.error('stub next: broken');
  process.exit(1);
}
http
  .createServer((req, res) => {
    console.log(`request ${req.url}`);
    res.writeHead(fs.existsSync('failing') ? 500 : 200).end(process.cwd());
  })
  .listen(Number(arg('-p')), () => console.log('stub next: ready'));
process.on('SIGTERM', () => process.exit(143));
