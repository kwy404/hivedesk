#!/usr/bin/env node
// A stand in for ffmpeg in the tests: answers -encoders and -filters, prints -progress lines on stdout and
// writes a small file to the output path (the last argument).
//   FAKE_FFMPEG_STEP_MS  time per progress line (default 5)
//   FAKE_FFMPEG_LOG      append the arguments (JSON, one line per run)
//   FAKE_FFMPEG_FAIL     print an error and exit 1
//   FAKE_FFMPEG_NO_X264  leave libx264 out of -encoders
import fs from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('-encoders')) {
  process.stdout.write(`Encoders:\n V....D a64multi\n${process.env.FAKE_FFMPEG_NO_X264 ? '' : ' V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC\n'} V....D mpeg4                MPEG-4 part 2\n A....D aac                  AAC\n`);
  process.exit(0);
}
if (args.includes('-filters')) {
  process.stdout.write('Filters:\n ... zoompan           V->V       Apply Zoom & Pan effect.\n ... drawtext          V->V       Draw text on top of video frames.\n ... concat            N->N       Concatenate audio and video streams.\n');
  process.exit(0);
}
if (process.env.FAKE_FFMPEG_LOG) fs.appendFileSync(process.env.FAKE_FFMPEG_LOG, JSON.stringify(args) + '\n');
if (process.env.FAKE_FFMPEG_FAIL) {
  process.stderr.write('Error initializing complex filters.\nInvalid argument\n');
  process.exit(1);
}
const total = Number(args[args.indexOf('-t') + 1] || 1);
const out = args[args.length - 1];
const stepMs = Number(process.env.FAKE_FFMPEG_STEP_MS || 5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 1; i <= 5; i++) {
  await sleep(stepMs);
  process.stdout.write(`frame=${i * 10}\nout_time_us=${Math.round((total * i * 1e6) / 5)}\nprogress=${i === 5 ? 'end' : 'continue'}\n`);
}
fs.writeFileSync(out, Buffer.from('fake mp4 data'));
process.exit(0);
