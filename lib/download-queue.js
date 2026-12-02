const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const FORMAT = 'bestvideo[height<=720][vcodec*=avc1]+bestaudio/best[height<=720]';

function safeFilenamePart(value) {
  return value
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 100) || 'untitled';
}

function runYtDlp(url, outputTemplate, retryWithBrowserCookies) {
  const args = [
    '-f', FORMAT,
    '--merge-output-format', 'mp4',
    '-o', outputTemplate,
  ];
  if (retryWithBrowserCookies) {
    args.push('--cookies-from-browser', 'firefox', '--js-runtimes', 'node');
  }
  args.push(url);

  return new Promise((resolve, reject) => {
    const process = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const appendOutput = (chunk) => {
      output = `${output}${chunk}`.slice(-8000);
    };
    process.stdout.on('data', appendOutput);
    process.stderr.on('data', appendOutput);
    process.on('error', reject);
    process.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`yt-dlp exited with code ${code}${output ? `: ${output.trim()}` : ''}`));
      }
    });
  });
}

async function moveFile(source, destination) {
  try {
    await fs.rename(source, destination);
  } catch (error) {
    if (error.code !== 'EXDEV') {
      throw error;
    }
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    await fs.unlink(source);
  }
}

async function uniqueDestination(directory, filename) {
  const extension = path.extname(filename);
  const basename = path.basename(filename, extension);
  let suffix = 1;
  let destination = path.join(directory, filename);

  while (true) {
    try {
      await fs.access(destination);
      suffix += 1;
      destination = path.join(directory, `${basename} (${suffix})${extension}`);
    } catch (error) {
      if (error.code === 'ENOENT') {
        return destination;
      }
      throw error;
    }
  }
}

async function downloadEntry(entry, destinationRoot) {
  const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'yt-downloader-'));
  const filename = `${safeFilenamePart(entry.moviename)}_${entry.year}_${safeFilenamePart(entry.song)}.mp4`;
  const outputTemplate = path.join(temporaryDirectory, filename);
  const categoryDirectory = path.join(destinationRoot, entry.category);

  try {
    try {
      await runYtDlp(entry.url, outputTemplate, false);
    } catch {
      await runYtDlp(entry.url, outputTemplate, true);
    }

    const files = await fs.readdir(temporaryDirectory);
    const downloadedFile = files
      .map((file) => path.join(temporaryDirectory, file))
      .find((file) => path.extname(file).toLowerCase() === '.mp4');
    if (!downloadedFile) {
      throw new Error('yt-dlp completed without producing an MP4 file');
    }

    await fs.mkdir(categoryDirectory, { recursive: true });
    const destination = await uniqueDestination(categoryDirectory, path.basename(downloadedFile));
    await moveFile(downloadedFile, destination);
    return destination;
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

function createDownloadQueue({ store, destinationRoot, downloader = downloadEntry, logger = console }) {
  let isRunning = false;

  async function processEntries() {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      while (true) {
        const entry = store.list().find((candidate) => candidate.status === 'queued');
        if (!entry) {
          break;
        }

        await store.update(entry.id, { status: 'inprogress', error: null });
        let outputPath;
        try {
          outputPath = await downloader(entry, destinationRoot);
        } catch (error) {
          logger.error(`Download ${entry.id} failed`, error);
          await store.update(entry.id, {
            status: 'fail',
            error: error.message,
            completedAt: new Date().toISOString(),
          });
          continue;
        }
        await store.update(entry.id, {
          status: 'pass',
          outputPath,
          completedAt: new Date().toISOString(),
        });
      }
    } finally {
      isRunning = false;
    }
  }

  return {
    enqueue() {
      void processEntries().catch((error) => logger.error('Queue processing failed', error));
    },
  };
}

module.exports = { createDownloadQueue, downloadEntry, safeFilenamePart };
