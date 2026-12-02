(() => {
  const form = document.querySelector('#download-form');
  const knownCheckbox = document.querySelector('#details-known');
  const knownFields = document.querySelector('#known-fields');
  const movieNameLabel = document.querySelector('#moviename-label');
  const yearField = document.querySelector('#year');
  const categoryField = document.querySelector('#category');
  const message = document.querySelector('#message');
  const queueMessage = document.querySelector('#queue-message');
  const entriesList = document.querySelector('#entries');
  const emptyMessage = document.querySelector('#empty-message');
  const clearCompletedButton = document.querySelector('#clear-completed');
  const clearAllButton = document.querySelector('#clear-all');
  const currentYear = new Date().getFullYear();

  function categoryForYear(year) {
    if (year < 1980) return '70s';
    if (year < 1990) return '80s';
    if (year < 2000) return '90s';
    if (year <= 2004) return 'Early 2000s';
    if (year < 2010) return '2000s';
    if (year < 2019) return '2010s';
    return '2020s';
  }

  function updateFields() {
    const detailsKnown = knownCheckbox.checked;
    knownFields.hidden = !detailsKnown;
    yearField.required = detailsKnown;
    categoryField.required = detailsKnown;
    movieNameLabel.textContent = detailsKnown ? 'Movie Name' : 'Album / Movie Name';
  }

  function updateCategory() {
    const year = Number(yearField.value);
    if (Number.isInteger(year) && year >= 1900 && year <= currentYear) {
      categoryField.value = categoryForYear(year);
    }
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  function renderEntries(entries) {
    emptyMessage.classList.toggle('hidden', entries.length > 0);
    entriesList.innerHTML = entries.map((entry) => `
      <li class="entry">
        <div class="entry-info">
          <strong>${escapeHtml(entry.moviename)} - ${escapeHtml(entry.song)}</strong>
          <span>${entry.year || 'Unknown year'} · ${escapeHtml(entry.category)}</span>
        </div>
        <span class="status status-${escapeHtml(entry.status)}">${escapeHtml(entry.status)}</span>
        ${entry.error ? `<p class="entry-error">${escapeHtml(entry.error)}</p>` : ''}
      </li>
    `).join('');
  }

  knownCheckbox.addEventListener('change', updateFields);
  yearField.addEventListener('input', updateCategory);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = '';
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    const payload = {
      url: form.elements.url.value.trim(),
      moviename: form.elements.moviename.value.trim(),
      song: form.elements.song.value.trim(),
      detailsKnown: knownCheckbox.checked,
    };
    if (knownCheckbox.checked) {
      payload.year = Number(yearField.value);
      payload.category = categoryField.value;
    }

    try {
      const response = await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to queue download');
      message.textContent = 'Added to the queue.';
      await refreshEntries();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      submitButton.disabled = false;
    }
  });

  async function refreshEntries() {
    try {
      const response = await fetch('/api/downloads');
      if (!response.ok) throw new Error('Unable to refresh queue');
      renderEntries(await response.json());
    } catch (error) {
      console.error(error);
    }
  }

  async function clearEntries(endpoint, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return;

    clearCompletedButton.disabled = true;
    clearAllButton.disabled = true;
    queueMessage.textContent = '';
    try {
      const response = await fetch(endpoint, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to clear queue records');
      queueMessage.textContent = `Cleared ${result.removed} record${result.removed === 1 ? '' : 's'}.`;
      await refreshEntries();
    } catch (error) {
      queueMessage.textContent = error.message;
    } finally {
      clearCompletedButton.disabled = false;
      clearAllButton.disabled = false;
    }
  }

  clearCompletedButton.addEventListener('click', () => {
    void clearEntries('/api/downloads/completed');
  });
  clearAllButton.addEventListener('click', () => {
    void clearEntries(
      '/api/downloads/completed-and-failed',
      'Clear all completed and failed records?',
    );
  });

  updateFields();
  window.setInterval(refreshEntries, 3000);
})();
