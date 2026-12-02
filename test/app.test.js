const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { categoryForYear, createApp, normalizeSubmission } = require('../app');
const { createDownloadQueue } = require('../lib/download-queue');
const { EntryStore } = require('../lib/entry-store');

test('year categories cover the requested boundaries', () => {
  const examples = [
    [1900, '70s'],
    [1979, '70s'],
    [1980, '80s'],
    [1989, '80s'],
    [1990, '90s'],
    [1999, '90s'],
    [2000, 'Early 2000s'],
    [2004, 'Early 2000s'],
    [2005, '2000s'],
    [2009, '2000s'],
    [2010, '2010s'],
    [2018, '2010s'],
    [2019, '2020s'],
  ];
  for (const [year, category] of examples) {
    assert.equal(categoryForYear(year), category);
  }
});

test('unknown details are always stored with year zero and Others', () => {
  const result = normalizeSubmission({
    url: 'https://youtu.be/video-id',
    moviename: 'Album',
    song: 'Track',
    detailsKnown: false,
    year: 2020,
    category: '2020s',
  }, 2026);
  assert.equal(result.year, 0);
  assert.equal(result.category, 'Others');
});

test('known details validate the year and YouTube URL', () => {
  const base = {
    url: 'https://www.youtube.com/watch?v=video-id',
    moviename: 'Movie',
    song: 'Track',
    detailsKnown: true,
    year: 2024,
  };
  assert.equal(normalizeSubmission(base, 2026).category, '2020s');
  assert.throws(() => normalizeSubmission({ ...base, year: 1899 }, 2026), /Year must be/);
  assert.throws(() => normalizeSubmission({ ...base, url: 'https://example.com/video' }, 2026), /YouTube/);
});

test('queue persists entries and processes downloads one at a time', async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yt-downloader-test-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new EntryStore(path.join(directory, 'downloads.json'));
  await store.load();
  let activeDownloads = 0;
  let maxActiveDownloads = 0;
  let completedDownloads = 0;
  let resolveDownloads;
  const downloadsFinished = new Promise((resolve) => { resolveDownloads = resolve; });
  const queue = createDownloadQueue({
    store,
    destinationRoot: directory,
    logger: { error() {} },
    downloader: async (entry) => {
      activeDownloads += 1;
      maxActiveDownloads = Math.max(maxActiveDownloads, activeDownloads);
      await new Promise((resolve) => setTimeout(resolve, 20));
      activeDownloads -= 1;
      completedDownloads += 1;
      if (completedDownloads === 2) resolveDownloads();
      return `${entry.id}.mp4`;
    },
  });

  await store.add({ id: 'first', status: 'queued' });
  await store.add({ id: 'second', status: 'queued' });
  queue.enqueue();

  await downloadsFinished;
  for (let attempt = 0; attempt < 100 && !store.list().every((entry) => entry.status === 'pass'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(store.list().map((entry) => entry.status), ['pass', 'pass']);
  assert.equal(maxActiveDownloads, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'downloads.json'), 'utf8'))
    .map((entry) => entry.status), ['pass', 'pass']);
});

test('store recovers interrupted in-progress entries to queued', async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yt-downloader-recovery-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'downloads.json');
  await fs.writeFile(filePath, JSON.stringify([{ id: 'interrupted', status: 'inprogress' }]));
  const store = new EntryStore(filePath);
  await store.load();
  assert.equal(store.list()[0].status, 'queued');
  assert.equal(JSON.parse(await fs.readFile(filePath, 'utf8'))[0].status, 'queued');
});

test('store removes only requested statuses and persists the remaining queue', async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yt-downloader-clear-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'downloads.json');
  const store = new EntryStore(filePath);
  await store.load();
  for (const entry of [
    { id: 'completed', status: 'pass' },
    { id: 'failed', status: 'fail' },
    { id: 'queued', status: 'queued' },
    { id: 'active', status: 'inprogress' },
  ]) {
    await store.add(entry);
  }
  assert.equal(await store.removeByStatuses(['pass']), 1);
  assert.deepEqual(store.list().map((entry) => entry.id), ['failed', 'queued', 'active']);
  assert.equal(await store.removeByStatuses(['pass', 'fail']), 1);
  assert.deepEqual(store.list().map((entry) => entry.id), ['queued', 'active']);
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')).map((entry) => entry.id), ['queued', 'active']);
});

test('HTTP app renders Pug and accepts queued submissions', async (context) => {
  const entries = [
    { id: 'completed', status: 'pass' },
    { id: 'failed', status: 'fail' },
    { id: 'queued', status: 'queued' },
    { id: 'active', status: 'inprogress' },
  ];
  let enqueueCount = 0;
  const app = createApp({
    store: {
      list: () => entries,
      add: async (entry) => entries.push(entry),
      removeByStatuses: async (statuses) => {
        const remaining = entries.filter((entry) => !statuses.includes(entry.status));
        const removedCount = entries.length - remaining.length;
        entries.splice(0, entries.length, ...remaining);
        return removedCount;
      },
    },
    queue: { enqueue: () => { enqueueCount += 1; } },
  });
  const server = app.listen(0);
  context.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.match(pageHtml, /Details Known/);
  assert.match(pageHtml, /Clear all/);
  const clearCompleted = await fetch(`${baseUrl}/api/downloads/completed`, { method: 'DELETE' });
  assert.deepEqual(await clearCompleted.json(), { removed: 1 });
  assert.deepEqual(entries.map((entry) => entry.status), ['fail', 'queued', 'inprogress']);
  entries.push({ id: 'another-completed', status: 'pass' });
  const clearAll = await fetch(`${baseUrl}/api/downloads/completed-and-failed`, { method: 'DELETE' });
  assert.deepEqual(await clearAll.json(), { removed: 2 });
  assert.deepEqual(entries.map((entry) => entry.status), ['queued', 'inprogress']);

  const response = await fetch(`${baseUrl}/api/downloads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: 'https://youtu.be/video-id',
      moviename: 'Album',
      song: 'Track',
      detailsKnown: false,
    }),
  });
  const entry = await response.json();
  assert.equal(response.status, 201);
  assert.equal(entry.status, 'queued');
  assert.equal(entry.year, 0);
  assert.equal(entry.category, 'Others');
  assert.equal(enqueueCount, 1);
});
