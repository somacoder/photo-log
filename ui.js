(function () {
  'use strict';

  const P = window.PhotoLog;
  const $ = (id) => document.getElementById(id);
  const SAMPLE_FILES = ['photo-001.jpg', 'photo-002.jpg', 'photo-003.jpg', 'photo-004.jpg', 'photo-005.jpg', 'photo-006.jpg'];
  const SHOWN_ROWS = 200;
  const state = {
    photos: [],
    book: null,
    sheetIndex: 0,
    fileColumn: -1,
    captionColumn: -1,
    match: null,
    edits: new Map(),
    building: false,
    cancelRequested: false,
    urls: [],
    thumbnailRun: 0,
  };

  function plural(count, one, many) {
    return `${count.toLocaleString('en-US')} ${count === 1 ? one : (many || `${one}s`)}`;
  }

  function listSome(items, describe) {
    const shown = items.slice(0, 5).map(describe).join(', ');
    return items.length > 5 ? `${shown} and ${items.length - 5} more` : shown;
  }

  function showError(message) {
    const box = $('error');
    box.textContent = message || '';
    box.hidden = !message;
  }

  function setStatus(text) {
    $('status').textContent = text;
  }

  function message(error, fallback) {
    return error instanceof P.PhotoLogError ? error.message : fallback;
  }

  function clearResults() {
    state.urls.forEach((url) => URL.revokeObjectURL(url));
    state.urls = [];
    $('downloads').replaceChildren();
    $('results').hidden = true;
    if (!state.building) setStatus('');
  }

  function inputsChanged() {
    clearResults();
    showError('');
  }

  // ---------- Inputs ----------

  function setPhotos(files) {
    state.photos = Array.from(files);
    const images = state.photos.filter((file) => P.isImageName(file.name)).length;
    $('photo-count').textContent = images ? `${plural(images, 'photo')} chosen.` : 'No photos chosen.';
    showError('');
    clearResults();
    rematch();
  }

  function pickSheet(book) {
    let best = 0;
    let bestCount = -1;
    book.sheets.forEach((sheet, index) => {
      const guess = P.guessColumns(sheet);
      const count = guess.fileColumn < 0 ? 0 : sheet.rows.filter((row) => P.isImageName(String(row.cells[guess.fileColumn] || '').trim())).length;
      const score = count || (sheet.rows.length ? 0 : -1);
      if (score > bestCount) { best = index; bestCount = score; }
    });
    return best;
  }

  async function setSpreadsheet(file) {
    showError('');
    clearResults();
    $('sheet-name').textContent = `Reading ${file.name}...`;
    try {
      state.book = await P.readSpreadsheet(file);
    } catch (error) {
      state.book = null;
      $('sheet-name').textContent = 'No spreadsheet chosen.';
      showError(message(error, `${file.name} could not be read. Save it as .xlsx or .csv and try again.`));
      fillSheetChoice();
      chooseColumns();
      return;
    }
    $('sheet-name').textContent = file.name;
    state.sheetIndex = pickSheet(state.book);
    state.edits.clear();
    fillSheetChoice();
    chooseColumns();
  }

  function currentTable() {
    return state.book ? state.book.sheets[state.sheetIndex] : null;
  }

  function fillSheetChoice() {
    const select = $('sheet-choice');
    select.replaceChildren();
    const sheets = state.book ? state.book.sheets : [];
    sheets.forEach((sheet, index) => select.append(new Option(sheet.name, String(index))));
    select.value = String(state.sheetIndex);
    $('sheet-choice-label').hidden = sheets.length < 2;
  }

  function fillColumn(select, headers, value, allowNone) {
    select.replaceChildren();
    if (allowNone) select.append(new Option('(no captions)', '-1'));
    headers.forEach((header, index) => {
      const text = `${P.columnLetter(index)}: ${header}`;
      select.append(new Option(text.length > 60 ? `${text.slice(0, 57)}...` : text, String(index)));
    });
    if (!allowNone && value < 0) select.prepend(new Option('Choose a column', '-1'));
    select.value = String(value);
    select.disabled = !headers.length || state.building;
  }

  function chooseColumns() {
    const table = currentTable();
    const headers = table ? table.headers : [];
    const guess = table ? P.guessColumns(table) : { fileColumn: -1, captionColumn: -1 };
    state.fileColumn = guess.fileColumn;
    state.captionColumn = guess.captionColumn;
    fillColumn($('file-column'), headers, state.fileColumn, false);
    fillColumn($('caption-column'), headers, state.captionColumn, true);
    rematch();
  }

  // ---------- Matching and review ----------

  function rematch() {
    const table = currentTable();
    state.match = null;
    if (table && state.photos.length && state.fileColumn >= 0) {
      state.match = P.matchPhotos(table, state.fileColumn, state.captionColumn, state.photos);
      for (const entry of state.match.entries) {
        const key = `${state.sheetIndex}:${state.fileColumn}:${state.captionColumn}:${entry.row}`;
        entry.key = key;
        if (state.edits.has(key)) entry.caption = state.edits.get(key);
      }
    }
    renderSummary(table);
    renderRows();
    updateControls();
  }

  function addLine(list, text, kind) {
    const item = document.createElement('li');
    if (kind) item.className = kind;
    item.textContent = text;
    list.append(item);
  }

  function renderSummary(table) {
    const box = $('summary');
    box.replaceChildren();
    const list = document.createElement('ul');
    box.append(list);
    if (!state.photos.length || !table) {
      addLine(list, !state.photos.length && !table ? 'Choose photos and a spreadsheet to see how they match.'
        : !state.photos.length ? 'Now choose the photos.' : 'Now choose the spreadsheet with the captions.');
      return;
    }
    if (!table.headers.length) {
      addLine(list, 'This sheet is empty. Choose another sheet or file.', 'warn');
      return;
    }
    if (table.headerRow === 0) addLine(list, 'No header row was found, so every row is read as a photo row.');
    else if (table.headerRow > 1) addLine(list, `Column names come from row ${table.headerRow}; the rows above it are skipped.`);
    if (state.fileColumn < 0) {
      addLine(list, 'Choose the column that holds the photo file names.', 'warn');
      return;
    }
    const match = state.match;
    const matched = match.entries.length;
    addLine(list, matched ? `${plural(matched, 'photo')} matched to spreadsheet rows, in row order.`
      : 'No photos matched. Check that the file-name column is right and that you chose the matching photos.', matched ? 'ok' : 'warn');
    if (matched > P.LIMITS.photos) addLine(list, `Reports can have up to ${P.LIMITS.photos} photos. Split the spreadsheet into smaller logs.`, 'warn');
    const blank = match.entries.filter((entry) => !entry.caption.trim()).length;
    if (blank) addLine(list, `${plural(blank, 'matched photo has', 'matched photos have')} no caption and will appear with only the file name.`, 'warn');
    if (match.missing.length) addLine(list, `${plural(match.missing.length, 'row names a photo', 'rows name photos')} that you did not choose: ${listSome(match.missing, (m) => `row ${m.row} (${m.name})`)}.`, 'warn');
    if (match.unlisted.length) addLine(list, `${plural(match.unlisted.length, 'chosen photo is', 'chosen photos are')} not in the spreadsheet and will be left out: ${listSome(match.unlisted, (name) => name)}.`, 'warn');
    if (match.repeated.length) addLine(list, `${plural(match.repeated.length, 'row lists a photo', 'rows list photos')} already used on an earlier row; only the first row is used: ${listSome(match.repeated, (m) => `row ${m.row} (${m.name})`)}.`, 'warn');
    if (match.captionOnly.length) addLine(list, `${plural(match.captionOnly.length, 'row has', 'rows have')} a caption but no file name and will be skipped: ${listSome(match.captionOnly, (row) => `row ${row}`)}.`, 'warn');
    if (match.duplicateSelections.length) addLine(list, `${plural(match.duplicateSelections.length, 'chosen photo has', 'chosen photos have')} the same name as another chosen photo; only the first one is used: ${listSome(match.duplicateSelections, (name) => name)}.`, 'warn');
    if (match.ignoredFiles.length) {
      const heic = match.ignoredFiles.some((name) => /\.(heic|heif)$/i.test(name));
      addLine(list, `${plural(match.ignoredFiles.length, 'chosen file is not a', 'chosen files are not')} JPEG, PNG or WebP ${match.ignoredFiles.length === 1 ? 'photo' : 'photos'} and will be ignored: ${listSome(match.ignoredFiles, (name) => name)}.${heic ? ' HEIC photos need to be saved as JPEG first.' : ''}`, 'warn');
    }
  }

  function captionRows(caption) {
    const lines = String(caption).split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 40)), 0);
    return Math.min(5, Math.max(2, lines));
  }

  function renderRows() {
    const body = $('rows');
    body.replaceChildren();
    state.thumbnailRun++;
    const entries = state.match ? state.match.entries.slice(0, SHOWN_ROWS) : [];
    $('table-wrap').hidden = !entries.length;
    const thumbs = [];
    entries.forEach((entry, index) => {
      const row = document.createElement('tr');
      const number = document.createElement('td');
      number.className = 'num';
      number.textContent = String(index + 1);
      const photo = document.createElement('td');
      photo.className = 'photo';
      const canvas = document.createElement('canvas');
      canvas.className = 'thumb';
      canvas.width = 96;
      canvas.height = 72;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Preview of ${entry.name}`);
      photo.append(canvas);
      const name = document.createElement('td');
      name.className = 'name';
      name.textContent = entry.name;
      const caption = document.createElement('td');
      caption.className = 'caption';
      const text = document.createElement('textarea');
      text.rows = captionRows(entry.caption);
      text.value = entry.caption;
      text.setAttribute('aria-label', `Caption for ${entry.name}`);
      text.addEventListener('input', () => {
        entry.caption = text.value;
        state.edits.set(entry.key, text.value);
        inputsChanged();
      });
      caption.append(text);
      const source = document.createElement('td');
      source.className = 'source';
      source.textContent = String(entry.row);
      row.append(number, photo, name, caption, source);
      body.append(row);
      thumbs.push({ canvas, entry });
    });
    drawThumbnails(thumbs, state.thumbnailRun);
  }

  async function drawThumbnails(thumbs, run) {
    for (const { canvas, entry } of thumbs) {
      if (run !== state.thumbnailRun) return;
      const context = canvas.getContext('2d');
      try {
        const bitmap = await P.decodeImage(entry.file);
        if (run !== state.thumbnailRun) { bitmap.close(); return; }
        const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
        const w = bitmap.width * scale;
        const h = bitmap.height * scale;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        bitmap.close();
      } catch (error) {
        context.fillStyle = '#fde8e8';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#9b1c1c';
        context.font = '12px sans-serif';
        context.fillText('Cannot open', 8, 40);
        canvas.setAttribute('aria-label', message(error, `${entry.name} could not be opened.`));
        canvas.title = canvas.getAttribute('aria-label');
      }
    }
  }

  function updateControls() {
    const busy = state.building;
    $('build').disabled = busy || !state.match || !state.match.entries.length;
    $('cancel').hidden = !busy;
    $('progress').hidden = !busy;
    for (const id of ['photos', 'folder', 'sheet-file', 'sheet-choice', 'title', 'page-size', 'max-mb', 'sample']) $(id).disabled = busy;
    $('file-column').disabled = busy || !currentTable() || !currentTable().headers.length;
    $('caption-column').disabled = $('file-column').disabled;
    document.querySelectorAll('#rows textarea').forEach((text) => { text.disabled = busy; });
  }

  // ---------- Building ----------

  function readOptions() {
    return {
      title: $('title').value,
      pageSize: $('page-size').value,
      maxBytes: Math.round(parseFloat($('max-mb').value) * 1000000),
    };
  }

  async function build() {
    showError('');
    clearResults();
    const entries = state.match ? state.match.entries : [];
    const options = readOptions();
    const problems = P.checkEntries(entries, options);
    if (problems.length) {
      const more = problems.length > 8 ? `\n...and ${problems.length - 8} more.` : '';
      showError(`Please fix these first:\n${problems.slice(0, 8).join('\n')}${more}`);
      return;
    }
    state.building = true;
    state.cancelRequested = false;
    updateControls();
    const bar = $('progress');
    bar.value = 0;
    setStatus('Starting...');
    try {
      const parts = await P.buildReport(entries, options, {
        onProgress: (done, total) => {
          bar.value = total ? done / total : 0;
          setStatus(`Added ${done} of ${plural(total, 'photo')}...`);
        },
        isCancelled: () => state.cancelRequested,
      });
      renderResults(parts);
      setStatus(`Done: ${plural(entries.length, 'photo')} in ${plural(parts.length, 'PDF')}.`);
    } catch (error) {
      if (error instanceof P.Cancelled) {
        setStatus(error.message);
      } else {
        setStatus('');
        showError(message(error, `Something went wrong while making the PDF: ${error && error.message ? error.message : error}`));
      }
    } finally {
      state.building = false;
      updateControls();
    }
  }

  function renderResults(parts) {
    const list = $('downloads');
    list.replaceChildren();
    for (const part of parts) {
      const url = URL.createObjectURL(part.blob);
      state.urls.push(url);
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = url;
      link.download = part.name;
      link.textContent = part.name;
      const detail = document.createElement('span');
      const photos = part.first === part.last ? `photo ${part.first}` : `photos ${part.first}-${part.last}`;
      detail.textContent = ` ${P.formatMB(part.bytes)} (${part.bytes.toLocaleString('en-US')} bytes), ${plural(part.pages, 'page')}, ${photos}`;
      item.append(link, detail);
      list.append(item);
    }
    $('results').hidden = false;
  }

  // ---------- Sample, drag and drop ----------

  async function loadSample() {
    showError('');
    try {
      const fetchFile = async (name, type) => {
        const response = await fetch(`sample/${name}`);
        if (!response.ok) throw new Error(name);
        return new File([await response.blob()], name, { type });
      };
      const photos = await Promise.all(SAMPLE_FILES.map((name) => fetchFile(name, 'image/jpeg')));
      const sheet = await fetchFile('photo-log.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      $('title').value = 'Sample photo log';
      setPhotos(photos);
      await setSpreadsheet(sheet);
    } catch (error) {
      showError('The sample files could not be loaded. If you opened this page from a file on your computer, choose your own photos and spreadsheet instead.');
    }
  }

  function isSpreadsheet(file) {
    return /\.(xlsx|xlsm|xls|csv|txt|tsv)$/i.test(file.name);
  }

  function handleDrop(files) {
    const all = Array.from(files);
    const sheets = all.filter(isSpreadsheet);
    const others = all.filter((file) => !isSpreadsheet(file));
    if (others.length) setPhotos(others);
    if (sheets.length) setSpreadsheet(sheets[0]);
    if (sheets.length > 1) showError(`Several spreadsheets were dropped; using ${sheets[0].name}.`);
  }

  // ---------- Wiring ----------

  $('photos').addEventListener('change', (event) => setPhotos(event.target.files));
  $('folder').addEventListener('change', (event) => {
    const all = Array.from(event.target.files);
    const sheets = all.filter(isSpreadsheet);
    if (sheets.length === 1 && !state.book) {
      setPhotos(all.filter((file) => file !== sheets[0]));
      setSpreadsheet(sheets[0]);
    } else {
      setPhotos(all);
    }
  });
  $('sheet-file').addEventListener('change', (event) => { if (event.target.files[0]) setSpreadsheet(event.target.files[0]); });
  $('sheet-choice').addEventListener('change', (event) => { inputsChanged(); state.sheetIndex = Number(event.target.value); state.edits.clear(); chooseColumns(); });
  $('file-column').addEventListener('change', (event) => { inputsChanged(); state.fileColumn = Number(event.target.value); rematch(); });
  $('caption-column').addEventListener('change', (event) => { inputsChanged(); state.captionColumn = Number(event.target.value); rematch(); });
  $('build').addEventListener('click', build);
  $('cancel').addEventListener('click', () => { state.cancelRequested = true; setStatus('Cancelling...'); });
  $('sample').addEventListener('click', loadSample);
  for (const id of ['title', 'page-size', 'max-mb']) $(id).addEventListener('input', inputsChanged);

  const zone = $('dropzone');
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());
  zone.addEventListener('dragover', (event) => { event.preventDefault(); if (!state.building) zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('over');
    if (!state.building && event.dataTransfer && event.dataTransfer.files.length) handleDrop(event.dataTransfer.files);
  });

  updateControls();
})();
