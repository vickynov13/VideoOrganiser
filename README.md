# YouTube Video Organizer

A local Express/Pug application that queues YouTube downloads and organizes completed MP4 files by category.

## Run

Requirements: Node.js 18+, `yt-dlp` on `PATH`, and a writable destination drive.

```sh
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). Downloads run sequentially. Queue entries are saved in `data/downloads.json`; entries interrupted while in progress are returned to `queued` on restart.

Use **Clear** to remove successful downloads from the queue, or **Clear all** to remove successful and failed records. Queued and in-progress entries are retained.

The default destination is `/home/vicky/captures/XXD/Videos`. Override it with `DESTINATION_ROOT`. `DATA_DIR` changes the queue storage directory and `PORT` changes the web server port.

When details are known, year determines the initial category. Since the requested ranges overlap at 2019, the final `2019 to current year` rule is applied: 2019 is categorized as `2020s`.
