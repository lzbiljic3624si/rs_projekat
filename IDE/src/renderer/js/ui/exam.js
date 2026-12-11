(function () {
  'use strict';
  const VK = window.RCode;
  const { el, $, toast } = VK;
  const AUTOSAVE_MS = 60_000;
  const GITHUB_SAVE_DELAY_MS = 10_000;
  const statusNames = { PREUZET: 'U radu', PREDAT: 'Predat', OCENJEN: 'Ocenjen' };

  function field(label, node) {
    return el('label', { class: 'exam-field' }, [el('span', { text: label }), node]);
  }

  function select(items, label, selected, caption) {
    return el('select', {}, [
      el('option', { value: '', text: caption || 'Izaberite' }),
      ...items.map((item) => el('option', { value: item.id, text: label(item), selected: item.id === selected })),
    ]);
  }

  function relative(root, file) {
    if (!root || !file) return null;
    const parts = file.replace(/\\/g, '/').split('/');
    const base = root.replace(/\\/g, '/').split('/');
    return parts.length > base.length && VK.samePath(root, parts.slice(0, base.length).join('/'))
      ? parts.slice(base.length).join('/') : null;
  }

  const studentName = (student) => [student.ime, student.prezime, student.brIndeksa].filter(Boolean).join(' ');
  const termName = (term) => [term.datum, term.vremePocetka?.slice(0, 5), term.ucionica?.naziv].filter(Boolean).join(' · ');

  VK.ExamView = class ExamView {
    constructor({ api, documents, editor, explorer, layout, monaco, run: runner }) {
      Object.assign(this, { api, documents, editor, explorer, layout, monaco, runner });
      this.host = $('exam-panel');
      this.body = $('exam-body');
      this.feedback = $('exam-feedback');
      this.timer = $('exam-clock');
      this.choice = {};
      this.filters = {};
      this.examRoots = new Set();
      this.readOnlyRoots = new Set();
      this.decorations = editor.createDecorationsCollection();
      this.identity = {};
      api.examIdentity().then((identity) => {
        this.identity = identity;
        const email = this.body.querySelector('input[type=email]');
        if (email && !email.value) email.value = identity.email;
      }).catch(() => {});
      const activate = () => {
        const doc = this.documents.active;
        this.editor.updateOptions({ readOnly: this.isReadOnly(doc?.path) });
        this.markLines();
        this.updateCommentTarget();
      };
      for (const event of ['activated', 'renamed']) documents.on(event, activate);
      const localSave = VK.debounce(() => {
        if (!this.finalRequested) this.flushProject().catch((error) => this.message(VK.errorMessage(error), true));
      }, 350);
      const saveToGithub = VK.debounce(() => this.autosave(), GITHUB_SAVE_DELAY_MS);
      const mark = VK.debounce(() => this.markLines(), 120);
      documents.on('changed', (doc) => {
        if (relative(this.work?.directory, doc.path)) {
          localSave();
          saveToGithub();
        }
        if (doc === documents.active) mark();
      });
      editor.onDidChangeCursorPosition(() => this.updateCommentTarget());
      $('exam-close').addEventListener('click', () => this.toggle(false));
      setInterval(() => this.tick(), 1000);
      setInterval(() => this.autosave(), AUTOSAVE_MS);
      this.render();
    }

    toggle(visible = this.host.hidden) {
      this.host.hidden = !visible;
      $('act-exam').setAttribute('aria-expanded', String(visible));
      if (visible) $('exam-title').focus();
      else $('act-exam').focus();
    }

    get(route) { return this.api.examRequest('GET', route); }
    post(route, data) { return this.api.examRequest('POST', route, data); }

    message(text, error = false) {
      this.feedback.textContent = text;
      this.feedback.classList.toggle('exam-error', error);
      if (this.host.hidden && error) toast(text, 'error');
    }

    async run(action, { quiet = false } = {}) {
      if (this.busy) return;
      this.busy = true;
      if (!quiet) this.message('Obrada je u toku…');
      if (!quiet) this.body.inert = true;
      try {
        await action();
        if (this.feedback.textContent === 'Obrada je u toku…') this.message('');
      } catch (error) {
        this.message(VK.errorMessage(error), true);
      } finally {
        this.body.inert = false;
        this.busy = false;
      }
    }

    autosave() {
      if (this.work && !this.finalRequested && this.remaining(this.work.krajTerminaMono) > 0) {
        this.run(() => this.sync(false), { quiet: true });
      }
    }

    button(label, action, primary = false) {
      return el('button', {
        type: 'button', class: primary ? 'exam-button exam-primary' : 'exam-button',
        text: label, onclick: () => this.run(action),
      });
    }

    loginForm() {
      const email = el('input', { type: 'email', required: true, autocomplete: 'username', value: this.identity.email || '' });
      const password = el('input', { type: 'password', required: true, autocomplete: 'current-password' });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          const value = password.value;
          password.value = '';
          await this.signIn(email.value.trim(), value);
        });
      } }, [
        field('E-pošta', email),
        field('Lozinka', password),
        el('button', { type: 'submit', class: 'exam-button exam-primary', text: 'Prijavi se' }),
      ]);
    }

    async signIn(email, password) {
      this.account = await this.api.examLogin(email, password);
      this.render();
      await this.loadHome();
      this.render();
    }

    async loadHome() {
      const teacher = this.account.uloga === 'PROFESOR';
      if (!teacher) {
        this.profile = await this.get('/studenti/me');
        this.render();
      }
      const [subjects, periods, data] = await Promise.all([
        this.get(teacher ? '/predaje-predmet/moji' : '/predmet/all'),
        this.get('/rokovi'),
        teacher
          ? Promise.all([this.get('/ucionice'), this.get('/studenti')])
          : Promise.all([this.get('/prijave/moje'), this.get('/rad/moj')]),
      ]);
      this.periods = periods;
      this.subjects = teacher ? subjects.map(({ predmet }) => predmet) : subjects;
      if (teacher) {
        [this.rooms, this.students] = data;
      } else {
        const [registrations, works] = data;
        this.works = works;
        if (!this.choice.predmetId && registrations.length) {
          const { termin } = registrations[0].grupa;
          this.choice = { predmetId: termin.predmet.id, rokId: termin.rok.id, terminId: termin.id };
        }
        await this.loadSchedule();
      }
    }

    async loadSchedule() {
      const { predmetId, rokId, terminId } = this.choice;
      this.terms = predmetId && rokId ? await this.get('/termini?predmetId=' + predmetId + '&rokId=' + rokId) : [];
      this.groups = terminId ? await this.get('/grupe?terminId=' + terminId) : [];
    }

    schedule() {
      const controls = [
        ['Predmet', 'predmetId', this.subjects || [], (s) => s.naziv],
        ['Ispitni rok', 'rokId', this.periods || [], (s) => s.naziv + ' · ' + s.skolskaGodina],
        ['Termin', 'terminId', this.terms || [], termName],
        ['Grupa', 'grupaId', this.groups || [], (s) => s.naziv],
      ];
      return el('div', { class: 'exam-grid' }, controls.map(([label, key, items, name], index) => {
        const input = select(items, name, this.choice[key], key === 'grupaId' ? 'Izaberite grupu' : undefined);
        input.disabled = Boolean(this.work);
        input.addEventListener('change', () => this.run(async () => {
          this.choice[key] = Number(input.value) || undefined;
          for (const [, child] of controls.slice(index + 1)) {
            if (child !== 'rokId') delete this.choice[child];
          }
          this.roster = null;
          this.results = null;
          this.render();
          await this.loadSchedule();
          this.render();
        }));
        return field(label, input);
      }));
    }

    render() {
      const who = $('exam-account');
      if (!this.account) {
        who.textContent = '';
        this.body.replaceChildren(this.loginForm());
        return;
      }
      who.textContent = this.account.email;
      const teacher = this.account.uloga === 'PROFESOR';
      this.body.replaceChildren(
        el('div', { class: 'exam-actions' }, [
          this.button('Osveži podatke', async () => { await this.loadHome(); this.render(); }),
          this.button('Odjavi se', () => this.logout()),
        ]),
        ...(teacher ? [] : [this.section('Podaci za polaganje', [this.studentFields(), this.schedule()])]),
        ...(!teacher && this.work ? [this.activeWork()] : []),
        ...(teacher ? [this.schedule()] : []),
        ...(teacher ? this.teacherTools() : this.studentTools()),
        ...(this.review ? [this.reviewSection()] : []),
      );
    }

    async logout() {
      await this.flushProject();
      const withinExam = (file) => [...this.examRoots].some((root) => relative(root, file));
      const tabs = this.documents.docs.filter((doc) => withinExam(doc.path));
      if (tabs.some((doc) => this.documents.isDirty(doc))) {
        throw new Error('Sa?uvajte izmene pre odjave.');
      }
      await this.api.examLogout();
      for (const doc of tabs) this.documents.close(doc);
      const root = this.explorer.root?.path;
      if ([...this.examRoots].some((directory) => VK.samePath(directory, root)) || withinExam(root)) {
        await VK.commands.execute('file.openExamples');
      }
      this.examRoots.clear();
      this.readOnlyRoots.clear();
      this.account = null;
      this.work = null;
      this.review = null;
      this.profile = null;
      this.works = [];
      this.choice = {};
      this.filters = {};
      this.subjects = this.periods = this.terms = this.groups = this.roster = this.results = null;
      this.editor.updateOptions({ readOnly: false });
      this.tick();
      this.markLines();
      this.render();
    }

    section(title, content) {
      return el('section', { class: 'exam-section' }, [el('h3', { text: title }), ...content]);
    }

    studentFields() {
      const { ime, prezime, brIndeksa, godUpisa } = this.profile || {};
      return el('div', { class: 'exam-grid' }, [
        field('Ime', el('input', { value: ime, readonly: true })),
        field('Prezime', el('input', { value: prezime, readonly: true })),
        field('Broj indeksa', el('input', { value: brIndeksa?.split('/')[0], readonly: true })),
        field('Godina upisa', el('input', { value: godUpisa, readonly: true })),
      ]);
    }

    studentTools() {
      const group = this.choice.grupaId;
      const submitted = (this.works || []).filter((work) => work.status !== 'PREUZET');
      const pending = (this.works || []).some((work) => work.status === 'PREUZET' && work.zadatak.grupa.id === group);
      const buttons = this.work ? null : !group
        ? el('p', { class: 'exam-detail', text: 'Izaberite termin i grupu za polaganje.' })
        : submitted.some((work) => work.zadatak.grupa.id === group)
          ? el('p', { class: 'exam-detail', text: 'Rad za ovu grupu je predat.' })
          : this.button(pending ? 'Nastavi ispit' : 'Započni ispit', () => this.openTask(), true);
      return [
        buttons,
        this.section('Moje predaje', submitted.length
          ? submitted.map((rad) => this.workRow(rad))
          : [el('p', { class: 'exam-detail', text: 'Još nema predatih radova.' })]),
      ];
    }

    activeWork() {
      const local = el('p', { class: 'exam-detail', text: this.work.syncLabel || 'Izmene se automatski čuvaju na GitHub-u.' });
      this.syncLabel = local;
      return this.section(this.work.rad.zadatak.naziv, [
        local,
        el('div', { class: 'exam-actions' }, [
          this.button('Pošalji radnu kopiju', () => this.sync(false)),
          el('button', { type: 'button', class: 'exam-button exam-primary', text: 'Predaj rad', onclick: () => {
            if (this.finalRequested || !window.confirm('Predati trenutnu verziju rada? Predaja je konačna.')) return;
            this.finalRequested = true;
            this.tick();
          } }),
        ]),
        this.button('Otvori kopiju sa servera', async () => {
          if (!window.confirm('Trenutni lokalni fajlovi ostaju u zasebnom folderu. Otvoriti kopiju sa servera?')) return;
          await this.openTask(true);
        }),
      ]);
    }

    async openTask(serverCopy = false) {
      const group = this.choice.grupaId;
      const active = this.work;
      if (serverCopy) {
        if (this.isReadOnly(active.directory)) return;
        await this.flushProject();
        await this.useProject(active.rad.zadatak.id, true);
        return;
      }
      await this.post('/prijave/grupa/' + group);
      const works = await this.get('/rad/moj');
      const resumed = works.find((work) => work.status === 'PREUZET' && work.zadatak.grupa.id === group);
      const task = resumed?.zadatak || await this.get('/zadaci/grupa/' + group);
      if (!task?.id) throw new Error('Za ovu grupu još nije objavljen zadatak.');
      await this.useProject(task.id, false);
    }

    async useProject(taskId, serverCopy) {
      const work = await this.api.examPrepare(taskId, serverCopy);
      if (this.work && this.work.directory !== work.directory) this.readOnlyRoots.add(this.work.directory);
      const now = performance.now();
      work.krajTerminaMono = now + work.preostaloTermina;
      work.krajPredajeMono = now + work.preostaloPredaje;
      this.work = work;
      this.finalRequested = false;
      this.review = null;
      await this.openFolder(work.directory, work.rad.zadatak.naziv);
      this.render();
      this.tick();
      this.message('Ispit je započet.');
    }

    isReadOnly(file) {
      if (this.work && (file === this.work.directory || relative(this.work.directory, file))) {
        return this.finalRequested || this.remaining(this.work.krajTerminaMono) <= 0;
      }
      return [...this.readOnlyRoots].some((root) => Boolean(relative(root, file)));
    }

    async openFolder(directory, name) {
      this.examRoots.add(directory);
      await this.explorer.setRoot(directory, name);
      const findJava = async (dir) => {
        const entries = await this.api.readDirectory(dir);
        for (const entry of entries) {
          if (entry.type === 'file' && entry.name.endsWith('.java')) return entry.path;
        }
        for (const entry of entries) {
          if (entry.type === 'directory') {
            const match = await findJava(entry.path);
            if (match) return match;
          }
        }
        return null;
      };
      if (!relative(directory, this.documents.active?.path)) {
        const java = await findJava(directory);
        if (java) await this.documents.open(java);
      }
      this.layout.toggleSidebar(true);
      this.editor.updateOptions({ readOnly: this.isReadOnly(this.documents.active?.path) });
      this.markLines();
    }

    async flushProject() {
      const work = this.work;
      if (!work) return;
      const flush = (this.flushing || Promise.resolve()).catch(() => {}).then(async () => {
        for (const doc of [...this.documents.docs]) {
          if (relative(work.directory, doc.path) && this.documents.isDirty(doc)) await this.documents.save(doc, { silent: true });
        }
      });
      this.flushing = flush;
      try {
        await flush;
      } finally {
        if (this.flushing === flush) this.flushing = null;
      }
    }

    async sync(final, poIsteku = false) {
      if (!this.work) return;
      await this.flushProject();
      if (final && this.documents.docs.some((doc) => relative(this.work.directory, doc.path) && this.documents.isDirty(doc))) {
        throw new Error('Kod se još menja. Sačuvajte fajlove pa ponovite predaju.');
      }
      try {
        const result = await this.api.examSync(final, poIsteku);
        if (final) {
          this.works = [...(this.works || []).filter((item) => item.id !== result.rad.id), result.rad];
          this.readOnlyRoots.add(this.work.directory);
          this.work = null;
          this.finalRequested = false;
          this.tick();
          this.render();
          if (result.matches === false) {
            this.message('Na serveru je zaključana druga verzija. Poslednje izmene su sačuvane lokalno.', true);
          } else if (result.matches === null) {
            this.message('Rad je zaključan na serveru. Podudaranje sa lokalnim fajlovima nije potvrđeno.', true);
          } else {
            this.message('Rad je uspešno predat.');
            toast('Rad je uspešno predat.', 'success');
          }
        } else if (!result.unchanged) {
          this.work.syncLabel = 'Radna kopija sačuvana na GitHub-u u ' + new Date().toLocaleTimeString('sr-Latn-RS') + '.';
          this.syncLabel.textContent = this.work.syncLabel;
          this.message('');
        }
      } catch (error) {
        if (this.work) {
          this.work.syncLabel = 'Slanje nije potvrđeno. Lokalni fajlovi su sačuvani.';
          this.syncLabel.textContent = this.work.syncLabel;
        }
        throw error;
      }
    }

    remaining(deadline) {
      return deadline - performance.now();
    }

    tick() {
      this.timer.hidden = !this.work;
      if (!this.work) return;
      const examMs = this.remaining(this.work.krajTerminaMono);
      if (examMs <= 0 || this.finalRequested) {
        if (relative(this.work.directory, this.runner?.runDoc?.path)) this.runner.stop();
        this.editor.updateOptions({ readOnly: this.isReadOnly(this.documents.active?.path) });
        const auto = examMs <= 0 && (this.work.nextFinalAttempt === undefined ||
          (this.remaining(this.work.krajPredajeMono) > 0 && performance.now() >= this.work.nextFinalAttempt));
        if (!this.busy && (this.finalRequested || auto)) {
          const poIsteku = !this.finalRequested;
          this.finalRequested = true;
          this.work.nextFinalAttempt = performance.now() + GITHUB_SAVE_DELAY_MS;
          this.run(async () => {
            try {
              await this.sync(true, poIsteku);
            } finally {
              this.finalRequested = false;
              this.editor.updateOptions({ readOnly: this.isReadOnly(this.documents.active?.path) });
            }
          });
        }
      }
      const n = Math.max(0, Math.ceil(examMs / 1000));
      const format = (value) => String(value).padStart(2, '0');
      const clock = [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60].map(format).join(':');
      this.timer.textContent = this.finalRequested ? 'Slanje konačnog rada…'
        : n === 0 ? 'Ispit završen · 00:00:00' : 'Do kraja ispita ' + clock;
      this.timer.classList.toggle('exam-urgent', examMs <= 300_000);
    }

    teacherTools() {
      const { grupaId, predmetId } = this.choice;
      const roster = this.section('Zadatak i spisak studenata', grupaId ? [
        this.publishForm(grupaId),
        this.rosterForm(grupaId),
        this.button('Prikaži spisak', () => this.loadRoster(grupaId)),
        this.roster && el('ul', { class: 'exam-list' }, this.roster.length
          ? this.roster.map(({ student }) => el('li', { text: studentName(student) + ' · ' + student.email }))
          : [el('li', { text: 'Spisak je prazan.' })]),
      ] : [el('p', { class: 'exam-detail', text: 'Izaberite termin i grupu za objavu i unos spiska.' })]);
      const results = this.section('Rešenja', predmetId ? [
        el('div', { class: 'exam-grid' }, [
          this.filter('Učionica', 'ucionicaId', this.rooms || [], (room) => room.naziv),
          this.filter('Student', 'studentId', this.students || [], studentName),
        ]),
        el('div', { class: 'exam-actions' }, [
          this.button('Prikaži rešenja', async () => {
            this.results = (await this.get('/rad/predmet/' + predmetId + '?' + new URLSearchParams(this.solutionFilters())))
              .filter((result) => result.status !== 'PREUZET');
            this.render();
          }),
          this.button('Preuzmi ZIP', async () => {
            if (await this.api.examDownload(predmetId, this.solutionFilters())) this.message('ZIP arhiva je sačuvana.');
          }),
        ]),
        ...(this.results?.map((rad) => this.workRow(rad)) || []),
        this.results?.length === 0 && el('p', { class: 'exam-detail', text: 'Nema predatih ili ocenjenih radova za izabrane filtere.' }),
      ] : [el('p', { class: 'exam-detail', text: 'Izaberite predmet za pregled i preuzimanje rešenja.' })]);
      return [roster, results];
    }

    solutionFilters() {
      const { rokId, terminId, grupaId } = this.choice;
      return Object.fromEntries(Object.entries({ rokId, terminId, grupaId, ...this.filters }).filter(([, value]) => value));
    }

    filter(label, key, items, name) {
      const input = select(items, name, this.filters[key], 'Svi');
      input.addEventListener('change', () => {
        this.filters[key] = Number(input.value) || undefined;
        this.results = null;
        this.render();
      });
      return field(label, input);
    }

    publishForm(grupaId) {
      const input = el('input', { required: true, maxlength: 140 });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          const result = await this.api.examPublish(input.value.trim(), grupaId);
          if (result) this.message('Zadatak je objavljen: ' + result.naziv);
        });
      } }, [field('Naziv zadatka', input), el('button', { class: 'exam-button', type: 'submit', text: 'Izaberi folder i objavi' })]);
    }

    rosterForm(grupaId) {
      const input = el('textarea', { rows: 3, required: true, placeholder: 'Jedna adresa po redu' });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          this.roster = await this.post('/prijave/grupa/' + grupaId + '/spisak', {
            emailovi: [...new Set(input.value.trim().split(/[\s,;]+/).filter(Boolean))],
          });
          this.render();
          this.message('Spisak je sačuvan.');
        });
      } }, [field('E-pošta studenata', input), el('button', { class: 'exam-button', type: 'submit', text: 'Dodaj na spisak' })]);
    }

    async loadRoster(grupaId) {
      this.roster = await this.get('/prijave/grupa/' + grupaId);
      this.render();
    }

    workRow(rad) {
      const teacher = this.account.uloga === 'PROFESOR';
      return el('div', { class: 'exam-row' }, [
        el('span', {}, [
          el('strong', { text: teacher ? studentName(rad.student) : rad.zadatak.naziv }),
          el('small', { text: statusNames[rad.status] + (rad.poeni == null ? '' : ' · ' + rad.poeni + ' poena') }),
        ]),
        this.button('Otvori', () => this.openReview(rad)),
      ]);
    }

    async openReview(rad) {
      const [fresh, comments, directory] = await Promise.all([
        this.get('/rad/' + rad.id),
        this.get('/komentar/rad/' + rad.id),
        this.api.examReview(rad.id),
      ]);
      this.review = { rad: fresh, comments, directory };
      this.readOnlyRoots.add(directory);
      await this.openFolder(directory, fresh.zadatak.naziv + ' · ' + studentName(fresh.student));
      this.render();
    }

    reviewSection() {
      const { rad, comments, directory } = this.review;
      const teacher = this.account.uloga === 'PROFESOR';
      return this.section('Pregled rada', [
        el('p', { class: 'exam-detail', text: studentName(rad.student) + ' · ' + (rad.poeni == null ? 'Bez ocene' : rad.poeni + ' poena') }),
        ...comments.map((comment) => el('div', { class: 'exam-comment' }, [
          this.button(comment.putanjaFajla + ':' + comment.brojLinije, async () => {
            await this.documents.open(VK.joinPath(directory, comment.putanjaFajla));
            this.editor.setPosition({ lineNumber: comment.brojLinije, column: 1 });
            this.editor.revealLineInCenter(comment.brojLinije);
            this.editor.focus();
          }),
          el('p', { text: comment.komentar }),
        ])),
        !comments.length && el('p', { class: 'exam-detail', text: 'Još nema komentara.' }),
        teacher && this.commentForm(rad.id),
        teacher && this.scoreForm(rad),
      ]);
    }

    commentForm(radId) {
      const target = el('p', { class: 'exam-detail' });
      this.commentTarget = target;
      this.updateCommentTarget();
      const content = el('textarea', { rows: 3, required: true, maxlength: 2000 });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          const file = relative(this.review.directory, this.documents.active?.path);
          const line = this.editor.getPosition()?.lineNumber;
          if (!file || !line) throw new Error('Kliknite na red koda koji želite da komentarišete.');
          const comment = await this.post('/komentar/rad/' + radId, {
            komentar: content.value.trim(), putanjaFajla: file, brojLinije: line,
          });
          this.review.comments.push(comment);
          this.markLines();
          this.render();
          this.message('Komentar je sačuvan.');
        });
      } }, [
        target,
        field('Komentar nastavnika', content),
        el('button', { type: 'submit', class: 'exam-button', text: 'Dodaj komentar' }),
      ]);
    }

    updateCommentTarget() {
      if (!this.review || !this.commentTarget) return;
      const file = relative(this.review.directory, this.documents.active?.path);
      const line = this.editor.getPosition()?.lineNumber;
      this.commentTarget.textContent = file && line
        ? file + ' · red ' + line : 'Otvorite fajl i kliknite na red koda za komentar.';
    }

    scoreForm(rad) {
      const input = el('input', { type: 'number', min: 0, step: 'any', required: true, value: rad.poeni });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          const body = { poeni: Number(input.value) };
          const result = rad.status === 'OCENJEN'
            ? await this.api.examRequest('PUT', '/rad/edit/' + rad.id, body)
            : await this.post('/rad/' + rad.id + '/oceni', body);
          this.review.rad = result;
          this.results = this.results?.map((entry) => entry.id === result.id ? result : entry);
          this.render();
          this.message('Poeni su sačuvani.');
        });
      } }, [field('Dodeljeni poeni', input), el('button', { type: 'submit', class: 'exam-button', text: 'Sačuvaj poene' })]);
    }

    markLines() {
      const doc = this.documents.active;
      if (!doc) {
        this.decorations.clear();
        return;
      }
      const decorations = [];
      const decorate = (line, className) => {
        if (line < 1 || line > doc.model.getLineCount()) return;
        decorations.push({
          range: new this.monaco.Range(line, 1, line, 1),
          options: { isWholeLine: true, className },
        });
      };
      if (this.documents.isJava(doc)) {
        const result = window.JavaLinter.lintJava(doc.model.getValue(), { fileName: doc.name });
        for (const diagnostic of result.diagnostics) {
          if (diagnostic.ruleId === 'style/todo') decorate(diagnostic.startLineNumber, 'exam-todo-line');
        }
      } else if (relative(this.work?.directory || this.review?.directory, doc.path)) {
        for (const match of doc.model.findMatches('(?:^|\\s)(?://|#|/\\*|\\*|<!--|--)\\s*TODO\\b', false, true, false, null, false)) {
          decorate(match.range.startLineNumber, 'exam-todo-line');
        }
      }
      const file = relative(this.review?.directory, doc.path);
      for (const comment of this.review?.comments || []) {
        if (comment.putanjaFajla === file) decorate(comment.brojLinije, 'exam-comment-line');
      }
      this.decorations.set(decorations);
    }
  };
})();
