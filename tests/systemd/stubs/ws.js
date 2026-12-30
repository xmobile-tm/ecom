// Stands in for the WebSocket server. The port comes from .env, like the real one.
require('http')
  .createServer((_, res) => res.end())
  .listen(Number(process.env.STUB_WS_PORT), () =>
    console.log('stub ws: ready'),
  );

process.on('SIGTERM', () => process.exit(0));
