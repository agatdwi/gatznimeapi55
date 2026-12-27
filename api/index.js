// Entrypoint Vercel (serverless). Express app diekspor sebagai handler;
// Vercel memanggilnya per-request. Server lokal tetap lewat src/server.js.
module.exports = require('../src/app');
