/*
 * Screens for the library records app. All data goes through Library.createStore();
 * nothing here touches localStorage or the network directly.
 */
(function (global) {
  'use strict';

  var store = global.Library.createStore();

  var el = {};
  var state = {
    books: [],
    issues: [],
    selectedBook: null,   // { id, code, title, author, available }
    options: [],
    activeOption: -1,
    filter: 'all',
    year: null,           // Records tab: 'all', or one year of the issue date
    klass: null,          // Records tab: 'all', or one class-with-section
    searchToken: 0,
    typeFilter: 'all',    // Books tab, by type
    editingId: null,      // the book being edited, if any
    cat: {                // the read-only student catalogue
      books: [],
      term: '',
      type: 'all',
      availableOnly: false
    }
  };

  // The types offered in the form. A school can still type its own; these are
  // the ones the owner named, in the order he is likely to want them.
  var TYPES = ['Story', 'Horror', 'Funny', 'Study material', 'Reference', 'Magazine'];

  function $(id) { return document.getElementById(id); }

  function show(node, visible) {
    if (visible) node.removeAttribute('hidden');
    else node.setAttribute('hidden', '');
  }

  function message(node, text, ok) {
    node.textContent = text || '';
    node.classList.toggle('ok', !!ok);
  }

  function errorText(err) {
    return (err && (err.userMessage || err.message)) || 'Something went wrong.';
  }

  function formatDate(iso) {
    if (!iso) return '';
    var parts = iso.split('-');
    if (parts.length !== 3) return iso;
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return Number(parts[2]) + ' ' + months[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function formatMoney(amount) {
    if (typeof amount !== 'number' || !isFinite(amount)) return '';
    var whole = Math.round(amount * 100) / 100;
    var text = whole.toLocaleString('en-IN', {
      minimumFractionDigits: whole % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
    return '\u20b9' + text;
  }

  function daysBetween(fromISO, toISO) {
    var a = fromISO.split('-'), b = toISO.split('-');
    var d1 = Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2]));
    var d2 = Date.UTC(Number(b[0]), Number(b[1]) - 1, Number(b[2]));
    return Math.round((d2 - d1) / 86400000);
  }

  function textOf(value) {
    return value == null ? '' : String(value);
  }

  /* ---------- tabs ---------- */

  function selectTab(name) {
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-tab') === name;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    show($('panel-books'), name === 'books');
    show($('panel-issue'), name === 'issue');
    show($('panel-records'), name === 'records');
    show($('panel-students'), name === 'students');
    if (name === 'issue' && !state.selectedBook) {
      $('book-search').focus();
    }
    if (name === 'records') refreshIssues();
    if (name === 'students') loadCatalogue();
  }

  /* ---------- books ---------- */

  /*
   * With a few hundred issues on a busy desk the window re-reads the records
   * every few seconds. Rebuilding the table when nothing has changed would
   * flicker, drop the scroll position and steal clicks, so each table keeps a
   * fingerprint of what it last drew and redraws only when that changes.
   */
  var lastDrawn = { books: '', issues: '', catalogue: '' };

  function fingerprint(value) {
    var text = JSON.stringify(value);
    var hash = 5381;
    for (var i = 0; i < text.length; i++) {
      hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    }
    return text.length + ':' + hash;
  }

  function pageScroll() {
    var root = document.scrollingElement || document.documentElement;
    return root ? root.scrollTop : 0;
  }

  function setPageScroll(top) {
    var root = document.scrollingElement || document.documentElement;
    if (root && top) root.scrollTop = top;
  }

  function scrollBox(body) {
    var node = body.parentNode;
    while (node && node.nodeType === 1) {
      if (node.classList && node.classList.contains('table-scroll')) return node;
      node = node.parentNode;
    }
    return null;
  }

  function typeOrder(type) {
    var index = TYPES.indexOf(type);
    return index === -1 ? TYPES.length : index;
  }

  // Every type the school actually has, in a stable order, so the filter row
  // only ever offers types that exist.
  function typesInBooks() {
    var seen = {};
    var list = [];
    state.books.forEach(function (book) {
      var type = textOf(book.category);
      if (!type || seen[type]) return;
      seen[type] = true;
      list.push(type);
    });
    list.sort(function (a, b) {
      var byOrder = typeOrder(a) - typeOrder(b);
      return byOrder !== 0 ? byOrder : a.localeCompare(b);
    });
    return list;
  }

  function renderBookTypeFilters() {
    var box = $('book-type-filters');
    var types = typesInBooks();
    var mark = fingerprint(types) + '|' + state.typeFilter;
    if (box.dataset.drawn === mark) return;
    box.dataset.drawn = mark;
    box.innerHTML = '';

    if (types.length < 2) return;   // one type is not worth a filter row

    var all = document.createElement('button');
    all.type = 'button';
    all.className = 'chip';
    all.textContent = 'All types';
    all.setAttribute('data-type', 'all');
    all.setAttribute('aria-pressed', state.typeFilter === 'all' ? 'true' : 'false');
    all.addEventListener('click', function () { setTypeFilter('all'); });
    box.appendChild(all);

    types.forEach(function (type) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = type;
      chip.setAttribute('data-type', type);
      chip.setAttribute('aria-pressed', state.typeFilter === type ? 'true' : 'false');
      chip.addEventListener('click', function () { setTypeFilter(type); });
      box.appendChild(chip);
    });
  }

  function setTypeFilter(type) {
    state.typeFilter = type;
    var chips = $('book-type-filters').querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', chips[i].getAttribute('data-type') === type ? 'true' : 'false');
    }
    renderBooks();
  }

  function booksOnFilter() {
    if (state.typeFilter === 'all') return state.books;
    return state.books.filter(function (b) { return textOf(b.category) === state.typeFilter; });
  }

  function cell(label, className) {
    var td = document.createElement('td');
    if (label) td.dataset.label = label;
    if (className) td.className = className;
    return td;
  }

  function notSet() {
    var span = document.createElement('span');
    span.className = 'not-set';
    span.textContent = 'Not set';
    return span;
  }

  /*
   * The line under the saved-books list: how much of the library is actually on
   * the shelf right now, and the few numbers a librarian wants without counting.
   */
  function booksCountLine(shown) {
    var titles = state.books.length;
    var onShelfTitles = state.books.filter(function (b) { return b.available > 0; }).length;
    var copiesOnShelf = state.books.reduce(function (n, b) { return n + b.available; }, 0);
    var copiesOut = state.books.reduce(function (n, b) { return n + b.onLoan; }, 0);
    var study = state.books.filter(function (b) { return textOf(b.category) === 'Study material'; }).length;
    var missing = state.books.filter(function (b) { return !textOf(b.shelf) || !textOf(b.category); }).length;

    var bits = [];
    if (shown != null && shown !== titles) bits.push('showing ' + shown + ' of ' + titles);
    bits.push(onShelfTitles + ' of ' + titles + (titles === 1 ? ' book' : ' books') + ' on the shelf now');
    bits.push(copiesOnShelf + (copiesOnShelf === 1 ? ' copy' : ' copies') + ' on the shelf');
    bits.push(copiesOut + ' out with students');
    if (study) bits.push(study + ' study material');
    if (missing) bits.push(missing + ' still need a shelf or type');
    return bits.join(' \u00b7 ');
  }

  function renderBooks() {
    var mark = fingerprint({ books: state.books, filter: state.typeFilter, editing: state.editingId });
    if (mark === lastDrawn.books) return;
    lastDrawn.books = mark;

    var body = $('books-table').querySelector('tbody');
    var box = scrollBox(body);
    var scroll = box ? box.scrollTop : 0;
    var pageTop = pageScroll();
    body.innerHTML = '';

    $('books-count').textContent = state.books.length ? '(' + state.books.length + ')' : '';
    show($('books-empty'), state.books.length === 0);
    renderBookTypeFilters();

    var rows = booksOnFilter();
    $('books-summary').textContent = booksCountLine(rows.length);

    rows.forEach(function (book) {
      var tr = document.createElement('tr');
      if (book.id === state.editingId) tr.className = 'is-editing';

      var code = cell('Book ID', 'code');
      code.textContent = book.code;

      // Title and author live in one block so a narrow window keeps them
      // stacked instead of pushing the author to the far side of the row.
      var title = cell('Title');
      var titleStack = document.createElement('span');
      titleStack.className = 'cell-stack';
      var titleSpan = document.createElement('span');
      titleSpan.className = 'title';
      titleSpan.textContent = book.title;
      var byline = document.createElement('span');
      byline.className = 'byline';
      byline.textContent = book.author;
      titleStack.appendChild(titleSpan);
      titleStack.appendChild(byline);
      title.appendChild(titleStack);

      var type = cell('Type', 'nowrap');
      if (textOf(book.category)) {
        var typeTag = document.createElement('span');
        typeTag.className = 'tag type' + (book.category === 'Study material' ? ' study' : '');
        typeTag.textContent = book.category;
        type.appendChild(typeTag);
      } else {
        type.appendChild(notSet());
      }

      var shelf = cell('Shelf', 'nowrap shelf-cell');
      if (textOf(book.shelf)) {
        shelf.textContent = book.shelf;
      } else {
        shelf.appendChild(notSet());
      }

      var purchased = cell('Purchased', 'nowrap');
      purchased.textContent = book.boughtOn ? formatDate(book.boughtOn) : '\u2014';

      var cost = cell('Cost', 'num nowrap');
      cost.textContent = formatMoney(book.cost) || '\u2014';

      var supplier = cell('Bought from', 'muted supplier-cell');
      supplier.textContent = textOf(book.supplier) || '\u2014';

      // The copies count is the one number a library changes after a book is
      // saved, when another copy arrives or one is written off.
      var copies = cell('Copies', 'num copies-cell');

      var fewer = document.createElement('button');
      fewer.type = 'button';
      fewer.className = 'step';
      fewer.textContent = '\u2212';
      fewer.title = 'One copy fewer';
      fewer.setAttribute('aria-label', 'One copy fewer of ' + book.title);
      fewer.addEventListener('click', function () {
        store.removeCopy(book.id).then(function () {
          message($('book-msg'), book.title + ' now has ' + (book.copies - 1) + ' copies.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });

      var count = document.createElement('span');
      count.className = 'copies-n';
      count.textContent = book.copies;

      var more = document.createElement('button');
      more.type = 'button';
      more.className = 'step';
      more.textContent = '+';
      more.title = 'One copy more';
      more.setAttribute('aria-label', 'One copy more of ' + book.title);
      more.addEventListener('click', function () {
        store.addCopies(book.id, 1).then(function () {
          message($('book-msg'), book.title + ' now has ' + (book.copies + 1) + ' copies.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });

      // The three parts of the stepper travel together in a narrow window.
      var steps = document.createElement('span');
      steps.className = 'copies-steps';
      steps.appendChild(fewer);
      steps.appendChild(count);
      steps.appendChild(more);
      copies.appendChild(steps);

      var available = cell('Available', 'num');
      available.textContent = book.available;

      var actions = cell('', 'cell-action');

      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn-link';
      edit.textContent = 'Edit';
      edit.addEventListener('click', function () { beginEdit(book); });
      actions.appendChild(edit);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-link danger';
      remove.textContent = 'Remove';
      if (book.onLoan > 0) {
        remove.disabled = true;
        remove.title = book.onLoan + ' out with students';
      }
      remove.addEventListener('click', function () {
        if (!global.confirm('Remove ' + book.title + ' (' + book.code + ') from the book list?')) return;
        store.removeBook(book.id).then(function () {
          if (state.editingId === book.id) resetBookForm();
          message($('book-msg'), book.title + ' removed.', true);
          return refreshBooks();
        }).catch(function (err) {
          message($('book-msg'), errorText(err));
        });
      });
      actions.appendChild(remove);

      tr.appendChild(code);
      tr.appendChild(title);
      tr.appendChild(type);
      tr.appendChild(shelf);
      tr.appendChild(purchased);
      tr.appendChild(cost);
      tr.appendChild(supplier);
      tr.appendChild(copies);
      tr.appendChild(available);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
    if (box) box.scrollTop = scroll;
    setPageScroll(pageTop);
  }

  function refreshBooks() {
    return store.listBooks().then(function (books) {
      state.books = books;
      if (state.editingId && !books.some(function (b) { return b.id === state.editingId; })) {
        resetBookForm();
      }
      renderBooks();
      if (state.selectedBook) {
        // Keep the chosen book in step with its copy count.
        var fresh = books.filter(function (b) { return b.id === state.selectedBook.id; })[0];
        state.selectedBook = fresh || null;
        if (!fresh) clearSelection();
      }
      refreshRecovered();
    }).catch(function (err) {
      refreshFailed(err);
    });
  }

  /* ---------- add and edit a book ---------- */

  function formValue(id) { return $(id).value; }

  function readBookForm() {
    var picked = formValue('book-type');
    var category = picked === 'Other' ? formValue('book-type-other') : picked;
    return {
      title: formValue('book-title'),
      author: formValue('book-author'),
      category: category,
      shelf: formValue('book-shelf'),
      cost: formValue('book-cost'),
      supplier: formValue('book-supplier'),
      boughtOn: formValue('book-bought-on'),
      copies: formValue('book-copies')
    };
  }

  function resetBookForm() {
    state.editingId = null;
    $('books-heading').textContent = 'Add a book';
    $('book-save').textContent = 'Save book';
    show($('book-cancel'), false);
    $('book-title').value = '';
    $('book-author').value = '';
    $('book-type').value = '';
    $('book-type-other').value = '';
    show($('book-type-other-field'), false);
    $('book-shelf').value = '';
    $('book-bought-on').value = '';
    $('book-cost').value = '';
    $('book-supplier').value = '';
    $('book-copies').value = '1';
    renderBooks();
  }

  function beginEdit(book) {
    state.editingId = book.id;
    $('books-heading').textContent = 'Edit book ' + book.code;
    $('book-save').textContent = 'Save changes';
    show($('book-cancel'), true);
    $('book-title').value = book.title;
    $('book-author').value = book.author;
    var known = TYPES.indexOf(book.category) > -1;
    $('book-type').value = book.category ? (known ? book.category : 'Other') : '';
    $('book-type-other').value = known ? '' : textOf(book.category);
    show($('book-type-other-field'), $('book-type').value === 'Other');
    $('book-shelf').value = textOf(book.shelf);
    $('book-bought-on').value = textOf(book.boughtOn);
    $('book-cost').value = typeof book.cost === 'number' ? String(book.cost) : '';
    $('book-supplier').value = textOf(book.supplier);
    $('book-copies').value = String(book.copies);
    message($('book-msg'), '');
    selectTab('books');
    renderBooks();
    var form = $('book-form');
    if (form.scrollIntoView) form.scrollIntoView({ block: 'start' });
    $('book-title').focus();
  }

  function onTypeChange() {
    var other = $('book-type').value === 'Other';
    show($('book-type-other-field'), other);
    if (other) $('book-type-other').focus();
  }

  function onSubmitBook(event) {
    event.preventDefault();
    var input = readBookForm();
    var editing = state.editingId;
    var work = editing ? store.updateBook(editing, input) : store.addBook(input);

    work.then(function (saved) {
      message($('book-msg'), editing
        ? saved.title + ' (' + saved.code + ') updated.'
        : saved.title + ' saved as ' + saved.code + '.', true);
      var keepType = $('book-type').value;
      resetBookForm();
      if (!editing && keepType && keepType !== 'Other') {
        // Adding several books of the same kind in a row should not mean
        // picking the type again every time.
        $('book-type').value = keepType;
      }
      $('book-title').focus();
      return refreshBooks();
    }).catch(function (err) {
      message($('book-msg'), errorText(err));
    });
  }

  /* ---------- book picker ---------- */

  function closeOptions() {
    show($('book-options'), false);
    $('book-search').setAttribute('aria-expanded', 'false');
    state.activeOption = -1;
  }

  function optionLabel(book) {
    return book.title + ' \u2014 ' + book.author;
  }

  function availabilityText(book) {
    if (book.available === 0) return 'All out';
    return book.available + ' of ' + book.copies + ' available';
  }

  function renderOptions(term) {
    var list = $('book-options');
    list.innerHTML = '';
    state.options = [];

    if (state.books.length === 0) {
      var none = document.createElement('li');
      none.className = 'is-none';
      none.textContent = 'No books saved yet. Add one in the Books tab first.';
      list.appendChild(none);
      show(list, true);
      $('book-search').setAttribute('aria-expanded', 'true');
      return;
    }

    var token = ++state.searchToken;
    store.searchBooks(term).then(function (matches) {
      // A later keystroke has already asked for something else.
      if (token !== state.searchToken) return;
      state.options = matches;
      list.innerHTML = '';
      if (matches.length === 0) {
        var empty = document.createElement('li');
        empty.className = 'is-none';
        empty.textContent = 'No book matches "' + term + '".';
        list.appendChild(empty);
        show(list, true);
        $('book-search').setAttribute('aria-expanded', 'true');
        return;
      }
      matches.forEach(function (book, index) {
        var li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.dataset.index = String(index);
        if (book.available === 0) li.classList.add('is-out');

        var main = document.createElement('span');
        main.className = 'opt-main';
        var title = document.createElement('span');
        title.className = 'opt-title';
        title.textContent = book.title;
        var meta = document.createElement('span');
        meta.className = 'opt-meta';
        // The shelf number is here so the book can be fetched without leaving
        // the desk to look it up.
        meta.textContent = book.author + ' \u00b7 ' + book.code +
          (book.shelf ? ' \u00b7 Shelf ' + book.shelf : '');
        main.appendChild(title);
        main.appendChild(meta);

        var avail = document.createElement('span');
        avail.className = 'opt-avail';
        avail.textContent = availabilityText(book);

        li.appendChild(main);
        li.appendChild(avail);

        // Tap or click picks the book.
        li.addEventListener('mousedown', function (e) {
          e.preventDefault();
          chooseBook(index);
        });
        list.appendChild(li);
      });
      state.activeOption = -1;
      show(list, true);
      $('book-search').setAttribute('aria-expanded', 'true');
    });
  }

  function highlight(index) {
    var items = $('book-options').querySelectorAll('li[role="option"]');
    for (var i = 0; i < items.length; i++) {
      var on = i === index;
      items[i].classList.toggle('is-active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    state.activeOption = index;
  }

  function chooseBook(index) {
    var book = state.options[index];
    if (!book) return;
    state.selectedBook = book;
    $('book-search').value = optionLabel(book);
    $('book-search').setAttribute('aria-invalid', 'false');
    show($('book-clear'), true);
    closeOptions();
    message($('issue-msg'), '');
    $('student-name').focus();
  }

  function clearSelection() {
    state.selectedBook = null;
    $('book-search').value = '';
    show($('book-clear'), false);
    closeOptions();
  }

  function onSearchInput() {
    // Typing again means the old pick no longer applies.
    if (state.selectedBook) {
      state.selectedBook = null;
      show($('book-clear'), false);
    }
    renderOptions($('book-search').value);
  }

  function onSearchKey(event) {
    var count = state.options.length;
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      if (!$('book-options').hidden) {
        highlight(Math.min(state.activeOption + 1, count - 1));
      } else {
        renderOptions($('book-search').value);
      }
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      highlight(Math.max(state.activeOption - 1, 0));
    } else if (event.key === 'Enter') {
      if (!$('book-options').hidden && state.activeOption > -1) {
        event.preventDefault();
        chooseBook(state.activeOption);
      } else if (!$('book-options').hidden && state.options.length === 1) {
        event.preventDefault();
        chooseBook(0);
      }
    } else if (event.key === 'Escape') {
      closeOptions();
    }
  }

  /* ---------- issue ---------- */

  function onSubmitIssue(event) {
    event.preventDefault();
    var bookInput = $('book-search');
    if (!state.selectedBook) {
      bookInput.setAttribute('aria-invalid', 'true');
      message($('issue-msg'), 'Pick the book from the list.');
      bookInput.focus();
      return;
    }
    store.issueBook({
      bookId: state.selectedBook.id,
      studentName: $('student-name').value,
      studentClass: $('student-class').value,
      studentSection: $('student-section').value,
      issueDate: $('issue-date').value,
      dueDate: $('due-date').value
    }).then(function (saved) {
      message($('issue-msg'), saved.bookTitle + ' issued, due ' + formatDate(saved.dueDate) + '.', true);
      clearSelection();
      $('student-name').value = '';
      $('student-class').value = '';
      $('student-section').value = '';
      setDates();
      bookInput.focus();
      return Promise.all([refreshBooks(), refreshIssues()]);
    }).catch(function (err) {
      message($('issue-msg'), errorText(err));
    });
  }

  // A refresh can fail because the shared folder went away. That has to be
  // visible from any tab, so it goes in the footer and clears itself when the
  // folder comes back.
  var footerError = false;

  function refreshFailed(err) {
    if (err && err.needsSignIn) { global.location.reload(); return; }
    footerError = true;
    var text = errorText(err);
    $('foot-note').textContent = text;
    message($('book-msg'), text);
    message($('issue-msg'), text);
  }

  function refreshRecovered() {
    if (!footerError) return;
    footerError = false;
    message($('book-msg'), '');
    message($('issue-msg'), '');
    showDataFile();
  }

  function showDataFile() {
    return store.adapter.info().then(function (info) {
      $('foot-note').textContent = 'School library records. Records folder: ' +
        (info.dataDir || info.dataFile || '');
      return info;
    }).catch(function () { /* the footer is not worth an error message */ });
  }

  /*
   * Which copy of the app this is, and where it is installed. It settles the
   * "is this the installed app or the setup file" question at a glance.
   */
  function showBuild() {
    if (!store.isDesktop || !store.adapter.info) return;
    store.adapter.info().then(function (info) {
      var bits = [];
      if (info.version) bits.push('Version ' + info.version);
      if (info.installDir) bits.push('installed in ' + info.installDir);
      $('foot-build').textContent = bits.join(' \u00b7 ');
    }).catch(function () { /* the footer is not worth an error */ });
  }

  function setDates() {
    var today = global.Library.todayISO();
    $('issue-date').value = today;
    $('due-date').value = global.Library.addDaysISO(today, 14);
  }

  /* ---------- records ---------- */

  /* The year an issue belongs to comes from the issue date already stored, so
   * there is nothing extra for the librarian to fill in. */
  function issueYear(issue) {
    return String(issue.issueDate || '').slice(0, 4);
  }

  function yearsInIssues() {
    var seen = {};
    var years = [];
    state.issues.forEach(function (issue) {
      var year = issueYear(issue);
      if (!/^\d{4}$/.test(year) || seen[year]) return;
      seen[year] = true;
      years.push(year);
    });
    // Newest first, because the year someone wants is nearly always this one.
    years.sort(function (a, b) { return a < b ? 1 : a > b ? -1 : 0; });
    return years;
  }

  /* The class filter groups by the class and section the issue already
   * records, as one value ("8 \u00b7 B"), so nobody has to pick a section
   * separately and no new field is needed on the record. */
  function issueClassKey(issue) {
    return [textOf(issue.studentClass), textOf(issue.studentSection)]
      .filter(Boolean).join(' \u00b7 ');
  }

  function classesInIssues() {
    var seen = {};
    var classes = [];
    state.issues.forEach(function (issue) {
      var key = issueClassKey(issue);
      if (!key || seen[key]) return;
      seen[key] = true;
      classes.push(key);
    });
    // 5 before 10, and the sections of a class together: a plain string sort
    // would put 10 ahead of 5 and B ahead of A.
    classes.sort(function (a, b) {
      var am = /^(\d+)/.exec(a);
      var bm = /^(\d+)/.exec(b);
      if (am && bm && am[1] !== bm[1]) return Number(am[1]) - Number(bm[1]);
      if (am && !bm) return -1;
      if (!am && bm) return 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return classes;
  }

  function renderClassOptions() {
    var select = $('records-class');
    var classes = classesInIssues();
    // All classes is the right opening view: a class picked for him would hide
    // every other record on a screen he expects to be complete.
    if (state.klass === null || (state.klass !== 'all' && classes.indexOf(state.klass) === -1)) {
      state.klass = 'all';
    }
    var mark = classes.join(',') + '|' + state.klass;
    if (select.dataset.drawn === mark) return;
    select.dataset.drawn = mark;
    select.innerHTML = '';

    var all = document.createElement('option');
    all.value = 'all';
    all.textContent = 'All classes';
    select.appendChild(all);

    classes.forEach(function (key) {
      var option = document.createElement('option');
      option.value = key;
      option.textContent = key;
      select.appendChild(option);
    });
    select.value = state.klass;
  }

  function renderYearOptions() {
    var select = $('records-year');
    var years = yearsInIssues();
    if (state.year === null || (state.year !== 'all' && years.indexOf(state.year) === -1)) {
      state.year = years.length ? years[0] : 'all';
    }
    var mark = years.join(',') + '|' + state.year;
    if (select.dataset.drawn === mark) return;
    select.dataset.drawn = mark;
    select.innerHTML = '';

    var all = document.createElement('option');
    all.value = 'all';
    all.textContent = 'All years';
    select.appendChild(all);

    years.forEach(function (year) {
      var option = document.createElement('option');
      option.value = year;
      option.textContent = year;
      select.appendChild(option);
    });
    select.value = state.year;
  }

  function renderIssues() {
    var today = global.Library.todayISO();
    renderYearOptions();
    renderClassOptions();
    var mark = fingerprint({
      issues: state.issues, filter: state.filter, year: state.year, klass: state.klass, today: today
    });
    if (mark === lastDrawn.issues) return;
    lastDrawn.issues = mark;

    var body = $('records-table').querySelector('tbody');
    var box = scrollBox(body);
    var scroll = box ? box.scrollTop : 0;
    var pageTop = pageScroll();
    body.innerHTML = '';

    // One academic year at a time, or all of them, then one class inside that.
    // The two narrow together: 2025 and 8 B shows that class in that year.
    var inYear = state.issues.filter(function (issue) {
      return state.year === 'all' || issueYear(issue) === state.year;
    });

    var inClass = inYear.filter(function (issue) {
      return state.klass === 'all' || issueClassKey(issue) === state.klass;
    });

    var rows = inClass.filter(function (issue) {
      if (state.filter === 'all') return true;
      return issue.status === state.filter;
    });

    // The counts follow both pickers, so the overdue number always belongs to
    // the records actually on screen.
    var out = inClass.filter(function (i) { return i.status === 'out'; }).length;
    var overdue = inClass.filter(function (i) { return i.status === 'overdue'; }).length;
    var returned = inClass.filter(function (i) { return i.status === 'returned'; }).length;
    var summary = out + ' out, ' + overdue + ' overdue, ' + returned + ' returned \u00b7 ' +
      (state.year === 'all' ? 'all years' : state.year) + ' \u00b7 ' +
      (state.klass === 'all' ? 'all classes' : state.klass);
    $('records-summary').textContent = summary;

    var empty = $('records-empty');
    show(empty, rows.length === 0);
    empty.textContent = state.issues.length === 0
      ? 'Nothing issued yet. Issue a book from the Issue tab.'
      : 'Nothing matches that in ' + (state.year === 'all' ? 'any year' : state.year) +
        (state.klass === 'all' ? '' : ' for ' + state.klass) + '.';

    rows.forEach(function (issue) {
      var tr = document.createElement('tr');

      var student = cell('Student');
      student.textContent = issue.studentName;

      var klass = cell('Class', 'nowrap');
      klass.textContent = issue.studentClass + ' \u00b7 ' + issue.studentSection;

      var book = cell('Book');
      var titleSpan = document.createElement('span');
      titleSpan.className = 'title';
      titleSpan.textContent = issue.bookTitle;
      var codeSpan = document.createElement('span');
      codeSpan.className = 'code';
      codeSpan.textContent = ' ' + issue.bookCode;
      book.appendChild(titleSpan);
      book.appendChild(codeSpan);

      // The shelf is on the issue record so the book can be put back without
      // looking it up again.
      var shelf = cell('Shelf', 'nowrap shelf-cell');
      shelf.textContent = textOf(issue.bookShelf) || '\u2014';

      var issued = cell('Issued', 'nowrap muted');
      issued.textContent = formatDate(issue.issueDate);

      var due = cell('Deadline', 'nowrap');
      due.textContent = formatDate(issue.dueDate);

      var status = cell('Status');
      var tag = document.createElement('span');
      tag.className = 'tag ' + issue.status;
      if (issue.status === 'overdue') {
        var late = daysBetween(issue.dueDate, today);
        tag.textContent = late === 1 ? 'Overdue 1 day' : 'Overdue ' + late + ' days';
      } else if (issue.status === 'out') {
        tag.textContent = 'Out';
      } else {
        tag.textContent = 'Returned ' + formatDate(issue.returnedAt);
      }
      status.appendChild(tag);

      var actions = cell('', 'cell-action');
      if (issue.status !== 'returned') {
        var back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn-link';
        back.textContent = 'Take back';
        back.addEventListener('click', function () {
          store.returnIssue(issue.id).then(function () {
            return Promise.all([refreshIssues(), refreshBooks()]);
          }).catch(function (err) {
            message($('issue-msg'), errorText(err));
          });
        });
        actions.appendChild(back);
      }

      tr.appendChild(student);
      tr.appendChild(klass);
      tr.appendChild(book);
      tr.appendChild(shelf);
      tr.appendChild(issued);
      tr.appendChild(due);
      tr.appendChild(status);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
    if (box) box.scrollTop = scroll;
    setPageScroll(pageTop);
  }

  function refreshIssues() {
    return store.listIssues().then(function (issues) {
      state.issues = issues;
      renderIssues();
      refreshRecovered();
    }).catch(function (err) {
      refreshFailed(err);
    });
  }

  /* ---------- the spreadsheets ---------- */

  function statusWord(status) {
    if (status === 'returned') return 'Returned';
    if (status === 'overdue') return 'Overdue';
    return 'Out';
  }

  function saveWorkbook(name, sheets, node) {
    var bytes;
    try {
      bytes = global.Xlsx.build(sheets);
    } catch (err) {
      message(node, 'The spreadsheet could not be made: ' + errorText(err));
      return;
    }

    if (store.isDesktop && global.desktop && global.desktop.saveFile) {
      global.desktop.saveFile(name, bytes).then(function (reply) {
        if (!reply || !reply.ok) {
          message(node, (reply && reply.error) || 'The spreadsheet could not be saved.');
          return;
        }
        if (!reply.data || reply.data.canceled) return;
        message(node, 'Saved as ' + reply.data.filePath, true);
      }, function () {
        message(node, 'The spreadsheet could not be saved.');
      });
      return;
    }

    // The browser copy has no save dialog, so hand the file to the browser.
    var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    global.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    message(node, name + ' downloaded.', true);
  }

  /*
   * Every book, with everything the school records about it, and a second sheet
   * of every issue. This is the staff copy: it carries the price and the shop.
   */
  function exportBooks() {
    var books = state.books.map(function (book) {
      return [
        book.code, book.title, book.author, book.category, book.shelf,
        book.boughtOn || '',
        typeof book.cost === 'number' ? book.cost : '',
        book.supplier, book.copies, book.onLoan, book.available
      ];
    });
    var issues = state.issues.map(function (issue) {
      return [
        issue.studentName, issue.studentClass, issue.studentSection,
        issue.bookCode, issue.bookTitle, issue.bookShelf || '',
        issue.issueDate, issue.dueDate, issue.returnedAt || '', statusWord(issue.status)
      ];
    });

    saveWorkbook('School-library-books-' + global.Library.todayISO() + '.xlsx', [
      {
        name: 'Books',
        widths: [10, 40, 24, 16, 10, 13, 12, 26, 8, 7, 10],
        rows: [['Book ID', 'Title', 'Author', 'Type', 'Shelf', 'Purchased on',
          'Cost to school (Rs)', 'Bought from', 'Copies', 'Out', 'On the shelf']].concat(books)
      },
      {
        name: 'Issued',
        widths: [24, 8, 9, 10, 40, 10, 12, 12, 12, 10],
        rows: [['Student', 'Class', 'Section', 'Book ID', 'Book', 'Shelf',
          'Issued', 'Deadline', 'Returned', 'Status']].concat(issues)
      }
    ], $('book-msg'));
  }

  /*
   * The same download from the student catalogue, with only what that page
   * shows: no price, no shop, no ids.
   */
  function exportCatalogue() {
    var rows = state.cat.books.map(function (book) {
      var out = book.out.map(function (entry) {
        var where = [entry.studentClass, entry.studentSection].filter(Boolean).join(' ');
        return entry.studentName + (where ? ' (' + where + ')' : '') + ' due ' + entry.dueDate +
          (entry.overdue ? ' - overdue' : '');
      }).join('; ');
      return [book.code, book.title, book.author, book.category, book.shelf,
        book.copies, book.available, out];
    });

    saveWorkbook('School-library-catalogue-' + global.Library.todayISO() + '.xlsx', [
      {
        name: 'Catalogue',
        widths: [10, 40, 24, 16, 10, 8, 12, 60],
        rows: [['Book ID', 'Title', 'Author', 'Type', 'Shelf', 'Copies',
          'On the shelf', 'Out with']].concat(rows)
      }
    ], $('cat-msg'));
  }

  function onExportBooks() {
    message($('book-msg'), '');
    refreshBooks().then(refreshIssues).then(exportBooks);
  }

  function onExportCatalogue() {
    message($('cat-msg'), '');
    loadCatalogue().then(exportCatalogue);
  }

  /* ---------- the student catalogue ---------- */

  /*
   * A catalogue to look a book up in, with no way to change anything: no form,
   * no button that saves, and the list itself is built in the main process from
   * a copy that never carried the price the school paid or the shop it came
   * from.
   */
  function loadCatalogue() {
    return store.catalogue().then(function (data) {
      state.cat.books = (data && data.books) || [];
      renderCatalogue();
    }).catch(function (err) {
      message($('cat-msg'), errorText(err));
    });
  }

  function catalogueTypes() {
    var seen = {};
    var list = [];
    state.cat.books.forEach(function (book) {
      var type = textOf(book.category);
      if (!type || seen[type]) return;
      seen[type] = true;
      list.push(type);
    });
    list.sort(function (a, b) {
      var byOrder = typeOrder(a) - typeOrder(b);
      return byOrder !== 0 ? byOrder : a.localeCompare(b);
    });
    return list;
  }

  function renderCatalogueFilters(types) {
    var box = $('cat-filters');
    var mark = fingerprint(types) + '|' + state.cat.type;
    if (box.dataset.drawn === mark) return;
    box.dataset.drawn = mark;
    box.innerHTML = '';
    if (types.length < 2) return;

    var all = document.createElement('button');
    all.type = 'button';
    all.className = 'chip';
    all.textContent = 'All';
    all.setAttribute('aria-pressed', state.cat.type === 'all' ? 'true' : 'false');
    all.addEventListener('click', function () {
      state.cat.type = 'all';
      renderCatalogue();
    });
    box.appendChild(all);

    types.forEach(function (type) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = type;
      chip.setAttribute('aria-pressed', state.cat.type === type ? 'true' : 'false');
      chip.addEventListener('click', function () {
        state.cat.type = type;
        renderCatalogue();
      });
      box.appendChild(chip);
    });
  }

  function matchesTerm(book, term) {
    if (!term) return true;
    // "shelf" is in the haystack so a student can type "shelf c" and get the
    // C shelf, which is how someone standing at the shelf would look for it.
    var hay = [book.title, book.author, 'shelf ' + book.shelf, book.code, book.category]
      .join(' ').toLowerCase();
    return hay.indexOf(term) > -1;
  }

  function renderCatalogue() {
    var types = catalogueTypes();
    renderCatalogueFilters(types);

    var term = state.cat.term.trim().toLowerCase();
    var rows = state.cat.books.filter(function (book) {
      if (state.cat.type !== 'all' && textOf(book.category) !== state.cat.type) return false;
      if (state.cat.availableOnly && book.available === 0) return false;
      return matchesTerm(book, term);
    });

    var onShelf = state.cat.books.reduce(function (n, b) { return n + b.available; }, 0);
    $('cat-summary').textContent = rows.length === state.cat.books.length
      ? state.cat.books.length + (state.cat.books.length === 1 ? ' title' : ' titles') +
        ' \u00b7 ' + onShelf + ' on the shelf'
      : 'Showing ' + rows.length + ' of ' + state.cat.books.length + ' titles';

    var mark = fingerprint(rows);
    if (mark === lastDrawn.catalogue) return;
    lastDrawn.catalogue = mark;

    var list = $('cat-list');
    list.innerHTML = '';
    var empty = $('cat-empty');
    show(empty, rows.length === 0);
    empty.textContent = state.cat.books.length === 0
      ? 'No books have been added to the library yet.'
      : 'No book matches that.';

    rows.forEach(function (book) {
      var li = document.createElement('li');
      li.className = 'cat-card';

      var head = document.createElement('div');
      head.className = 'cat-head';
      var title = document.createElement('h3');
      title.className = 'cat-title';
      title.textContent = book.title;
      head.appendChild(title);
      if (textOf(book.category)) {
        var typeTag = document.createElement('span');
        typeTag.className = 'tag type' + (book.category === 'Study material' ? ' study' : '');
        typeTag.textContent = book.category;
        head.appendChild(typeTag);
      }

      var by = document.createElement('p');
      by.className = 'cat-by';
      by.textContent = book.author;

      var facts = document.createElement('p');
      facts.className = 'cat-facts';
      var shelf = document.createElement('span');
      shelf.className = 'cat-shelf';
      shelf.textContent = textOf(book.shelf) ? 'Shelf ' + book.shelf : 'Shelf not noted';
      facts.appendChild(shelf);

      var code = document.createElement('span');
      code.className = 'cat-code';
      code.textContent = book.code;
      facts.appendChild(code);

      var avail = document.createElement('span');
      avail.className = 'cat-avail' + (book.available === 0 ? ' none' : '');
      avail.textContent = book.available === 0
        ? (book.copies === 1 ? 'The only copy is issued' : 'All ' + book.copies + ' copies are issued')
        : book.available + ' of ' + book.copies + ' on the shelf';
      facts.appendChild(avail);

      li.appendChild(head);
      li.appendChild(by);
      li.appendChild(facts);

      if (book.out && book.out.length) {
        var outList = document.createElement('ul');
        outList.className = 'cat-out';
        book.out.forEach(function (entry) {
          var item = document.createElement('li');
          var who = entry.studentName;
          var where = [entry.studentClass, entry.studentSection].filter(Boolean).join(' \u00b7 ');
          item.textContent = 'With ' + who + (where ? ' (' + where + ')' : '') +
            ' \u00b7 due ' + formatDate(entry.dueDate);
          if (entry.overdue) {
            var late = document.createElement('span');
            late.className = 'tag overdue';
            late.textContent = 'Overdue';
            item.appendChild(document.createTextNode(' '));
            item.appendChild(late);
          }
          outList.appendChild(item);
        });
        li.appendChild(outList);
      }

      list.appendChild(li);
    });
  }

  function onCatSearch() {
    state.cat.term = $('cat-search').value;
    renderCatalogue();
  }

  // Student mode is the only thing on screen there, so it re-reads on its own:
  // another PC may have issued or returned something since.
  global.setInterval(function () {
    if (!document.body.classList.contains('student')) return;
    if (document.visibilityState !== 'visible') return;
    loadCatalogue();
  }, 15000);

  function onCatAvailable() {
    state.cat.availableOnly = $('cat-available').checked;
    renderCatalogue();
  }

  /* ---------- access gate ---------- */

  /*
   * Two modes, and they are not the same thing:
   *
   * Shared database: the password is checked by the server (the Supabase
   * function) and never appears in this file. Nothing in the page grants
   * access; a wrong password simply fails at the server.
   *
   * Browser storage: there is no server to ask, so this screen lock is only
   * that, a lock on the screen. The two strings below are visible to anyone
   * who reads this file. It is here because that is what was asked for, and
   * because the records it guards live only in that browser anyway.
   */
  var LOCAL_ACCESS = { user: 'BPS', pass: 'LIB2026' };
  var GATE_KEY = 'school.library.demo.gate';

  function gateIsOpen() {
    if (store.isRemote) return store.hasSession();
    try {
      return global.sessionStorage.getItem(GATE_KEY) === 'open';
    } catch (e) {
      return false;
    }
  }

  /*
   * Three ways the window can look:
   *
   *   booting  the first screen: Teacher or Student, nothing else
   *   locked   the staff password, after Teacher was chosen
   *   student  the catalogue, read-only, no password
   *   (none)   the staff app, after the password was accepted
   */
  function showBoot() {
    document.body.className = 'booting';
    show($('boot'), true);
    $('gate').setAttribute('hidden', '');
    message($('gate-msg'), '');
  }

  function showGate() {
    document.body.className = 'locked';
    show($('boot'), false);
    $('gate').removeAttribute('hidden');
    $('gate-user').value = '';
    $('gate-pass').value = '';
    message($('gate-msg'), '');
    $('gate-user').focus();
  }

  function enterStudentMode() {
    document.body.className = 'student';
    show($('boot'), false);
    $('gate').setAttribute('hidden', '');
    show($('panel-books'), false);
    show($('panel-issue'), false);
    show($('panel-records'), false);
    show($('panel-students'), true);
    show($('teacher-from-student'), true);
    show($('choose-folder'), false);
    show($('sign-out'), false);
    $('foot-note').textContent =
      'School library catalogue. Looking up only: nothing here can be changed.';
    $('foot-build').textContent = '';
    message($('cat-msg'), '');
    loadCatalogue();
    $('cat-search').focus();
  }

  function unlock() {
    if (!store.isRemote) {
      try {
        global.sessionStorage.setItem(GATE_KEY, 'open');
      } catch (e) { /* private mode: the gate asks again next time */ }
    }
    document.body.className = '';
    show($('boot'), false);
    $('gate').setAttribute('hidden', '');
    show($('teacher-from-student'), false);
    show($('sign-out'), true);
  }

  function onSubmitGate(event) {
    event.preventDefault();
    var user = $('gate-user').value.trim();
    var pass = $('gate-pass').value;
    var button = $('gate-form').querySelector('button[type="submit"]');
    var attempt;

    button.disabled = true;

    if (store.isRemote || store.isDesktop) {
      // The server, or the app's own main process, decides. A wrong password
      // comes back as an error, never as a comparison in this file.
      attempt = store.signIn(user, pass);
    } else if (user.toUpperCase() === LOCAL_ACCESS.user && pass === LOCAL_ACCESS.pass) {
      attempt = Promise.resolve({ local: true });
    } else {
      attempt = Promise.reject(new Error('That username and password do not match.'));
    }

    attempt.then(function () {
      message($('gate-msg'), '');
      unlock();
      start();
    }).catch(function (err) {
      message($('gate-msg'), errorText(err));
      $('gate-pass').value = '';
      $('gate-pass').focus();
    }).then(function () {
      button.disabled = false;
    });
  }

  function signOut() {
    var done = function () {
      try {
        global.sessionStorage.removeItem(GATE_KEY);
      } catch (e) { /* nothing to clear */ }
      global.location.reload();
    };
    // Wait for the app to actually close the session before reloading, so the
    // records are locked the moment the screen comes back.
    var pending = store.signOut();
    if (pending && pending.then) pending.then(done, done);
    else done();
  }

  function boot() {
    $('boot-teacher').addEventListener('click', showGate);
    $('boot-student').addEventListener('click', enterStudentMode);
    $('gate-back').addEventListener('click', showBoot);
    $('teacher-from-student').addEventListener('click', showGate);
    $('gate-form').addEventListener('submit', onSubmitGate);
    $('sign-out').addEventListener('click', signOut);
    $('cat-search').addEventListener('input', onCatSearch);
    $('cat-available').addEventListener('change', onCatAvailable);
    $('books-export').addEventListener('click', onExportBooks);
    $('cat-export').addEventListener('click', onExportCatalogue);
    if (gateIsOpen()) {
      unlock();
      start();
    } else {
      showBoot();
    }
  }

  /* ---------- start ---------- */

  var started = false;

  function start() {
    if (started) return;
    started = true;

    el = {
      bookForm: $('book-form'),
      issueForm: $('issue-form')
    };

    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        selectTab(this.getAttribute('data-tab'));
      });
    }

    el.bookForm.addEventListener('submit', onSubmitBook);
    el.issueForm.addEventListener('submit', onSubmitIssue);
    $('book-type').addEventListener('change', onTypeChange);
    $('book-cancel').addEventListener('click', function () {
      resetBookForm();
      message($('book-msg'), '');
      $('book-title').focus();
    });

    var search = $('book-search');
    search.addEventListener('input', onSearchInput);
    search.addEventListener('keydown', onSearchKey);
    search.addEventListener('focus', function () {
      if (search.value && !state.selectedBook) renderOptions(search.value);
    });
    $('book-clear').addEventListener('click', function () {
      clearSelection();
      search.focus();
    });

    document.addEventListener('click', function (event) {
      if (!event.target.closest('.book-field')) closeOptions();
    });

    var chips = document.querySelectorAll('.chip[data-filter]');
    for (var c = 0; c < chips.length; c++) {
      chips[c].addEventListener('click', function () {
        state.filter = this.getAttribute('data-filter');
        for (var k = 0; k < chips.length; k++) {
          chips[k].setAttribute('aria-pressed', chips[k] === this ? 'true' : 'false');
        }
        renderIssues();
      });
    }

    $('records-year').addEventListener('change', function () {
      state.year = this.value;
      renderIssues();
    });

    $('records-class').addEventListener('change', function () {
      state.klass = this.value;
      renderIssues();
    });

    setDates();
    $('issue-date').addEventListener('change', function () {
      if (!this.value) return;
      var due = $('due-date');
      if (!due.value || due.value < this.value) {
        due.value = global.Library.addDaysISO(this.value, 14);
      }
    });

    // Where the records actually live, said plainly in the footer.
    if (store.isRemote) {
      $('foot-note').textContent =
        'School library records. Shared database: changes appear on the other PCs within a few seconds.';
    }

    if (store.isDesktop) {
      showDataFile();
      showBuild();
      var choose = $('choose-folder');
      if (choose) {
        choose.removeAttribute('hidden');
        choose.addEventListener('click', function () {
          store.adapter.chooseFolder().then(function (reply) {
            if (!reply || reply.canceled) return;
            selectTab('books');
            showDataFile();
            if (reply.outcome === 'adopted') {
              message($('book-msg'), 'Now using the records already in that folder: ' + reply.books +
                ' books and ' + reply.issues + ' issue records.', true);
            } else if (reply.outcome === 'replaced-unreadable') {
              message($('book-msg'), 'That folder had a records file that could not be read. It was kept aside ' +
                'as a separate file, and this library was copied into the folder.', true);
            } else {
              message($('book-msg'), 'Records moved to that folder. Every PC pointed at it will see them.', true);
            }
            return Promise.all([refreshBooks(), refreshIssues()]);
          }).catch(function (err) {
            message($('book-msg'), errorText(err));
          });
        });
      }
    }

    selectTab('books');
    refreshBooks().then(refreshIssues);

    if (store.isDesktop) {
      // The records file may be on a shared folder, so another PC can change it
      // while this window is open. Re-read it every few seconds so both PCs
      // show the same library without anyone pressing anything.
      // Both tables are re-read even while a book is picked: the list of
      // matches only redraws when someone types, so the form is not disturbed,
      // and a stale "available" count is how a librarian ends up promising a
      // book that another PC has just issued.
      global.setInterval(function () {
        if (document.visibilityState !== 'visible') return;
        refreshBooks();
        refreshIssues();
        if (!$('panel-students').hidden) loadCatalogue();
      }, 5000);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
          refreshBooks();
          refreshIssues();
        }
      });
    }

    if (store.isRemote) {
      // Light polling, only while the tab is in front, so a book added on one
      // PC shows up on the others without anyone reloading.
      global.setInterval(function () {
        if (document.visibilityState !== 'visible') return;
        refreshBooks();
        refreshIssues();
      }, 15000);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
          refreshBooks();
          refreshIssues();
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
