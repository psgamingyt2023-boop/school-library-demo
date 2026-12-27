/*
 * The trial demo layer.
 *
 * This file is what makes the app work as a plain web page: it fills the
 * browser's storage with a sample library the first time it is opened, and it
 * adds the two buttons for bringing a real records file in and taking it out
 * again. Everything else is the same code the Windows app runs.
 */
(function (global) {
  'use strict';

  var KEY = 'school.library.demo.v1';
  var SEEDED = 'school.library.demo.seeded';

  /* ------------------------------------------------------- sample library */

  function sampleState() {
    var books = [];
    var issues = [];
    var seq = 0;

    function book(title, author, category, shelf, cost, supplier, boughtOn, copies) {
      seq += 1;
      var row = {
        id: 'sample-book-' + seq,
        code: 'BK-' + String(seq).padStart(4, '0'),
        title: title,
        author: author,
        category: category,
        shelf: shelf,
        cost: cost,
        supplier: supplier,
        boughtOn: boughtOn,
        copies: copies,
        addedAt: '2026-04-10T09:00:00.000Z'
      };
      books.push(row);
      return row;
    }

    function issue(b, studentName, cls, section, issueDate, dueDate, returnedAt) {
      issues.push({
        id: 'sample-issue-' + (issues.length + 1),
        bookId: b.id,
        bookCode: b.code,
        bookTitle: b.title,
        studentName: studentName,
        studentClass: cls,
        studentSection: section,
        issueDate: issueDate,
        dueDate: dueDate,
        returnedAt: returnedAt || null,
        createdAt: issueDate + 'T09:15:00.000Z'
      });
    }

    var gunahon = book('Gunahon Ka Devta', 'Dharamvir Bharati', 'Story', 'A-3', 250, 'Gupta Book Depot', '2025-06-14', 3);
    var chandrakanta = book('Chandrakanta', 'Devaki Nandan Khatri', 'Story', 'A-4', 180, 'Delhi Book House', '2025-07-02', 2);
    var bhootnath = book('Bhootnath', 'Jaishankar Prasad', 'Horror', 'B-1', 150, 'Gupta Book Depot', '2025-08-19', 1);
    var hasya = book('Hasya Ras Ki Kahaniyan', 'Ramavatar Sharma', 'Funny', 'B-2', 120, 'Saraswati Book Store', '2025-09-01', 2);
    var science = book('NCERT Science Class 8', 'NCERT', 'Study material', 'C-1', 90, 'NCERT Depot', '2026-04-10', 10);
    var maths = book('R. S. Aggarwal Mathematics 8', 'R. S. Aggarwal', 'Study material', 'C-2', 320, 'S. Chand Depot', '2026-04-10', 6);
    book('Manorama Yearbook 2026', 'Mammen Mathew', 'Reference', 'D-1', 450, 'Malayala Manorama', '2026-01-08', 1);
    book('Champak, January 2026', 'Champak Editor', 'Magazine', 'D-2', 40, 'Delhi Magazine House', '2026-01-05', 2);

    // This year, and one record from last year, so the Year picker has two.
    issue(gunahon, 'Aarav Sharma', '8', 'B', '2026-12-10', '2026-12-24');
    issue(gunahon, 'Diya Verma', '8', 'A', '2026-12-15', '2026-12-29');
    issue(chandrakanta, 'Kabir Singh', '7', 'C', '2026-11-02', '2026-11-16', '2026-11-14');
    issue(science, 'Meera Joshi', '9', 'A', '2026-12-01', '2026-12-15');
    issue(maths, 'Rohan Gupta', '10', 'B', '2026-12-02', '2026-12-16');
    issue(bhootnath, 'Sana Khan', '9', 'C', '2026-12-14', '2026-12-28');
    issue(science, 'Tara Nair', '10', 'B', '2026-12-18', '2027-01-01');
    issue(hasya, 'Vivaan Rao', '7', 'C', '2026-12-19', '2027-01-02');
    issue(gunahon, 'Anaya Iyer', '8', 'B', '2025-11-05', '2025-11-19');
    issue(chandrakanta, 'Arjun Mehta', '7', 'C', '2025-08-12', '2025-08-26');

    return { version: 1, books: books, issues: issues, seq: seq };
  }

  function storageWorks() {
    try {
      global.localStorage.setItem('school.library.demo.probe', '1');
      global.localStorage.removeItem('school.library.demo.probe');
      return true;
    } catch (e) {
      return false;
    }
  }

  var memoryOnly = null;

  function readRaw() {
    if (memoryOnly) return memoryOnly;
    try {
      return global.localStorage.getItem(KEY);
    } catch (e) {
      return null;
    }
  }

  function writeRaw(text) {
    if (memoryOnly !== null) { memoryOnly = text; return; }
    global.localStorage.setItem(KEY, text);
  }

  /* First open: put the sample library in, so the screens have something real
   * to show. Anything already saved is left alone. */
  (function seed() {
    if (!storageWorks()) {
      memoryOnly = JSON.stringify(sampleState());
      return;
    }
    if (global.localStorage.getItem(SEEDED)) return;
    if (!global.localStorage.getItem(KEY)) {
      global.localStorage.setItem(KEY, JSON.stringify(sampleState()));
    }
    global.localStorage.setItem(SEEDED, '1');
  }());

  /* ------------------------------------------------------- import / export */

  function currentState() {
    var raw = readRaw();
    if (!raw) return { version: 1, books: [], issues: [], seq: 0 };
    try {
      var parsed = JSON.parse(raw);
      return {
        version: 1,
        books: Array.isArray(parsed.books) ? parsed.books : [],
        issues: Array.isArray(parsed.issues) ? parsed.issues : [],
        seq: typeof parsed.seq === 'number' ? parsed.seq : 0
      };
    } catch (e) {
      return { version: 1, books: [], issues: [], seq: 0 };
    }
  }

  function normalise(data) {
    if (!data || !Array.isArray(data.books) || !Array.isArray(data.issues)) {
      throw new Error('That file is not the records file. Choose library-records.json.');
    }
    var books = data.books.map(function (b) {
      if (!b || !b.title || !b.author) throw new Error('A book in that file has no title or no author.');
      return {
        id: b.id || ('imported-book-' + Math.random().toString(36).slice(2, 10)),
        code: b.code || '',
        title: String(b.title),
        author: String(b.author),
        category: b.category || '',
        shelf: b.shelf || '',
        cost: b.cost === undefined || b.cost === '' ? null : b.cost,
        supplier: b.supplier || '',
        boughtOn: b.boughtOn || '',
        copies: Math.max(1, Math.floor(Number(b.copies) || 1)),
        addedAt: b.addedAt || new Date().toISOString()
      };
    });
    var codes = new Set(books.map(function (b) { return b.code; }).filter(Boolean));
    var seq = 0;
    codes.forEach(function (code) {
      var m = /^BK-(\d+)$/.exec(code);
      if (m) seq = Math.max(seq, Number(m[1]));
    });

    var issues = data.issues.map(function (i) {
      if (!i || !i.studentName) throw new Error('A record in that file has no student name.');
      return {
        id: i.id || ('imported-issue-' + Math.random().toString(36).slice(2, 10)),
        bookId: i.bookId || '',
        bookCode: i.bookCode || '',
        bookTitle: i.bookTitle || '',
        studentName: String(i.studentName),
        studentClass: String(i.studentClass || ''),
        studentSection: String(i.studentSection || ''),
        issueDate: String(i.issueDate || '').slice(0, 10),
        dueDate: String(i.dueDate || '').slice(0, 10),
        returnedAt: i.returnedAt ? String(i.returnedAt).slice(0, 10) : null,
        createdAt: i.createdAt || new Date().toISOString()
      };
    });

    return { version: 1, books: books, issues: issues, seq: Math.max(seq, books.length) };
  }

  function importFile(file, mode, done) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var incoming = normalise(JSON.parse(String(reader.result)));
        var next = incoming;
        if (mode === 'merge') {
          var here = currentState();
          var byCode = new Set(here.books.map(function (b) { return b.code; }));
          var added = incoming.books.filter(function (b) { return !byCode.has(b.code); });
          next = {
            version: 1,
            books: here.books.concat(added),
            issues: here.issues.concat(incoming.issues),
            seq: Math.max(here.seq || 0, incoming.seq || 0, here.books.length + added.length)
          };
        }
        writeRaw(JSON.stringify(next));
        done(null, next.books.length + ' books and ' + next.issues.length + ' records are loaded.');
      } catch (err) {
        done(err, null);
      }
    };
    reader.onerror = function () { done(new Error('That file could not be read.'), null); };
    reader.readAsText(file);
  }

  function exportFile() {
    var text = JSON.stringify(currentState(), null, 2);
    var blob = new Blob([text], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'library-records.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    global.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* ------------------------------------------------------------- the buttons */

  function build() {
    var foot = document.querySelector('.foot-actions');
    if (!foot) return;

    var note = document.createElement('p');
    note.className = 'demo-note';
    note.textContent = 'Trial demo. Everything you add stays in this browser, on this device.';
    var notes = document.querySelector('.foot-notes');
    if (notes) notes.appendChild(note);

    var file = document.createElement('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.style.display = 'none';
    file.id = 'import-file';
    document.body.appendChild(file);

    var importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'btn-link';
    importBtn.id = 'import-records';
    importBtn.textContent = 'Import records file';

    var exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'btn-link';
    exportBtn.id = 'export-records';
    exportBtn.textContent = 'Download records';

    var msg = document.createElement('p');
    msg.className = 'form-msg demo-msg';
    msg.id = 'demo-msg';
    msg.setAttribute('role', 'status');
    if (notes) notes.appendChild(msg);

    foot.insertBefore(exportBtn, foot.firstChild);
    foot.insertBefore(importBtn, foot.firstChild);

    function say(text, bad) {
      msg.textContent = text || '';
      msg.style.color = bad ? '#a3341f' : '';
    }

    importBtn.addEventListener('click', function () { file.click(); });
    exportBtn.addEventListener('click', function () {
      exportFile();
      say('Saved library-records.json to your downloads.', false);
    });
    file.addEventListener('change', function () {
      if (!file.files || !file.files[0]) return;
      var replace = global.confirm(
        'Replace what is in this browser with the file?\n\nOK replaces everything.\nCancel adds the books and records to what is here.'
      );
      importFile(file.files[0], replace ? 'replace' : 'merge', function (err, message) {
        if (err) { say(err.message, true); return; }
        say(message + ' Reloading…', false);
        global.setTimeout(function () { global.location.reload(); }, 700);
      });
      file.value = '';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
}(window));
