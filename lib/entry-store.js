const fs = require('node:fs/promises');
const path = require('node:path');

class EntryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.entries = [];
    this.writeChain = Promise.resolve();
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });

    try {
      const contents = await fs.readFile(this.filePath, 'utf8');
      this.entries = JSON.parse(contents);
      if (!Array.isArray(this.entries)) {
        throw new Error(`Entry store at ${this.filePath} must contain a JSON array`);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      this.entries = [];
    }

    let recovered = false;
    for (const entry of this.entries) {
      if (entry.status === 'inprogress') {
        entry.status = 'queued';
        recovered = true;
      }
    }
    if (recovered) {
      await this.save();
    }
  }

  list() {
    return this.entries;
  }

  async add(entry) {
    this.entries.push(entry);
    await this.save();
    return entry;
  }

  async update(id, changes) {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!entry) {
      throw new Error(`Queue entry ${id} was not found`);
    }
    Object.assign(entry, changes);
    await this.save();
    return entry;
  }

  async removeByStatuses(statuses) {
    const removableStatuses = new Set(statuses);
    const remainingEntries = this.entries.filter((entry) => !removableStatuses.has(entry.status));
    const removedCount = this.entries.length - remainingEntries.length;
    if (removedCount > 0) {
      this.entries = remainingEntries;
      await this.save();
    }
    return removedCount;
  }

  save() {
    this.writeChain = this.writeChain.then(async () => {
      const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
      await fs.writeFile(temporaryPath, JSON.stringify(this.entries, null, 2), 'utf8');
      await fs.rename(temporaryPath, this.filePath);
    });
    return this.writeChain;
  }
}

module.exports = { EntryStore };
