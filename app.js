const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { EntryStore } = require('./lib/entry-store');
const { createDownloadQueue } = require('./lib/download-queue');

const CATEGORIES = ['2000s', '2010s', '2020s', '70s', '80s', '90s', 'Early 2000s'];
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);

class ValidationError extends Error {}

function invalid(message) {
  throw new ValidationError(message);
}

function categoryForYear(year) {
  if (year < 1980) return '70s';
  if (year < 1990) return '80s';
  if (year < 2000) return '90s';
  if (year <= 2004) return 'Early 2000s';
  if (year < 2010) return '2000s';
  if (year < 2019) return '2010s';
  return '2020s';
}

function normalizeSubmission(body, currentYear = new Date().getFullYear()) {
  if (!body || typeof body !== 'object') {
    invalid('Request body must be an object');
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    invalid('Enter a valid YouTube URL');
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || !YOUTUBE_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    invalid('URL must be a YouTube link');
  }

  const moviename = typeof body.moviename === 'string' ? body.moviename.trim() : '';
  const song = typeof body.song === 'string' ? body.song.trim() : '';
  if (!moviename || !song) {
    invalid('Movie or album name and song are required');
  }

  if (body.detailsKnown === false || body.detailsKnown === 'false') {
    return { url, moviename, song, year: 0, category: 'Others' };
  }

  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 1900 || year > currentYear) {
    invalid(`Year must be between 1900 and ${currentYear}`);
  }
  const category = typeof body.category === 'string' ? body.category : categoryForYear(year);
  if (!CATEGORIES.includes(category)) {
    invalid('Choose a valid category');
  }
  return { url, moviename, song, year, category };
}

function createApp({ store, queue }) {
  const app = express();
  app.set('view engine', 'pug');
  app.set('views', path.join(__dirname, 'views'));
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  app.use('/public', express.static(path.join(__dirname, 'public')));

  app.get('/', (request, response) => {
    response.render('index', {
      entries: [...store.list()].reverse(),
      currentYear: new Date().getFullYear(),
      categories: CATEGORIES,
    });
  });

  app.get('/api/downloads', (request, response) => {
    response.json([...store.list()].reverse());
  });

  app.delete('/api/downloads/completed', async (request, response, next) => {
    try {
      const removed = await store.removeByStatuses(['pass']);
      response.json({ removed });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/downloads/completed-and-failed', async (request, response, next) => {
    try {
      const removed = await store.removeByStatuses(['pass', 'fail']);
      response.json({ removed });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/downloads', async (request, response, next) => {
    try {
      const details = normalizeSubmission(request.body);
      const entry = {
        id: crypto.randomUUID(),
        ...details,
        status: 'queued',
        createdAt: new Date().toISOString(),
      };
      await store.add(entry);
      queue.enqueue();
      response.status(201).json({ ...entry, status: 'queued' });
    } catch (error) {
      if (error instanceof ValidationError) {
        response.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  app.use((error, request, response, next) => {
    if (error.type === 'entity.parse.failed' || error.status === 400) {
      response.status(400).json({ error: 'Invalid request body' });
      return;
    }
    console.error(error);
    if (response.headersSent) {
      next(error);
      return;
    }
    response.status(500).json({ error: 'The request could not be completed' });
  });
  return app;
}

async function start() {
  const dataDirectory = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
  const destinationRoot = path.resolve(
    process.env.DESTINATION_ROOT || '/home/vicky/captures/XXD/Videos',
  );
  const store = new EntryStore(path.join(dataDirectory, 'downloads.json'));
  await store.load();
  const queue = createDownloadQueue({ store, destinationRoot });
  queue.enqueue();

  const port = Number(process.env.PORT || 3000);
  const server = createApp({ store, queue }).listen(port, () => {
    console.log(`YouTube downloader listening at http://localhost:${port}`);
  });
  return server;
}

if (require.main === module) {
  start().catch((error) => {
    console.error('Unable to start the application', error);
    process.exitCode = 1;
  });
}

module.exports = { CATEGORIES, categoryForYear, createApp, normalizeSubmission };
