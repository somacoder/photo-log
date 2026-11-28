/* Photo log engine: spreadsheet parsing, photo matching, image preparation and PDF writing.
   Runs entirely in the browser. Nothing here makes network requests. */
(function (global) {
  'use strict';

  const HELVETICA = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
  const HELVETICA_BOLD = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
  const CP1252_HIGH = {0x20ac:0x80,0x201a:0x82,0x0192:0x83,0x201e:0x84,0x2026:0x85,0x2020:0x86,0x2021:0x87,0x02c6:0x88,0x2030:0x89,0x0160:0x8a,0x2039:0x8b,0x0152:0x8c,0x017d:0x8e,0x2018:0x91,0x2019:0x92,0x201c:0x93,0x201d:0x94,0x2022:0x95,0x2013:0x96,0x2014:0x97,0x02dc:0x98,0x2122:0x99,0x0161:0x9a,0x203a:0x9b,0x0153:0x9c,0x017e:0x9e,0x0178:0x9f};
  // Readable stand-ins for common symbols the built-in PDF fonts cannot print.
  const SUBSTITUTES = {'\u2010':'-','\u2011':'-','\u2212':'-','\u2192':'->','\u2190':'<-','\u2264':'<=','\u2265':'>=','\u2248':'~','\u2009':' ','\u2002':' ','\u2003':' ','\u202f':' ','\u200b':''};

  const LIMITS = Object.freeze({
    photos: 200,
    photoBytes: 25000000,
    pixels: 40000000,
    totalBytes: 500000000,
    spreadsheetBytes: 10000000,
    unzippedBytes: 60000000,
    rows: 20000,
    columns: 200,
    captionChars: 400,
    captionLines: 5,
    titleChars: 80,
  });
  const PAGE_SIZES = Object.freeze({ letter: [612, 792], a4: [595.28, 841.89] });
  const IMAGE_EXTENSION = /\.(jpe?g|png|webp)$/i;
  const PRODUCER = 'Photo log builder';

  class PhotoLogError extends Error {
    constructor(message) { super(message); this.name = 'PhotoLogError'; }
  }
  class Cancelled extends PhotoLogError {
    constructor(message) { super(message || 'Cancelled. No PDF was made.'); this.name = 'Cancelled'; }
  }

  // ---------- Text ----------

  function encodeChar(ch) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) return cp;
    return Object.prototype.hasOwnProperty.call(CP1252_HIGH, cp) ? CP1252_HIGH[cp] : -1;
  }

  function printable(text) {
    return String(text == null ? '' : text).normalize('NFC')
      .replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
      .replace(/[\u2010\u2011\u2212\u2192\u2190\u2264\u2265\u2248\u2009\u2002\u2003\u202f\u200b]/g, (ch) => SUBSTITUTES[ch])
      .trim();
  }

  function unsupportedChar(text) {
    for (const ch of text) {
      if (ch === '\n') continue;
      const code = encodeChar(ch);
      if (code < 32 || code === 127) return ch;
    }
    return null;
  }

  function describeChar(ch) {
    const hex = ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    return /[\u0000-\u001f\u007f]/.test(ch) ? `a control character (U+${hex})` : `"${ch}" (U+${hex})`;
  }

  function measure(text, widths, size) {
    let total = 0;
    for (const ch of text) total += widths[encodeChar(ch)] || 0;
    return total * size / 1000;
  }

  function wrapText(text, widths, size, maxWidth) {
    const lines = [];
    for (const paragraph of text.split('\n')) {
      const words = paragraph.split(' ').filter((word) => word !== '');
      let line = '';
      for (let word of words) {
        while (measure(word, widths, size) > maxWidth) {
          if (line) { lines.push(line); line = ''; }
          const chars = Array.from(word);
          let keep = chars.length - 1;
          while (keep > 1 && measure(chars.slice(0, keep).join(''), widths, size) > maxWidth) keep--;
          lines.push(chars.slice(0, keep).join(''));
          word = chars.slice(keep).join('');
        }
        if (!word) continue;
        const candidate = line ? `${line} ${word}` : word;
        if (measure(candidate, widths, size) <= maxWidth) {
          line = candidate;
        } else {
          lines.push(line);
          line = word;
        }
      }
      lines.push(line);
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  function pdfString(text) {
    let out = '(';
    for (const ch of text) {
      const b = encodeChar(ch);
      if (b < 0) throw new PhotoLogError(`${describeChar(ch)} cannot be printed in the PDF.`);
      if (b === 0x28 || b === 0x29 || b === 0x5c) out += '\\' + String.fromCharCode(b);
      else if (b < 32 || b > 126) out += '\\' + b.toString(8).padStart(3, '0');
      else out += String.fromCharCode(b);
    }
    return out + ')';
  }

  function utf16Hex(text) {
    let out = '<FEFF';
    for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
    return out + '>';
  }

  // ---------- CSV ----------

  function decodeText(bytes) {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      // Excel's plain "CSV" format on Windows saves in the Windows-1252 code page.
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }

  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const lineEnd = text.search(/\r|\n/);
    const firstLine = lineEnd === -1 ? text : text.slice(0, lineEnd);
    let delimiter = ',';
    let best = -1;
    for (const candidate of [',', ';', '\t']) {
      const count = firstLine.split(candidate).length - 1;
      if (count > best) { best = count; delimiter = candidate; }
    }
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let fieldStarted = false;
    const endRow = () => {
      row.push(field);
      rows.push(row);
      if (rows.length > LIMITS.rows) throw new PhotoLogError(`The spreadsheet has more than ${LIMITS.rows.toLocaleString('en-US')} rows.`);
      row = []; field = ''; fieldStarted = false;
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
        } else field += ch;
      } else if (ch === '"' && !fieldStarted) {
        quoted = true; fieldStarted = true;
      } else if (ch === delimiter) {
        row.push(field); field = ''; fieldStarted = false;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        endRow();
      } else {
        field += ch; fieldStarted = true;
      }
    }
    if (quoted) throw new PhotoLogError('The CSV file has a quotation mark that is never closed.');
    if (field !== '' || row.length) endRow();
    return rows.map((cells, index) => ({ number: index + 1, cells }));
  }

  // ---------- XLSX ----------

  function damagedWorkbook() {
    return new PhotoLogError('This .xlsx file looks damaged. Open it in Excel and save it again.');
  }

  function readZipDirectory(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw damagedWorkbook();
    const count = view.getUint16(end + 10, true);
    let pointer = view.getUint32(end + 16, true);
    const entries = new Map();
    for (let k = 0; k < count; k++) {
      if (pointer + 46 > bytes.length || view.getUint32(pointer, true) !== 0x02014b50) throw damagedWorkbook();
      const nameLength = view.getUint16(pointer + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength));
      entries.set(name, {
        flags: view.getUint16(pointer + 8, true),
        method: view.getUint16(pointer + 10, true),
        compressedSize: view.getUint32(pointer + 20, true),
        size: view.getUint32(pointer + 24, true),
        offset: view.getUint32(pointer + 42, true),
      });
      pointer += 46 + nameLength + view.getUint16(pointer + 30, true) + view.getUint16(pointer + 32, true);
    }
    return entries;
  }

  function tooLargeWorkbook() {
    return new PhotoLogError('The workbook is too large to read here. Copy the photo log to a new, smaller workbook.');
  }

  async function inflateRaw(data, cap) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        await reader.cancel();
        throw tooLargeWorkbook();
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let position = 0;
    for (const chunk of chunks) { out.set(chunk, position); position += chunk.length; }
    return out;
  }

  async function zipText(bytes, entries, name, budget) {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.flags & 1) throw new PhotoLogError('This workbook is password-protected. Save an unprotected copy first.');
    if (entry.size > budget.remaining) throw tooLargeWorkbook();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== 0x04034b50) throw damagedWorkbook();
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const data = bytes.subarray(start, start + entry.compressedSize);
    let raw;
    if (entry.method === 0) raw = data;
    else if (entry.method === 8) {
      try {
        raw = await inflateRaw(data, budget.remaining);
      } catch (error) {
        if (error instanceof PhotoLogError) throw error;
        throw damagedWorkbook();
      }
    } else throw new PhotoLogError('This workbook uses a compression method this page cannot read.');
    budget.remaining -= raw.length;
    return new TextDecoder().decode(raw);
  }

  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw damagedWorkbook();
    return doc;
  }

  function byName(node, localName) {
    return Array.from(node.getElementsByTagNameNS('*', localName));
  }

  function childrenNamed(node, localName) {
    return Array.from(node.children).filter((child) => child.localName === localName);
  }

  function insidePhonetic(node) {
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      if (parent.localName === 'rPh') return true;
    }
    return false;
  }

  function relationshipId(element) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.localName === 'id' && /relationships$/.test(attribute.namespaceURI || '')) return attribute.value;
    }
    return null;
  }

  function resolvePath(baseFile, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = baseFile.split('/').slice(0, -1);
    for (const piece of target.split('/')) {
      if (piece === '..') parts.pop();
      else if (piece && piece !== '.') parts.push(piece);
    }
    return parts.join('/');
  }

  function relsPath(file) {
    const parts = file.split('/');
    const name = parts.pop();
    return [...parts, '_rels', `${name}.rels`].join('/');
  }

  async function readRelationships(bytes, entries, file, budget) {
    const text = await zipText(bytes, entries, relsPath(file), budget);
    const map = new Map();
    if (!text) return map;
    for (const rel of byName(parseXml(text), 'Relationship')) {
      map.set(rel.getAttribute('Id'), { type: rel.getAttribute('Type') || '', target: resolvePath(file, rel.getAttribute('Target') || '') });
    }
    return map;
  }

  function unescapeOoxml(text) {
    return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }

  function richText(node) {
    return unescapeOoxml(byName(node, 't').filter((t) => !insidePhonetic(t)).map((t) => t.textContent).join(''));
  }

  function columnIndex(reference) {
    const letters = /^([A-Z]+)/i.exec(reference || '');
    if (!letters) return -1;
    let index = 0;
    for (const ch of letters[1].toUpperCase()) index = index * 26 + (ch.charCodeAt(0) - 64);
    return index - 1;
  }

  function parseSheet(text, shared) {
    const rows = [];
    let nextRow = 1;
    for (const rowElement of byName(parseXml(text), 'row')) {
      const number = parseInt(rowElement.getAttribute('r'), 10) || nextRow;
      nextRow = number + 1;
      const cells = [];
      let nextColumn = 0;
      for (const cell of childrenNamed(rowElement, 'c')) {
        let column = columnIndex(cell.getAttribute('r'));
        if (column < 0) column = nextColumn;
        nextColumn = column + 1;
        if (column >= LIMITS.columns) continue;
        const type = cell.getAttribute('t');
        const valueNode = childrenNamed(cell, 'v')[0];
        const value = valueNode ? valueNode.textContent : '';
        let text = '';
        if (type === 's') text = shared[parseInt(value, 10)] || '';
        else if (type === 'inlineStr') text = childrenNamed(cell, 'is').map(richText).join('');
        else if (type === 'b') text = value === '1' ? 'TRUE' : value === '0' ? 'FALSE' : value;
        else if (type === 'str') text = unescapeOoxml(value);
        else text = value;
        while (cells.length < column) cells.push('');
        cells[column] = text;
      }
      if (cells.some((cell) => cell.trim() !== '')) rows.push({ number, cells });
      if (rows.length > LIMITS.rows) throw new PhotoLogError(`The sheet has more than ${LIMITS.rows.toLocaleString('en-US')} rows.`);
    }
    return rows;
  }

  async function readXlsx(bytes) {
    const entries = readZipDirectory(bytes);
    const budget = { remaining: LIMITS.unzippedBytes };
    const rootRels = await readRelationships(bytes, entries, '', budget);
    let workbookPath = 'xl/workbook.xml';
    for (const rel of rootRels.values()) {
      if (/\/officeDocument$/.test(rel.type)) workbookPath = rel.target;
    }
    const workbookText = await zipText(bytes, entries, workbookPath, budget);
    if (!workbookText) throw new PhotoLogError('This file is not an Excel workbook (.xlsx).');
    const workbookRels = await readRelationships(bytes, entries, workbookPath, budget);
    let shared = [];
    for (const rel of workbookRels.values()) {
      if (/\/sharedStrings$/.test(rel.type)) {
        const text = await zipText(bytes, entries, rel.target, budget);
        if (text) shared = byName(parseXml(text), 'si').map(richText);
      }
    }
    const sheets = [];
    for (const sheet of byName(parseXml(workbookText), 'sheet')) {
      const rel = workbookRels.get(relationshipId(sheet));
      if (!rel || !/\/worksheet$/.test(rel.type)) continue;
      const text = await zipText(bytes, entries, rel.target, budget);
      if (text) sheets.push({ name: sheet.getAttribute('name') || `Sheet ${sheets.length + 1}`, rows: parseSheet(text, shared) });
    }
    if (!sheets.length) throw new PhotoLogError('No worksheets were found in this workbook.');
    return sheets;
  }

  // ---------- Spreadsheet model ----------

  function columnLetter(index) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    return name;
  }

  function hasText(row) {
    return row.cells.some((cell) => String(cell).trim() !== '');
  }

  function hasImageName(row) {
    return row.cells.some((cell) => IMAGE_EXTENSION.test(String(cell).trim()));
  }

  // A heading for the file-name column, such as "File name" or "Photo". Photo names given without an
  // extension almost always contain digits (IMG_0412, DSC01234), so a cell with digits is not a heading.
  function looksLikeHeading(value) {
    const key = String(value).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return key !== '' && !/\d/.test(key) && /file|name|photo|image|picture|pic/.test(key);
  }

  // The header is normally the row just above the first row that names an image, so title rows above
  // the header are skipped. Rows above that one may still be photos listed without an extension, so
  // look past rows whose name has digits for a heading in the same column. With no image names to go
  // by, use the first row with two or more filled cells.
  function findHeader(rows) {
    const firstImage = rows.findIndex(hasImageName);
    if (firstImage >= 0) {
      const column = rows[firstImage].cells.findIndex((cell) => IMAGE_EXTENSION.test(String(cell).trim()));
      for (let i = firstImage - 1; i >= 0; i--) {
        const value = String(rows[i].cells[column] || '');
        if (looksLikeHeading(value)) return i;
        if (!/\d/.test(value)) break;
      }
      return firstImage - 1;
    }
    const wide = rows.slice(0, 10).findIndex((row) => row.cells.filter((cell) => String(cell).trim() !== '').length >= 2);
    return wide >= 0 ? wide : 0;
  }

  function toTable(name, rows) {
    const filled = rows.filter(hasText);
    if (!filled.length) return { name, headerRow: 0, headers: [], rows: [] };
    const headerIndex = findHeader(filled);
    const header = headerIndex >= 0 ? filled[headerIndex] : { number: 0, cells: [] };
    const data = filled.slice(headerIndex + 1);
    const width = Math.min(LIMITS.columns, data.reduce((most, row) => Math.max(most, row.cells.length), header.cells.length));
    const headers = [];
    for (let i = 0; i < width; i++) headers.push(String(header.cells[i] || '').trim() || `Column ${columnLetter(i)}`);
    return { name, headerRow: header.number, headers, rows: data };
  }

  async function readSpreadsheet(file) {
    if (file.size > LIMITS.spreadsheetBytes) {
      throw new PhotoLogError(`The spreadsheet is larger than ${formatMB(LIMITS.spreadsheetBytes)}. Copy the photo log to a new, smaller file.`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      throw new PhotoLogError('This is an older Excel file (.xls) or a password-protected workbook. In Excel, choose File > Save As > Excel Workbook (.xlsx), then load that copy.');
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const sheets = await readXlsx(bytes);
      return { kind: 'xlsx', sheets: sheets.map((sheet) => toTable(sheet.name, sheet.rows)) };
    }
    if (/\.(xlsx|xlsm|ods|numbers)$/i.test(file.name)) {
      throw new PhotoLogError('This file could not be read as an Excel workbook. Save it as .xlsx or .csv.');
    }
    return { kind: 'csv', sheets: [toTable(file.name, parseCsv(decodeText(bytes)))] };
  }

  const FILE_HEADERS = ['filename', 'file', 'filenames', 'photofilename', 'photofile', 'photoname', 'imagefilename', 'imagefile', 'imagename', 'picturefile', 'picturename', 'photo', 'image', 'picture'];
  const CAPTION_HEADERS = ['caption', 'captions', 'photocaption', 'description', 'photodescription', 'comment', 'comments', 'notes', 'note', 'remarks', 'remark', 'observation', 'observations', 'details', 'text'];

  function guessColumns(table) {
    const keys = table.headers.map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const imageCounts = table.headers.map((_, column) =>
      table.rows.filter((row) => IMAGE_EXTENSION.test(String(row.cells[column] || '').trim())).length);
    let fileColumn = -1;
    const mostImages = imageCounts.reduce((most, count) => Math.max(most, count), 0);
    if (mostImages > 0) fileColumn = imageCounts.indexOf(mostImages);
    for (const name of FILE_HEADERS) {
      if (fileColumn >= 0) break;
      fileColumn = keys.indexOf(name);
    }
    if (fileColumn < 0) fileColumn = keys.findIndex((key) => key.includes('file'));
    let captionColumn = -1;
    for (const name of CAPTION_HEADERS) {
      const index = keys.indexOf(name);
      if (index >= 0 && index !== fileColumn) { captionColumn = index; break; }
    }
    if (captionColumn < 0) captionColumn = keys.findIndex((key, i) => i !== fileColumn && (key.includes('caption') || key.includes('descr')));
    if (captionColumn < 0) {
      let longest = 0;
      table.headers.forEach((_, column) => {
        if (column === fileColumn) return;
        const total = table.rows.reduce((sum, row) => sum + String(row.cells[column] || '').length, 0);
        if (total > longest) { longest = total; captionColumn = column; }
      });
    }
    return { fileColumn, captionColumn };
  }

  // ---------- Matching ----------

  function nameKey(name) { return String(name).normalize('NFC').trim().toLowerCase(); }
  function stemKey(name) { return nameKey(name).replace(/\.[^.]*$/, ''); }
  function isImageName(name) { return IMAGE_EXTENSION.test(name); }

  function matchPhotos(table, fileColumn, captionColumn, files) {
    const photos = files.filter((file) => isImageName(file.name));
    const ignoredFiles = files.filter((file) => !isImageName(file.name)).map((file) => file.name);
    const exact = new Map();
    const stems = new Map();
    const duplicates = new Set();
    for (const file of photos) {
      const key = nameKey(file.name);
      if (exact.has(key)) { duplicates.add(file); continue; }
      exact.set(key, file);
      const stem = stemKey(file.name);
      stems.set(stem, (stems.get(stem) || []).concat([file]));
    }
    const used = new Set();
    const entries = [];
    const missing = [];
    const repeated = [];
    const captionOnly = [];
    for (const row of table.rows) {
      const raw = String(row.cells[fileColumn] || '').trim();
      const caption = captionColumn >= 0 ? String(row.cells[captionColumn] || '').trim() : '';
      if (!raw) {
        if (caption) captionOnly.push(row.number);
        continue;
      }
      const base = raw.split(/[\\/]/).pop().trim();
      let file = exact.get(nameKey(base));
      if (!file) {
        const candidates = stems.get(isImageName(base) ? stemKey(base) : nameKey(base)) || [];
        if (candidates.length === 1) file = candidates[0];
      }
      if (!file) { missing.push({ row: row.number, name: base }); continue; }
      if (used.has(file)) { repeated.push({ row: row.number, name: file.name }); continue; }
      used.add(file);
      entries.push({ file, name: file.name, caption, row: row.number });
    }
    const unlisted = photos.filter((file) => !used.has(file) && !duplicates.has(file)).map((file) => file.name);
    return { entries, missing, repeated, captionOnly, unlisted, ignoredFiles, duplicateSelections: Array.from(duplicates, (file) => file.name) };
  }

  // ---------- Images ----------

  function sniffImage(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    const ascii = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
    if (ascii(4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis|avif)$/.test(ascii(8, 12))) return 'heic';
    return null;
  }

  function headerSize(bytes, type) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (type === 'png' && bytes.length >= 24) return { width: view.getUint32(16), height: view.getUint32(20) };
    if (type === 'jpeg') {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) { i++; continue; }
        const marker = bytes[i + 1];
        if (marker === 0xff) { i++; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
        }
        i += 2 + view.getUint16(i + 2);
      }
    }
    if (type === 'webp' && bytes.length >= 30) {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === 'VP8X') return { width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16), height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16) };
      if (chunk === 'VP8L') { const bits = view.getUint32(21, true); return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }; }
      if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    return null;
  }

  async function checkImage(file) {
    if (file.size > LIMITS.photoBytes) throw new PhotoLogError(`${file.name} is larger than ${formatMB(LIMITS.photoBytes)}.`);
    const head = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    const type = sniffImage(head);
    if (type === 'heic') throw new PhotoLogError(`${file.name} is a HEIC/HEIF photo. Save it as JPEG first; on an iPhone, Settings > Camera > Formats > Most Compatible takes JPEG photos.`);
    if (!type) throw new PhotoLogError(`${file.name} is not a JPEG, PNG or WebP image.`);
    const size = headerSize(head, type);
    if (size && size.width * size.height > LIMITS.pixels) throw new PhotoLogError(`${file.name} is larger than 40 megapixels.`);
    return type;
  }

  async function decodeImage(file, options) {
    await checkImage(file);
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, Object.assign({ imageOrientation: 'from-image' }, options || {}));
    } catch (error) {
      throw new PhotoLogError(`${file.name} could not be opened as an image. It may be damaged.`);
    }
    if (!(options && options.resizeWidth) && bitmap.width * bitmap.height > LIMITS.pixels) {
      bitmap.close();
      throw new PhotoLogError(`${file.name} is larger than 40 megapixels.`);
    }
    return bitmap;
  }

  async function prepareImage(file) {
    const bitmap = await decodeImage(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new PhotoLogError(`${file.name} could not be converted for the PDF.`);
    return { width, height, data: new Uint8Array(await blob.arrayBuffer()) };
  }

  // ---------- PDF ----------

  function num(value) {
    return String(Math.round(value * 100) / 100);
  }

  function pageLayout(pageSize) {
    const size = PAGE_SIZES[pageSize];
    if (!size) throw new PhotoLogError('Choose Letter or A4 paper.');
    const [width, height] = size;
    const slotHeight = (height - 132) / 2;
    return { width, height, contentWidth: width - 72, slotHeight, imageHeight: slotHeight - 108 };
  }

  function makePage(batch, images, firstIndex, pageNumber, title, layout, footer) {
    const { width, height, contentWidth, slotHeight, imageHeight } = layout;
    const ops = [`BT /F2 13 Tf 36 ${num(height - 36)} Td ${pdfString(title)} Tj ET`];
    const label = `Page ${pageNumber}`;
    ops.push(`BT /F1 9 Tf ${num(width - 36 - measure(label, HELVETICA, 9))} ${num(height - 54)} Td ${pdfString(label)} Tj ET`);
    batch.forEach((entry, slot) => {
      const top = height - 76 - slot * slotHeight;
      ops.push(`BT /F2 10 Tf 36 ${num(top)} Td ${pdfString(`${firstIndex + slot + 1}. ${entry.name}`)} Tj ET`);
      const image = images[slot];
      const scale = Math.min(contentWidth / image.width, imageHeight / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      const boxBottom = top - 12 - imageHeight;
      ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(36 + (contentWidth - w) / 2)} ${num(boxBottom + (imageHeight - h) / 2)} cm /Im${slot} Do Q`);
      const lines = wrapText(printable(entry.caption), HELVETICA, 10, contentWidth);
      if (lines.length) {
        ops.push(`BT /F1 10 Tf 13 TL 36 ${num(boxBottom - 22)} Td ${lines.map((line, i) => `${i ? 'T* ' : ''}${pdfString(line)} Tj`).join(' ')} ET`);
      }
    });
    if (footer) ops.push(`BT /F1 8 Tf 36 20 Td ${pdfString(footer)} Tj ET`);
    return { width, height, content: ops.join('\n'), images };
  }

  const HEADER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);

  function assemblePdf(pages, title) {
    const chunks = [];
    const offsets = [];
    let size = 0;
    const push = (chunk) => { chunks.push(chunk); size += chunk.length; };
    const object = (number, body) => { offsets[number] = size; push(`${number} 0 obj\n${body}\nendobj\n`); };
    let next = 6;
    const numbers = pages.map((page) => ({ page: next++, content: next++, images: page.images.map(() => next++) }));
    push(HEADER);
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Kids [${numbers.map((n) => `${n.page} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    object(5, `<< /Title ${utf16Hex(title)} /Producer (${PRODUCER}) >>`);
    pages.forEach((page, index) => {
      const n = numbers[index];
      const xobjects = n.images.map((number, slot) => `/Im${slot} ${number} 0 R`).join(' ');
      object(n.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xobjects} >> >> /Contents ${n.content} 0 R >>`);
      offsets[n.content] = size;
      push(`${n.content} 0 obj\n<< /Length ${page.content.length} >>\nstream\n`);
      push(page.content);
      push('\nendstream\nendobj\n');
      page.images.forEach((image, slot) => {
        offsets[n.images[slot]] = size;
        push(`${n.images[slot]} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.length} >>\nstream\n`);
        push(image.data);
        push('\nendstream\nendobj\n');
      });
    });
    const xref = size;
    let table = `xref\n0 ${next}\n0000000000 65535 f \n`;
    for (let number = 1; number < next; number++) table += `${String(offsets[number]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${next} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return { chunks, size };
  }

  // ---------- Report ----------

  function formatMB(bytes) {
    return `${(bytes / 1000000).toLocaleString('en-US', { maximumFractionDigits: 2 })} MB`;
  }

  function normalizeOptions(options) {
    const opts = options || {};
    const pageSize = opts.pageSize || 'letter';
    const layout = pageLayout(pageSize);
    const title = printable(opts.title !== undefined ? opts.title : 'Photo log');
    const problems = [];
    const bad = unsupportedChar(title);
    if (!title || title.length > LIMITS.titleChars) problems.push(`The report title must be 1 to ${LIMITS.titleChars} characters.`);
    else if (title.includes('\n')) problems.push('The report title must be a single line.');
    else if (bad) problems.push(`The report title contains ${describeChar(bad)}, which the PDF font cannot print.`);
    else if (measure(title, HELVETICA_BOLD, 13) > layout.contentWidth) problems.push('The report title is too wide for one line. Shorten it.');
    const maxBytes = Math.floor(Number(opts.maxBytes));
    if (!Number.isFinite(maxBytes) || maxBytes < 1) problems.push('The size limit must be a positive number.');
    const footer = printable(opts.footer || '');
    if (footer && (unsupportedChar(footer) || footer.includes('\n') || measure(footer, HELVETICA, 8) > layout.contentWidth)) {
      problems.push('The footer must be one short line of Western European text.');
    }
    return { pageSize, layout, title, maxBytes, footer, problems };
  }

  function checkEntries(entries, options) {
    const opts = normalizeOptions(options);
    const problems = opts.problems.slice();
    if (!entries.length) problems.push('No photos are matched to spreadsheet rows yet.');
    if (entries.length > LIMITS.photos) problems.push(`This page makes reports of up to ${LIMITS.photos} photos at a time; ${entries.length} are matched. Split the spreadsheet into smaller logs.`);
    const total = entries.reduce((sum, entry) => sum + entry.file.size, 0);
    if (total > LIMITS.totalBytes) problems.push(`The matched photos add up to ${formatMB(total)}; the limit is ${formatMB(LIMITS.totalBytes)}.`);
    entries.slice(0, LIMITS.photos).forEach((entry, index) => {
      const where = `Row ${entry.row} (${entry.name})`;
      if (entry.file.size > LIMITS.photoBytes) problems.push(`${where}: the photo is larger than ${formatMB(LIMITS.photoBytes)}.`);
      const label = `${index + 1}. ${entry.name}`;
      const badName = unsupportedChar(entry.name);
      if (badName) problems.push(`${where}: the file name contains ${describeChar(badName)}, which the PDF font cannot print. Rename the photo.`);
      else if (measure(label, HELVETICA_BOLD, 10) > opts.layout.contentWidth) problems.push(`${where}: the file name is too long to fit on one line.`);
      const caption = printable(entry.caption);
      const badCaption = unsupportedChar(caption);
      if (caption.length > LIMITS.captionChars) problems.push(`${where}: the caption has ${caption.length} characters; the limit is ${LIMITS.captionChars}.`);
      else if (badCaption) problems.push(`${where}: the caption contains ${describeChar(badCaption)}, which the PDF font cannot print.`);
      else if (wrapText(caption, HELVETICA, 10, opts.layout.contentWidth).length > LIMITS.captionLines) {
        problems.push(`${where}: the caption needs more than ${LIMITS.captionLines} lines under the photo. Shorten it.`);
      }
    });
    return problems;
  }

  function slug(title) {
    return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
  }

  async function buildReport(entries, options, hooks) {
    const callbacks = hooks || {};
    const opts = normalizeOptions(options);
    const problems = checkEntries(entries, options);
    if (problems.length) throw new PhotoLogError(problems[0]);
    const checkCancelled = () => {
      if (callbacks.isCancelled && callbacks.isCancelled()) throw new Cancelled();
    };
    const progress = (done) => { if (callbacks.onProgress) callbacks.onProgress(done, entries.length); };
    const finished = [];
    let pages = [];
    let current = null;
    let firstPhoto = 1;
    let photoCount = 0;
    const closePart = () => {
      finished.push({ blob: new Blob(current.chunks, { type: 'application/pdf' }), bytes: current.size, pages: pages.length, photos: photoCount, first: firstPhoto, last: firstPhoto + photoCount - 1 });
    };
    progress(0);
    let index = 0;
    let pageNumber = 1;
    while (index < entries.length) {
      checkCancelled();
      let batch = entries.slice(index, index + 2);
      const images = [];
      for (const entry of batch) {
        images.push(await prepareImage(entry.file));
        checkCancelled();
      }
      let page = makePage(batch, images, index, pageNumber, opts.title, opts.layout, opts.footer);
      let single = assemblePdf([page], opts.title);
      if (single.size > opts.maxBytes && batch.length === 2) {
        batch = batch.slice(0, 1);
        page = makePage(batch, images.slice(0, 1), index, pageNumber, opts.title, opts.layout, opts.footer);
        single = assemblePdf([page], opts.title);
      }
      if (single.size > opts.maxBytes) {
        throw new PhotoLogError(`${batch[0].name}: a page with only this photo needs ${single.size.toLocaleString('en-US')} bytes, which is more than the ${opts.maxBytes.toLocaleString('en-US')}-byte limit. Raise the limit. No PDF was made.`);
      }
      const candidate = pages.length ? assemblePdf(pages.concat([page]), opts.title) : single;
      if (candidate.size > opts.maxBytes) {
        closePart();
        pages = [page];
        current = single;
        firstPhoto = index + 1;
        photoCount = batch.length;
      } else {
        pages.push(page);
        current = candidate;
        photoCount += batch.length;
      }
      index += batch.length;
      pageNumber++;
      progress(index);
    }
    checkCancelled();
    closePart();
    const base = slug(opts.title) || 'photo-log';
    return finished.map((part, i) => Object.assign(part, {
      name: finished.length === 1 ? `${base}.pdf` : `${base}-part-${i + 1}-of-${finished.length}.pdf`,
    }));
  }

  global.PhotoLog = Object.freeze({
    LIMITS, PAGE_SIZES, PhotoLogError, Cancelled,
    parseCsv, decodeText, readSpreadsheet, guessColumns, columnLetter, matchPhotos, isImageName,
    decodeImage, prepareImage, checkEntries, buildReport, wrapText, printable, formatMB,
    _internal: { measure, HELVETICA, HELVETICA_BOLD, assemblePdf, makePage, pageLayout, sniffImage, headerSize, slug },
  });
})(window);
