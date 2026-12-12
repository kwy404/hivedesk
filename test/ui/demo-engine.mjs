// A real engine for the desktop view tests, in its own process (the test runs in a happy-dom window where
// Node's URL is replaced): startHive in a demo folder on a free port. Prints one JSON line { url } when it
// listens and { done: true } when the scripted demo job has finished and a second job with long words (a
// request, a chat message and a file path with no spaces, as people paste them) has run too, then runs until
// stdin closes.
// Usage: node test/ui/demo-engine.mjs <tmp dir>
import path from 'node:path';
import { startHive } from '../../src/index.js';

const dir = process.argv[2];
const app = await startHive({ dir: path.join(dir, 'p'), home: path.join(dir, 'home'), demo: true, demoDelayMs: 0, demoApproveMs: 0, port: 0, log: () => {} });
process.stdout.write(`${JSON.stringify({ url: app.url })}\n`);
const LONG_WORD = `Pneumoultramicroscopicossilicovulcanoconiotico_${'semEspacos'.repeat(12)}`;
const LONG_URL = `https://example.com/${'um/caminho/muito/longo/'.repeat(10)}index.html`;
const ended = (i) => ['done', 'failed', 'cancelled'].includes(app.bus.state.jobs[i]?.status);
const t0 = Date.now();
let second = false;
const timer = setInterval(() => {
  if (!second && (ended(0) || Date.now() - t0 > 45000)) {
    second = true;
    app.hive.chat('dev', `Pronto: ${LONG_URL} e ${LONG_WORD}. ${'Uma frase comum para encher a mensagem. '.repeat(12)}`);
    const task = Object.keys(app.bus.state.tasks)[0];
    app.toolbox.fileEvent(`pages/${LONG_WORD}/${LONG_WORD}.html`, null, `<p>${LONG_WORD}</p>\n`, { workerId: 'dev', taskId: task, jobId: app.bus.state.jobs[0]?.id });
    try { app.hive.createJob({ request: `Uma pagina para ${LONG_WORD} com o link ${LONG_URL}` }); } catch { /* the first job still runs: one is enough */ }
  }
  if (second && (ended(app.bus.state.jobs.length - 1) || Date.now() - t0 > 90000)) {
    clearInterval(timer);
    process.stdout.write(`${JSON.stringify({ done: true, status: app.bus.state.jobs.map((j) => j.status) })}\n`);
  }
}, 100);
const stop = async () => { clearInterval(timer); try { await app.close(); } catch { /* closing anyway */ } process.exit(0); };
process.stdin.on('end', stop);
process.stdin.on('close', stop);
process.stdin.resume();
process.on('SIGTERM', stop);
