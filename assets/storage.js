/*
 * Storage layer for the library records app.
 *
 * Every screen talks to `LibraryStore` and nothing else. Where the data is
 * kept is decided here by which adapter is passed in:
 *
 *   LocalAdapter     this browser's storage. The default, works with nothing set up.
 *   FunctionAdapter  the school's shared database, reached through the Supabase
 *                    Edge Function in supabase/functions/library. The browser
 *                    never touches the tables: the function holds the secret
 *                    key and checks the staff password on the server.
 *
 * Everything is async on purpose, so the local adapter and the shared one look
 * the same to the screens.
 */
(function (global) {
  'use strict';

  var DB_KEY = 'school.library.demo.v1';
  var SESSION_KEY = 'school.library.demo.session';

  /*
   * Shared database settings. Empty means "use this browser only".
   *
   * To switch the school onto the shared database, fill in `url` (the project
   * URL) and `functionName`, deploy the function as supabase/README.md
   * describes, and publish. There is no password here on purpose: the staff
   * password is checked by the function, so it never appears in this file.
   *
   * `anonKey` is the publishable key. It is public by design and it is only
   * used to get past Supabase's gateway to the function; the tables themselves
   * are closed to it.
   */
  var REMOTE = {
    url: '',
    functionName: 'library',
    anonKey: ''
  };

  /* ---------- small helpers ---------- */

  function uid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function pad(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  // Dates are plain 'YYYY-MM-DD' strings in local time. String compare is
  // enough to order them, and it cannot drift across timezones the way a
  // Date object does.
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
  }

  function addDaysISO(iso, days) {
    var parts = iso.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + Number(days));
    return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2);
  }

  function findBook(state, id) {
    for (var i = 0; i < state.books.length; i++) {
      if (state.books[i].id === id) return state.books[i];
    }
    throw fail('That book is no longer in the list.');
  }

  function clean(value) {
    return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  }

  function fail(message) {
    var err = new Error(message);
    err.userMessage = message;
    return err;
  }

  /* ---------- browser storage adapter ---------- */

  function LocalAdapter() {
    this.key = DB_KEY;
    this.kind = 'browser';
    this.assignsCodes = false;   // the app hands out BK- numbers itself
  }

  LocalAdapter.prototype.empty = function () {
    return { books: [], issues: [], seq: 0 };
  };

  LocalAdapter.prototype.read = function () {
    var raw;
    try {
      raw = global.localStorage.getItem(this.key);
    } catch (e) {
      throw fail('This browser is blocking local storage, so nothing can be saved.');
    }
    if (!raw) return this.empty();
    try {
      var parsed = JSON.parse(raw);
      return {
        books: Array.isArray(parsed.books) ? parsed.books : [],
        issues: Array.isArray(parsed.issues) ? parsed.issues : [],
        seq: typeof parsed.seq === 'number' ? parsed.seq : 0
      };
    } catch (e) {
      return this.empty();
    }
  };

  LocalAdapter.prototype.write = function (state) {
    try {
      global.localStorage.setItem(this.key, JSON.stringify(state));
    } catch (e) {
      throw fail('Could not save: this browser refused the write (storage may be full).');
    }
  };

  LocalAdapter.prototype.load = function () {
    return Promise.resolve(this.read());
  };

  LocalAdapter.prototype.save = function (state) {
    this.write(state);
    return Promise.resolve(state);
  };

  /* ---------- desktop app adapter ---------- */

  /*
   * In the installed app the records live in a file, and the main process owns
   * that file: it checks the password, applies every change and writes the
   * result. This adapter is the window's only way in. When the file sits on a
   * shared folder, several PCs read and write the same records, and the main
   * process takes a lock around each change so they cannot overwrite each other.
   */
  function DesktopAdapter() {
    this.kind = 'desktop';
    this.assignsCodes = true;      // the main process hands out BK- numbers
    this._signedIn = false;
  }

  DesktopAdapter.prototype.ready = function () {
    return !!(global.desktop && global.desktop.isDesktop);
  };

  DesktopAdapter.prototype._call = function (name, a, b) {
    var api = global.desktop;
    return api[name](a, b).then(function (reply) {
      if (reply && reply.ok) return reply.data;
      var err = fail((reply && reply.error) || 'Something went wrong.');
      if (/sign in first/i.test(err.userMessage)) err.needsSignIn = true;
      throw err;
    }, function () {
      throw fail('The app could not reach its own records. Try restarting it.');
    });
  };

  DesktopAdapter.prototype.login = function (username, password) {
    var self = this;
    return this._call('signIn', username, password).then(function (data) {
      self._signedIn = true;
      return data;
    });
  };

  DesktopAdapter.prototype.hasSession = function () {
    return this._signedIn;
  };

  DesktopAdapter.prototype.clearSession = function () {
    this._signedIn = false;
    return this._call('signOut');
  };

  DesktopAdapter.prototype.load = function () {
    return this._call('state');
  };

  // Every change is one call, and the answer is the whole new state.
  DesktopAdapter.prototype.mutate = function (op) {
    return this._call('mutate', op);
  };

  DesktopAdapter.prototype.info = function () {
    return this._call('info');
  };

  // The student catalogue: read-only, and it works before sign-in because the
  // main process builds it and strips the price and supplier out itself.
  DesktopAdapter.prototype.catalogue = function () {
    return this._call('catalogue');
  };

  DesktopAdapter.prototype.chooseFolder = function () {
    return this._call('chooseFolder');
  };

  /* ---------- shared database adapter ---------- */

  /*
   * Talks to the Edge Function, which is the only thing with access to the
   * tables. `load` returns the same { books, issues } document the browser
   * adapter returns; `save` compares that document with the one it last read
   * and sends only what changed, so two PCs adding books at the same time do
   * not overwrite each other.
   */
  function FunctionAdapter(config) {
    this.config = config || REMOTE;
    this.url = String(this.config.url || '').replace(/\/+$/, '');
    this.functionName = this.config.functionName || 'library';
    this.anonKey = this.config.anonKey || '';
    this.kind = 'shared';
    this.assignsCodes = true;    // the database hands out BK- numbers
    this._snapshot = null;
    this._token = null;
  }

  FunctionAdapter.prototype.ready = function () {
    return !!(this.url && this.anonKey);
  };

  FunctionAdapter.prototype.endpoint = function () {
    return this.url + '/functions/v1/' + this.functionName;
  };

  FunctionAdapter.prototype.session = function () {
    if (this._token) return this._token;
    try {
      this._token = global.sessionStorage.getItem(SESSION_KEY) || null;
    } catch (e) {
      this._token = null;
    }
    return this._token;
  };

  FunctionAdapter.prototype.hasSession = function () {
    return !!this.session();
  };

  FunctionAdapter.prototype.clearSession = function () {
    this._token = null;
    try {
      global.sessionStorage.removeItem(SESSION_KEY);
    } catch (e) { /* nothing to clear */ }
  };

  FunctionAdapter.prototype.login = function (username, password) {
    var self = this;
    return this._call('/login', {
      method: 'POST',
      body: JSON.stringify({ username: username, password: password }),
      skipSession: true
    }).then(function (body) {
      if (!body || !body.token) throw fail('The library server did not return a session.');
      self._token = body.token;
      try {
        global.sessionStorage.setItem(SESSION_KEY, body.token);
      } catch (e) { /* private mode: the session lasts for this page only */ }
      return { expiresAt: body.expiresAt };
    });
  };

  FunctionAdapter.prototype._call = function (path, options) {
    var self = this;
    var opts = options || {};
    var headers = {
      apikey: this.anonKey,
      Authorization: 'Bearer ' + this.anonKey,
      'Content-Type': 'application/json'
    };
    if (!opts.skipSession) {
      var token = this.session();
      if (!token) return Promise.reject(fail('Sign in first.'));
      headers['x-session'] = token;
    }
    return global.fetch(this.endpoint() + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body
    }).then(function (response) {
      return response.text().then(function (text) {
        var body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch (e) {
          body = null;
        }
        if (response.ok) return body;
        var message = (body && body.error) || 'The library server refused the request (' + response.status + ').';
        if (response.status === 401 && !opts.skipSession) {
          self.clearSession();
          var expired = fail(message);
          expired.needsSignIn = true;
          throw expired;
        }
        throw fail(message);
      });
    }, function () {
      throw fail('Could not reach the library server. Check the internet connection.');
    });
  };

  function bookFromRow(row) {
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      author: row.author,
      copies: row.copies,
      addedAt: row.created_at || null
    };
  }

  function issueFromRow(row) {
    return {
      id: row.id,
      bookId: row.book_id,
      studentName: row.student_name,
      studentClass: row.student_class,
      studentSection: row.student_section,
      issueDate: row.issue_date,
      dueDate: row.due_date,
      returnedAt: row.returned_on || null,
      createdAt: row.created_at || null
    };
  }

  FunctionAdapter.prototype.load = function () {
    var self = this;
    return this._call('/state').then(function (body) {
      var state = {
        books: ((body && body.books) || []).map(bookFromRow),
        issues: ((body && body.issues) || []).map(issueFromRow),
        seq: 0
      };
      self._snapshot = snapshot(state);
      return state;
    });
  };

  function snapshot(state) {
    var books = {}, issues = {};
    state.books.forEach(function (b) {
      books[b.id] = { id: b.id };
    });
    state.issues.forEach(function (i) {
      issues[i.id] = { id: i.id, returnedAt: i.returnedAt || null };
    });
    return { books: books, issues: issues };
  }

  FunctionAdapter.prototype.save = function (state) {
    var self = this;
    var before = this._snapshot || { books: {}, issues: {} };
    var work = [];

    state.books.forEach(function (book) {
      if (!before.books[book.id]) {
        work.push(self._call('/books', {
          method: 'POST',
          body: JSON.stringify({ id: book.id, title: book.title, author: book.author, copies: book.copies })
        }));
      }
    });

    Object.keys(before.books).forEach(function (id) {
      var still = state.books.filter(function (b) { return b.id === id; })[0];
      if (!still) {
        work.push(self._call('/books/' + id, { method: 'DELETE' }));
      }
    });

    state.issues.forEach(function (issue) {
      if (!before.issues[issue.id]) {
        work.push(self._call('/issues', {
          method: 'POST',
          body: JSON.stringify({
            bookId: issue.bookId,
            studentName: issue.studentName,
            studentClass: issue.studentClass,
            studentSection: issue.studentSection,
            issueDate: issue.issueDate,
            dueDate: issue.dueDate
          })
        }));
      } else if ((before.issues[issue.id].returnedAt || null) !== (issue.returnedAt || null)) {
        work.push(self._call('/issues/' + issue.id + '/return', { method: 'POST' }));
      }
    });

    if (!work.length) return Promise.resolve(state);

    return Promise.all(work).then(function () {
      return self.load();
    });
  };

  /* ---------- what a book record must contain ---------- */

  /*
   * The same three rules the main process enforces, for the two modes that have
   * no main process (the browser copy and the old shared database). The type
   * and the shelf are required: a book with no shelf number cannot be found on
   * the shelf, and a book with no type cannot be browsed by type.
   */
  var MAX_COST = 1000000;

  function readCost(value) {
    var text = clean(value).replace(/[\u20b9,\s]/g, '');
    if (!text) return null;
    var amount = Number(text);
    if (!isFinite(amount)) throw fail('Enter the cost as a number, for example 250.');
    if (amount < 0) throw fail('The cost cannot be less than zero.');
    if (amount > MAX_COST) throw fail('That cost looks too high. Check the amount.');
    return Math.round(amount * 100) / 100;
  }

  function readDay(value) {
    var text = clean(value);
    if (!text) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw fail('Enter the date it was bought as a date.');
    var parts = text.split('-');
    var when = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
    if (when.getUTCFullYear() !== Number(parts[0]) || when.getUTCMonth() !== Number(parts[1]) - 1 ||
        when.getUTCDate() !== Number(parts[2])) {
      throw fail('That is not a real date.');
    }
    if (text > todayISO()) throw fail('The date it was bought cannot be in the future.');
    return text;
  }

  function readDetails(input) {
    var category = clean(input.category);
    var shelf = clean(input.shelf);
    var supplier = clean(input.supplier);
    if (category.length > 40) throw fail('The type is too long. Keep it to 40 characters or fewer.');
    if (shelf.length > 40) throw fail('The shelf number is too long. Keep it to 40 characters or fewer.');
    if (supplier.length > 120) throw fail('Where it was bought is too long. Keep it to 120 characters or fewer.');
    if (!category) throw fail('Choose the type of book.');
    if (!shelf) throw fail('Enter the shelf number where the book is kept.');
    return {
      category: category,
      shelf: shelf,
      cost: readCost(input.cost),
      supplier: supplier,
      boughtOn: readDay(input.boughtOn)
    };
  }

  /*
   * The read-only view a student sees, built here for the modes that have no
   * main process to build it. It carries no price, no supplier and no id.
   */
  function buildCatalogue(state) {
    var today = todayISO();
    var books = state.books.slice().sort(function (a, b) {
      var byTitle = clean(a.title).toLowerCase().localeCompare(clean(b.title).toLowerCase());
      return byTitle !== 0 ? byTitle : String(a.code).localeCompare(String(b.code));
    });
    return {
      today: today,
      books: books.map(function (book) {
        var out = state.issues.filter(function (i) {
          return i.bookId === book.id && !i.returnedAt;
        }).sort(function (a, b) {
          return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0;
        }).map(function (i) {
          return {
            studentName: i.studentName,
            studentClass: i.studentClass,
            studentSection: i.studentSection,
            dueDate: i.dueDate,
            overdue: i.dueDate < today
          };
        });
        return {
          code: book.code,
          title: book.title,
          author: book.author,
          category: clean(book.category),
          shelf: clean(book.shelf),
          copies: book.copies,
          available: Math.max(0, book.copies - out.length),
          out: out
        };
      })
    };
  }

  /* ---------- store ---------- */

  function LibraryStore(adapter) {
    this.adapter = adapter;
    this._queue = Promise.resolve();
    this.isRemote = adapter.kind === 'shared';
    this.isDesktop = adapter.kind === 'desktop';
  }

  // One change, applied by the main process, which answers with the new state.
  LibraryStore.prototype._desktopMutate = function (op) {
    var self = this;
    var run = this._queue.then(function () {
      return self.adapter.mutate(op).then(function (reply) {
        self._lastState = reply.state;
        return reply.result;
      });
    });
    this._queue = run.then(function () {}, function () {});
    return run;
  };

  LibraryStore.prototype.hasSession = function () {
    if (this.isDesktop) return this.adapter.hasSession();
    return !this.isRemote || (this.adapter.hasSession && this.adapter.hasSession());
  };

  LibraryStore.prototype.signIn = function (username, password) {
    if (this.isDesktop || this.isRemote) return this.adapter.login(username, password);
    return Promise.resolve({ local: true });
  };

  LibraryStore.prototype.signOut = function () {
    if (this.adapter.clearSession) this.adapter.clearSession();
  };

  // Mutations run one at a time so two fast clicks cannot read the same state
  // and then overwrite each other.
  LibraryStore.prototype._mutate = function (work) {
    var self = this;
    var run = this._queue.then(function () {
      return self.adapter.load().then(function (state) {
        var result = work(state);
        return self.adapter.save(state).then(function () {
          return result;
        });
      });
    });
    this._queue = run.then(function () {}, function () {});
    return run;
  };

  // The student catalogue. In the installed app the main process builds it, so
  // the price and the supplier never cross into the window at all.
  LibraryStore.prototype.catalogue = function () {
    if (this.isDesktop && this.adapter.catalogue) return this.adapter.catalogue();
    return this.load().then(function (state) { return buildCatalogue(state); });
  };

  LibraryStore.prototype.load = function () {
    var self = this;
    return this._queue.then(function () { return self.adapter.load(); });
  };

  LibraryStore.prototype.activeIssueCount = function (state, bookId) {
    var n = 0;
    for (var i = 0; i < state.issues.length; i++) {
      var issue = state.issues[i];
      if (issue.bookId === bookId && !issue.returnedAt) n++;
    }
    return n;
  };

  // Books with how many copies are on the shelf right now.
  LibraryStore.prototype.listBooks = function () {
    var self = this;
    return this.load().then(function (state) {
      return state.books
        .slice()
        .sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); })
        .map(function (book) {
          var out = self.activeIssueCount(state, book.id);
          return {
            id: book.id,
            code: book.code,
            title: book.title,
            author: book.author,
            category: clean(book.category),
            shelf: clean(book.shelf),
            cost: typeof book.cost === 'number' ? book.cost : null,
            supplier: clean(book.supplier),
            boughtOn: clean(book.boughtOn),
            copies: book.copies,
            onLoan: out,
            available: Math.max(0, book.copies - out),
            addedAt: book.addedAt
          };
        });
    });
  };

  // Another copy arrives, or one is written off. Same rules in both modes.
  LibraryStore.prototype.addCopies = function (id, count) {
    var n = Math.floor(Number(count == null ? 1 : count));
    if (this.isDesktop) return this._desktopMutate({ type: 'addCopies', id: id, count: n });
    return this._mutate(function (state) {
      var book = findBook(state, id);
      if (!isFinite(n) || n < 1) throw fail('Add at least one copy.');
      if (book.copies + n > 999) throw fail('A book cannot have more than 999 copies.');
      book.copies += n;
      return { id: book.id, copies: book.copies };
    });
  };

  LibraryStore.prototype.removeCopy = function (id) {
    if (this.isDesktop) return this._desktopMutate({ type: 'removeCopy', id: id });
    var self = this;
    return this._mutate(function (state) {
      var book = findBook(state, id);
      if (book.copies <= 1) {
        throw fail('This is the only copy of ' + book.title + '. Remove the book from the list instead.');
      }
      if (book.copies - 1 < self.activeIssueCount(state, id)) {
        throw fail('All ' + book.copies + ' copies of ' + book.title + ' are out with students, so a copy cannot be ' +
          'taken off the count yet.');
      }
      book.copies -= 1;
      return { id: book.id, copies: book.copies };
    });
  };

  LibraryStore.prototype.addBook = function (input) {
    if (this.isDesktop) {
      return this._desktopMutate({
        type: 'addBook',
        title: input.title,
        author: input.author,
        copies: input.copies,
        category: input.category,
        shelf: input.shelf,
        cost: input.cost,
        supplier: input.supplier,
        boughtOn: input.boughtOn
      });
    }
    var self = this;
    var title = clean(input.title);
    var author = clean(input.author);
    var copies = Math.floor(Number(input.copies));
    var details;

    if (!title) return Promise.reject(fail('Enter the book title.'));
    if (!author) return Promise.reject(fail('Enter the author.'));
    if (!isFinite(copies) || copies < 1) return Promise.reject(fail('Copies must be 1 or more.'));
    try {
      details = readDetails(input);
    } catch (err) {
      return Promise.reject(err);
    }

    return this._mutate(function (state) {
      var same = state.books.filter(function (b) {
        return clean(b.title).toLowerCase() === title.toLowerCase() &&
               clean(b.author).toLowerCase() === author.toLowerCase();
      })[0];
      if (same) throw fail('That book is already saved as ' + same.code + '. Add copies to it instead.');

      var book = {
        id: uid(),
        code: null,
        title: title,
        author: author,
        category: details.category,
        shelf: details.shelf,
        cost: details.cost,
        supplier: details.supplier,
        boughtOn: details.boughtOn,
        copies: copies,
        addedAt: new Date().toISOString()
      };
      if (!self.adapter.assignsCodes) {
        state.seq = (state.seq || 0) + 1;
        book.code = 'BK-' + pad(state.seq, 4);
      }
      state.books.push(book);
      return { id: book.id, code: book.code, title: book.title };
    }).then(function (saved) {
      if (!self.adapter.assignsCodes || saved.code) return saved;
      // The database handed out the book number; read it back.
      return self.load().then(function (state) {
        var found = state.books.filter(function (b) { return b.id === saved.id; })[0];
        return { id: saved.id, code: found ? found.code : '', title: saved.title };
      });
    });
  };

  /*
   * Fix a book after it is saved: a shelf number typed wrong, the bill that
   * turned up later, a book filed as a story that is really study material.
   * The copy count is not part of this; it has its own buttons and its own
   * rules.
   */
  LibraryStore.prototype.updateBook = function (id, input) {
    if (this.isDesktop) {
      return this._desktopMutate({
        type: 'updateBook',
        id: id,
        title: input.title,
        author: input.author,
        category: input.category,
        shelf: input.shelf,
        cost: input.cost,
        supplier: input.supplier,
        boughtOn: input.boughtOn
      });
    }
    var title = clean(input.title);
    var author = clean(input.author);
    var details;
    if (!title) return Promise.reject(fail('Enter the book title.'));
    if (!author) return Promise.reject(fail('Enter the author.'));
    try {
      details = readDetails(input);
    } catch (err) {
      return Promise.reject(err);
    }
    return this._mutate(function (state) {
      var book = findBook(state, id);
      var clash = state.books.filter(function (b) {
        return b.id !== book.id &&
          clean(b.title).toLowerCase() === title.toLowerCase() &&
          clean(b.author).toLowerCase() === author.toLowerCase();
      })[0];
      if (clash) throw fail('That book is already saved as ' + clash.code + '.');
      book.title = title;
      book.author = author;
      book.category = details.category;
      book.shelf = details.shelf;
      book.cost = details.cost;
      book.supplier = details.supplier;
      book.boughtOn = details.boughtOn;
      book.updatedAt = new Date().toISOString();
      return { id: book.id, code: book.code, title: book.title };
    });
  };

  LibraryStore.prototype.removeBook = function (bookId) {
    if (this.isDesktop) return this._desktopMutate({ type: 'removeBook', id: bookId });
    var self = this;
    return this._mutate(function (state) {
      var index = -1;
      for (var i = 0; i < state.books.length; i++) {
        if (state.books[i].id === bookId) { index = i; break; }
      }
      if (index === -1) throw fail('That book is no longer in the list.');
      if (self.activeIssueCount(state, bookId) > 0) {
        throw fail('This book is still out with a student. Take it back before removing it.');
      }
      var history = state.issues.filter(function (i) { return i.bookId === bookId; });
      if (history.length) {
        throw fail('This book has issue records against it, so it stays in the list.');
      }
      state.books.splice(index, 1);
      return { removed: true };
    });
  };

  // Search the saved books for the issue form. Title matches come first, then
  // author and book ID matches, so the obvious pick is always at the top.
  LibraryStore.prototype.searchBooks = function (term) {
    var q = clean(term).toLowerCase();
    return this.listBooks().then(function (books) {
      if (!q) return books.slice(0, 8);
      var scored = [];
      books.forEach(function (book) {
        var title = String(book.title).toLowerCase();
        var author = String(book.author).toLowerCase();
        var code = String(book.code).toLowerCase();
        var score = -1;
        if (title === q) score = 0;
        else if (title.indexOf(q) === 0) score = 1;
        else if (title.indexOf(q) > -1) score = 2;
        else if (author.indexOf(q) === 0) score = 3;
        else if (author.indexOf(q) > -1) score = 4;
        else if (code.indexOf(q) > -1) score = 5;
        if (score > -1) scored.push({ score: score, book: book });
      });
      scored.sort(function (a, b) {
        if (a.score !== b.score) return a.score - b.score;
        return String(a.book.title).localeCompare(String(b.book.title));
      });
      return scored.slice(0, 8).map(function (row) { return row.book; });
    });
  };

  LibraryStore.prototype.listIssues = function () {
    return this.load().then(function (state) {
      var today = todayISO();
      return state.issues
        .slice()
        .sort(function (a, b) {
          if (a.issueDate !== b.issueDate) return a.issueDate < b.issueDate ? 1 : -1;
          return String(a.createdAt || '') < String(b.createdAt || '') ? 1 : -1;
        })
        .map(function (issue) {
          var status;
          if (issue.returnedAt) status = 'returned';
          else if (issue.dueDate < today) status = 'overdue';
          else status = 'out';
          var book = state.books.filter(function (b) { return b.id === issue.bookId; })[0];
          return {
            id: issue.id,
            bookId: issue.bookId,
            bookCode: (book && book.code) || issue.bookCode || '',
            bookTitle: (book && book.title) || issue.bookTitle || 'Unknown book',
            bookShelf: clean(book && book.shelf),
            studentName: issue.studentName,
            studentClass: issue.studentClass,
            studentSection: issue.studentSection,
            issueDate: issue.issueDate,
            dueDate: issue.dueDate,
            returnedAt: issue.returnedAt || null,
            status: status
          };
        });
    });
  };

  LibraryStore.prototype.issueBook = function (input) {
    if (this.isDesktop) {
      return this._desktopMutate({
        type: 'issueBook',
        bookId: input.bookId,
        studentName: input.studentName,
        studentClass: input.studentClass,
        studentSection: input.studentSection,
        issueDate: input.issueDate,
        dueDate: input.dueDate
      });
    }
    var self = this;
    var studentName = clean(input.studentName);
    var studentClass = clean(input.studentClass);
    var studentSection = clean(input.studentSection);
    var issueDate = clean(input.issueDate);
    var dueDate = clean(input.dueDate);

    if (!input.bookId) return Promise.reject(fail('Pick the book from the list.'));
    if (!studentName) return Promise.reject(fail('Enter the student name.'));
    if (!studentClass) return Promise.reject(fail('Enter the class.'));
    if (!studentSection) return Promise.reject(fail('Enter the section.'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return Promise.reject(fail('Enter the issue date.'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return Promise.reject(fail('Enter the return deadline.'));
    if (dueDate < issueDate) return Promise.reject(fail('The return deadline cannot be before the issue date.'));

    return this._mutate(function (state) {
      var book = state.books.filter(function (b) { return b.id === input.bookId; })[0];
      if (!book) throw fail('That book is no longer in the list.');
      var out = self.activeIssueCount(state, book.id);
      if (out >= book.copies) {
        throw fail(book.copies === 1
          ? 'The only copy of ' + book.title + ' is already out.'
          : 'All ' + book.copies + ' copies of ' + book.title + ' are already out.');
      }
      var issue = {
        id: uid(),
        bookId: book.id,
        bookCode: book.code,
        bookTitle: book.title,
        studentName: studentName,
        studentClass: studentClass,
        studentSection: studentSection,
        issueDate: issueDate,
        dueDate: dueDate,
        returnedAt: null,
        createdAt: new Date().toISOString()
      };
      state.issues.push(issue);
      return { id: issue.id, bookTitle: book.title, dueDate: dueDate };
    });
  };

  LibraryStore.prototype.returnIssue = function (issueId) {
    if (this.isDesktop) return this._desktopMutate({ type: 'returnIssue', id: issueId });
    return this._mutate(function (state) {
      var issue = state.issues.filter(function (i) { return i.id === issueId; })[0];
      if (!issue) throw fail('That record is no longer there.');
      if (issue.returnedAt) return { already: true };
      issue.returnedAt = todayISO();
      return { returned: true };
    });
  };

  /* ---------- wiring ---------- */

  // The one line that decides where records live: a configured function is
  // used when its settings are filled in, otherwise this browser.
  function createLibraryStore() {
    var desktop = new DesktopAdapter();
    if (desktop.ready()) return new LibraryStore(desktop);
    var shared = new FunctionAdapter(REMOTE);
    if (shared.ready()) return new LibraryStore(shared);
    return new LibraryStore(new LocalAdapter());
  }

  global.Library = {
    createStore: createLibraryStore,
    LibraryStore: LibraryStore,
    LocalAdapter: LocalAdapter,
    FunctionAdapter: FunctionAdapter,
    DesktopAdapter: DesktopAdapter,
    remoteConfig: REMOTE,
    todayISO: todayISO,
    addDaysISO: addDaysISO
  };
})(window);
