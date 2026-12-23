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
  const studentCriteria = [
    ['Smer', 'smer', (student) => student.smer, 20],
    ['Broj indeksa', 'brojIndeksa', (student) => student.brIndeksa?.split('/')[0], 6],
    ['Godina upisa', 'godinaUpisa', (student) => student.godUpisa, 4],
  ];
  const periodName = ({ naziv, vrsta, skolskaGodina }) => {
    const label = vrsta === 'KOLOKVIJUM' && !/^kolokvijum\b/i.test(naziv) ? 'Kolokvijum ' + naziv : naziv;
    const year = Number.isInteger(skolskaGodina)
      ? `${skolskaGodina}/${String((skolskaGodina + 1) % 100).padStart(2, '0')}` : skolskaGodina;
    return [label, year].filter(Boolean).join(' · ');
  };
  const termName = (term) => [term.vrsta === 'KOLOKVIJUM' ? 'Kolokvijum' : 'Ispit', term.datum,
    term.vremePocetka?.slice(0, 5), term.ucionica?.naziv].filter(Boolean).join(' · ');
  const groupName = (group) => [group.naziv, termName(group.termin)].filter(Boolean).join(' · ');
  // Rok je aktivan samo ako su mu uneta oba datuma. Prvi je onaj koji je poslednji počeo.
  const activePeriods = (periods) => {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Belgrade' });
    return periods
      .filter(({ datumPocetka, datumKraja }) => datumPocetka && datumKraja && datumPocetka <= today && today <= datumKraja)
      .sort((a, b) => b.datumPocetka.localeCompare(a.datumPocetka));
  };
  const submitted = (work) => work.status === 'PREDAT' || work.status === 'OCENJEN';

  // Ekran polaganja za studenta i ekran zadataka i ocenjivanja za nastavnika.
  VK.ExamView = class ExamView {
    constructor({ api, documents, editor, explorer, layout, monaco, run: runner }) {
      Object.assign(this, { api, documents, editor, explorer, layout, monaco, runner });
      this.host = $('exam-panel');
      this.body = $('exam-body');
      this.feedback = $('exam-feedback');
      this.timer = $('exam-clock');
      this.saveState = $('exam-save-state');
      this.choice = {};
      this.filters = {};
      this.studentSearch = {};
      this.examRoots = new Set();
      this.readOnlyRoots = new Set();
      this.reviewBlockedUntil = 0;
      this.decorations = editor.createDecorationsCollection();
      this.commentable = editor.createContextKey('rcodeCanComment', false);
      this.identity = {};
      api.examIdentity().then((identity) => {
        this.identity = identity;
        const email = this.body.querySelector('input[type=email]');
        if (email && !email.value) email.value = identity.email;
      }).catch(() => {});
      const activate = () => {
        const doc = this.documents.active;
        if (this.inlineComment?.model !== doc?.model) this.closeCommentLine();
        this.updateEditorReadOnly();
        this.markLines();
      };
      for (const event of ['activated', 'renamed']) documents.on(event, activate);
      const localSave = VK.debounce(() => {
        if (!this.finalRequested) this.flushProject().catch((error) => {
          this.setSaveState('Lokalno čuvanje nije uspelo');
          this.message(VK.errorMessage(error), true);
        });
      }, 350);
      const saveToGithub = VK.debounce(() => this.autosave(), GITHUB_SAVE_DELAY_MS);
      const mark = VK.debounce(() => this.markLines(), 120);
      documents.on('changed', (doc) => {
        if (relative(this.work?.directory, doc.path)) {
          this.work.editVersion++;
          this.setSaveState('Čuvanje izmena…');
          localSave();
          saveToGithub();
        }
        if (doc === documents.active) mark();
      });
      editor.onMouseDown(({ event, target }) => {
        if (event.leftButton && target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS) {
          this.showCommentLine(target.position?.lineNumber);
        }
      });
      editor.addAction({
        id: 'rcode.commentLine',
        label: 'Komentariši ovaj red',
        precondition: 'rcodeCanComment',
        contextMenuGroupId: 'navigation',
        run: () => this.showCommentLine(editor.getPosition()?.lineNumber),
      });
      $('exam-close').addEventListener('click', () => this.toggle(false));
      explorer.on('root-changed', () => {
        const directory = this.review?.directory;
        if (!directory || VK.samePath(explorer.root?.path, directory)) return;
        this.closeCommentLine();
        this.review = null;
        this.render();
        this.api.examCloseReview(directory).catch((error) => this.message(VK.errorMessage(error), true));
      });
      // Tajmer i periodično čuvanje rada tokom polaganja.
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
    delete(route) { return this.api.examRequest('DELETE', route); }

    isColloquium() {
      return (this.work?.rad?.zadatak?.grupa?.termin?.vrsta ||
        this.terms?.find((term) => term.id === this.choice.terminId)?.vrsta) === 'KOLOKVIJUM';
    }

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
        const message = VK.errorMessage(error);
        if (this.account && message.includes('Prijava nije važeća. Prijavite se ponovo.')) {
          this.loginExpired = true;
          this.toggle(true);
          this.render();
        }
        this.message(message, true);
      } finally {
        this.body.inert = false;
        this.busy = false;
      }
    }

    autosave() {
      if (this.work && !this.loginExpired && !this.finalRequested && this.remaining(this.work.krajTerminaMono) > 0) {
        this.run(() => this.sync(false), { quiet: true });
      }
    }

    button(label, action, primary = false) {
      return el('button', {
        type: 'button', class: primary ? 'exam-button exam-primary' : 'exam-button',
        text: label, onclick: () => this.run(action),
      });
    }

    // Forma za prijavu u IDE; email se unapred popunjava iz sistema.
    loginForm() {
      const email = el('input', { type: 'email', required: true, autocomplete: 'username', readonly: this.loginExpired,
        value: this.loginExpired ? this.account.email : this.identity.email || '' });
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
      const resume = Boolean(this.loginExpired);
      this.account = await this.api.examLogin(email, password, resume);
      this.loginExpired = false;
      this.render();
      if (resume && this.work) {
        this.work.nextFinalAttempt = undefined;
        return;
      }
      await this.loadHome();
      this.render();
    }

    async signInWindowsDemo() {
      this.account = await this.api.examWindowsDemoLogin();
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
          ? this.get('/ucionice')
          : Promise.all([this.get('/prijave/moje'), this.get('/rad/moj')]),
      ]);
      this.periods = periods;
      const active = activePeriods(periods);
      this.subjects = teacher ? subjects.map(({ predmet }) => predmet) : subjects;
      if (teacher) {
        this.rooms = data;
        if (!this.subjects.some((subject) => subject.id === this.choice.predmetId)) {
          this.choice = { predmetId: this.subjects.length === 1 ? this.subjects[0].id : undefined, rokId: active[0]?.id };
        }
      } else {
        const [registrations, works] = data;
        this.works = works;
        const valid = registrations.filter((item) => item.grupa?.termin || item.predmet && item.rok);
        const prijava = active.length
          ? valid.find((item) => active.some(({ id }) => id === (item.grupa?.termin?.rok || item.rok)?.id))
          : valid[0];
        if (!this.choice.predmetId && prijava) {
          const { termin } = prijava.grupa || {};
          this.choice = { predmetId: termin?.predmet?.id || prijava.predmet?.id,
            rokId: termin?.rok?.id || prijava.rok?.id, terminId: termin?.id };
        }
        this.choice.rokId ||= active[0]?.id;
      }
      await this.loadSchedule();
      if (teacher) await this.loadTeacherReview();
    }

    // Ucitava termine i grupe za izabrani predmet i rok. Nastavnik bez izabranog roka dobija sve rokove.
    async loadSchedule() {
      const { predmetId, rokId } = this.choice;
      const periodIds = rokId ? [rokId] : this.account.uloga === 'PROFESOR' ? this.periods.map(({ id }) => id) : [];
      this.terms = predmetId ? (await Promise.all(periodIds.map((id) =>
        this.get('/termini?predmetId=' + predmetId + '&rokId=' + id)))).flat() : [];
      if (!rokId) this.terms.sort((a, b) => b.datum.localeCompare(a.datum));
      if (!this.terms.some((term) => term.id === this.choice.terminId)) delete this.choice.terminId;
      const { terminId } = this.choice;
      const terms = terminId ? this.terms.filter((term) => term.id === terminId)
        : this.account.uloga === 'PROFESOR' ? this.terms : [];
      this.groups = (await Promise.all(terms.map((term) => this.get('/grupe?terminId=' + term.id)))).flat();
      if (!this.groups.some((group) => group.id === this.choice.grupaId)) delete this.choice.grupaId;
    }

    schedule() {
      const teacher = this.account.uloga === 'PROFESOR';
      const controls = [
        ['Predmet', 'predmetId', this.subjects || [], (s) => s.naziv],
        ['Ispitni rok', 'rokId', this.periods || [], periodName, teacher ? 'Svi rokovi' : undefined],
        ['Termin', 'terminId', this.terms || [], termName, teacher ? 'Svi termini' : 'Izaberite termin'],
        ['Grupa', 'grupaId', this.groups || [], teacher && !this.choice.terminId ? groupName : (s) => s.naziv,
          teacher ? 'Sve grupe' : 'Izaberite grupu'],
      ];
      return el('div', { class: 'exam-grid exam-schedule' }, controls.map(([label, key, items, name, caption], index) => {
        const input = select(items, name, this.choice[key], caption);
        input.disabled = Boolean(this.work);
        input.addEventListener('change', () => this.run(async () => {
          this.choice[key] = Number(input.value) || undefined;
          for (const [, child] of controls.slice(index + 1)) {
            if (child !== 'rokId') delete this.choice[child];
          }
          this.results = null;
          this.assignments = null;
          if (key === 'predmetId' || key === 'rokId') this.terms = [];
          if (key !== 'grupaId') this.groups = [];
          this.render();
          if (key !== 'grupaId') await this.loadSchedule();
          if (teacher) await this.loadTeacherReview();
          this.render();
        }));
        return field(label, input);
      }));
    }

    render() {
      const who = $('exam-account');
      if (!this.account || this.loginExpired) {
        who.textContent = this.account?.email || '';
        this.body.replaceChildren(this.loginForm());
        return;
      }
      who.textContent = this.account.email;
      const teacher = this.account.uloga === 'PROFESOR';
      $('exam-title').textContent = teacher ? 'Pregled ispita' : this.isColloquium() ? 'Kolokvijum' : 'Ispit';
      this.body.replaceChildren(
        el('div', { class: 'exam-actions' }, [
          this.button('Osveži podatke', async () => { await this.loadHome(); this.render(); }),
          this.button('Odjavi se', () => this.logout()),
        ]),
        ...(this.review ? [this.reviewSection()] : []),
        ...(teacher ? [] : [this.section('Podaci za polaganje', [this.studentFields(), this.schedule()])]),
        ...(!teacher && this.work ? [this.activeWork()] : []),
        ...(teacher ? [this.schedule()] : []),
        ...(teacher ? this.teacherTools() : this.work ? [] : this.studentTools()),
      );
    }

    async logout() {
      await this.flushProject();
      const withinExam = (file) => [...this.examRoots].some((root) => relative(root, file));
      const tabs = this.documents.docs.filter((doc) => withinExam(doc.path));
      if (tabs.some((doc) => this.documents.isDirty(doc))) {
        throw new Error('Sačuvajte izmene pre odjave.');
      }
      await this.api.examLogout();
      this.closeCommentLine();
      for (const doc of tabs) this.documents.close(doc);
      const root = this.explorer.root?.path;
      if ([...this.examRoots].some((directory) => VK.samePath(directory, root)) || withinExam(root)) {
        await VK.commands.execute('file.openExamples');
      }
      this.examRoots.clear();
      this.readOnlyRoots.clear();
      this.account = null;
      this.work = null;
      this.reviewBlockedUntil = 0;
      this.setSaveState('');
      this.review = null;
      this.profile = null;
      this.works = [];
      this.choice = {};
      this.filters = {};
      this.studentSearch = {};
      this.subjects = this.periods = this.terms = this.groups = this.results = this.assignments = null;
      $('exam-title').textContent = 'Ispit';
      this.updateEditorReadOnly();
      this.tick();
      this.markLines();
      this.render();
    }

    section(title, content) {
      return el('section', { class: 'exam-section' }, [el('h3', { text: title }), ...content]);
    }

    // Prikazuje podatke studenta preuzete iz naloga.
    studentFields() {
      const { ime, prezime, brIndeksa, godUpisa } = this.profile || {};
      return el('div', { class: 'exam-grid' }, [
        field('Ime', el('input', { value: ime, readonly: true })),
        field('Prezime', el('input', { value: prezime, readonly: true })),
        field('Broj indeksa', el('input', { value: brIndeksa?.split('/')[0], readonly: true })),
        field('Godina upisa', el('input', { value: godUpisa, readonly: true })),
      ]);
    }

    // Student bira grupu, preuzima zadatak i vidi svoj aktivni rad.
    studentTools() {
      const group = this.choice.grupaId;
      const submissions = (this.works || []).filter(submitted);
      const pending = (this.works || []).some((work) => work.status === 'PREUZET' && work.zadatak.grupa.id === group);
      const buttons = !group
        ? el('p', { class: 'exam-detail', text: 'Izaberite termin i grupu za polaganje.' })
        : submissions.some((work) => work.zadatak.grupa.id === group)
          ? el('p', { class: 'exam-detail', text: 'Rad za ovu grupu je predat.' })
          : this.button((pending ? 'Nastavi ' : 'Započni ') + (this.isColloquium() ? 'kolokvijum' : 'ispit'),
            () => this.openTask(), true);
      if (this.reviewBlockedUntil > performance.now()) return [buttons];
      return [
        buttons,
        this.section('Moje predaje', submissions.length
          ? submissions.map((rad) => this.workRow(rad))
          : [el('p', { class: 'exam-detail', text: 'Još nema predatih radova.' })]),
      ];
    }

    activeWork() {
      const local = el('p', { class: 'exam-detail', text: this.work.syncLabel });
      this.syncLabel = local;
      return this.section(this.work.rad.zadatak.naziv, [
        local,
        el('div', { class: 'exam-actions' }, [
          this.button('Pošalji radnu kopiju', () => this.sync(false)),
          this.button('Otvori folder rada', () => this.openFolder(this.work.directory, this.work.rad.zadatak.naziv)),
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

    // Prijavljuje studenta, proverava zadatak i zapocinje ili nastavlja rad.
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
      const reopenTerminal = VK.app.terminal.running && VK.app.panel.current === 'terminal';
      await this.closeReview();
      const work = await this.api.examPrepare(taskId, serverCopy);
      for (const doc of [...this.documents.docs]) {
        if ([...this.readOnlyRoots].some((root) => relative(root, doc.path))) this.documents.close(doc);
      }
      if (this.work && this.work.directory !== work.directory) this.readOnlyRoots.add(this.work.directory);
      const now = performance.now();
      work.krajTerminaMono = now + work.preostaloTermina;
      work.krajPredajeMono = now + work.preostaloPredaje;
      this.reviewBlockedUntil = work.krajTerminaMono;
      work.editVersion = 0;
      this.work = work;
      VK.app.onExamStart();
      this.setSaveState('Rad otvoren iz lokalne kopije');
      this.finalRequested = false;
      this.review = null;
      await this.openFolder(work.directory, work.rad.zadatak.naziv);
      if (reopenTerminal) VK.commands.execute('view.showTerminal');
      this.render();
      this.tick();
      this.message(this.isColloquium() ? 'Kolokvijum je započet.' : 'Ispit je započet.');
    }

    isReadOnly(file) {
      if (this.work && (file === this.work.directory || relative(this.work.directory, file))) {
        return this.finalRequested || this.remaining(this.work.krajTerminaMono) <= 0;
      }
      return [...this.readOnlyRoots].some((root) => Boolean(relative(root, file)));
    }

    updateEditorReadOnly() {
      const doc = this.documents.active;
      this.editor.updateOptions({ readOnly: Boolean(doc?.readOnly) || this.isReadOnly(doc?.path) });
    }

    // Otvara strukturu preuzetog projekta u editoru.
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
      this.updateEditorReadOnly();
      this.markLines();
    }

    async flushProject() {
      const work = this.work;
      if (!work) return;
      const flush = (this.flushing || Promise.resolve()).catch(() => {}).then(async () => {
        const version = work.editVersion;
        for (const doc of [...this.documents.docs]) {
          if (relative(work.directory, doc.path) && this.documents.isDirty(doc)) await this.documents.save(doc, { silent: true });
        }
        if (this.work === work && version === work.editVersion && work.localVersion !== version) {
          work.localVersion = version;
          this.setSaveState('Sačuvano lokalno · ' + this.saveTime());
        }
      });
      this.flushing = flush;
      try {
        await flush;
      } finally {
        if (this.flushing === flush) this.flushing = null;
      }
    }

    // Cuva radnu kopiju ili potvrdjuje konacnu predaju.
    async sync(final, poIsteku = false) {
      if (!this.work) return;
      try {
        await this.flushProject();
        if (this.documents.docs.some((doc) => relative(this.work.directory, doc.path) && this.documents.isDirty(doc))) {
          throw new Error('Izmene još nisu sačuvane na disku.');
        }
        const version = this.work.editVersion;
        const result = await this.api.examSync(final, poIsteku);
        if (final) {
          this.works = [...(this.works || []).filter((item) => item.id !== result.rad.id), result.rad];
          this.readOnlyRoots.add(this.work.directory);
          this.work = null;
          this.finalRequested = false;
          this.tick();
          this.render();
          if (result.matches === false) {
            this.setSaveState('Predat je raniji rad');
            this.message('Na serveru je zaključana druga verzija. Poslednje izmene su sačuvane lokalno.', true);
          } else if (result.matches === null) {
            this.setSaveState('Predato · lokalna verzija nije potvrđena');
            this.message('Rad je zaključan na serveru. Podudaranje sa lokalnim fajlovima nije potvrđeno.', true);
          } else {
            const receipt = result.rad.revizijaPredaje ? ' · ' + result.rad.revizijaPredaje : '';
            this.setSaveState('Rad predat · ' + this.saveTime(result.rad.vremePredaje) + receipt);
            this.message('Rad je uspešno predat' + receipt + '.');
            toast('Rad je uspešno predat.', 'success');
          }
        } else if (!result.unchanged && this.work.editVersion === version) {
          this.setSaveState('Serverska kopija potvrđena · ' + this.saveTime() + ' · ' + result.revision.slice(0, 8));
          this.message('');
        }
      } catch (error) {
        if (this.work) {
          const isDirty = this.documents.docs.some((doc) => relative(this.work.directory, doc.path) && this.documents.isDirty(doc));
          this.setSaveState(isDirty ? 'Izmene još nisu sačuvane' : 'Sačuvano lokalno · slanje nije potvrđeno');
        }
        throw error;
      }
    }

    saveTime(value = Date.now()) {
      return new Date(value).toLocaleTimeString('sr-Latn-RS');
    }

    setSaveState(label) {
      this.saveState.textContent = label;
      this.saveState.hidden = !label;
      if (this.work) this.work.syncLabel = label;
      if (this.syncLabel?.isConnected) this.syncLabel.textContent = label;
    }

    remaining(deadline) {
      return deadline - performance.now();
    }

    // Tajmer prikazuje preostalo vreme do kraja termina.
    tick() {
      this.timer.hidden = !this.work;
      if (!this.work) {
        if (this.reviewBlockedUntil && performance.now() >= this.reviewBlockedUntil) {
          this.reviewBlockedUntil = 0;
          this.render();
        }
        return;
      }
      const examMs = this.remaining(this.work.krajTerminaMono);
      if (examMs <= 0 || this.finalRequested) {
        if (relative(this.work.directory, this.runner?.runDoc?.path)) this.runner.stop();
        this.updateEditorReadOnly();
        const auto = examMs <= 0 && (this.work.nextFinalAttempt === undefined ||
          (this.remaining(this.work.krajPredajeMono) > 0 && performance.now() >= this.work.nextFinalAttempt));
        if (!this.busy && !this.loginExpired && (this.finalRequested || auto)) {
          const poIsteku = !this.finalRequested;
          this.finalRequested = true;
          this.work.nextFinalAttempt = performance.now() + GITHUB_SAVE_DELAY_MS;
          this.run(async () => {
            try {
              await this.sync(true, poIsteku);
            } finally {
              this.finalRequested = false;
              this.updateEditorReadOnly();
            }
          });
        }
      }
      const n = Math.max(0, Math.ceil(examMs / 1000));
      const format = (value) => String(value).padStart(2, '0');
      const clock = [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60].map(format).join(':');
      this.timer.textContent = this.finalRequested ? 'Slanje konačnog rada…'
        : n === 0 ? (this.isColloquium() ? 'Kolokvijum završen' : 'Ispit završen') + ' · 00:00:00'
          : 'Do kraja ' + (this.isColloquium() ? 'kolokvijuma ' : 'ispita ') + clock;
      this.timer.classList.toggle('exam-urgent', examMs <= 300_000);
    }

    // Nastavnik objavljuje zadatak i bira radove.
    teacherTools() {
      const { grupaId, predmetId } = this.choice;
      const publish = this.section('Objava zadatka', grupaId ? [this.publishForm(grupaId)]
        : [el('p', { class: 'exam-detail', text: 'Izaberite termin i grupu za objavu.' })]);
      const works = el('div', { class: 'exam-stack' }, this.teacherWorks(predmetId));
      const results = this.section('Zadaci i predati radovi', predmetId ? [
        this.teacherFilters(() => works.replaceChildren(...this.teacherWorks(predmetId))), works,
      ] : [el('p', { class: 'exam-detail', text: 'Izaberite predmet.' })]);
      return [results, publish];
    }

    teacherWorks(predmetId) {
      const search = Object.fromEntries(studentCriteria.map(([, key]) => [key, (this.studentSearch[key] || '').trim().toLowerCase()])
        .filter(([, value]) => value));
      const results = (this.results || []).filter(({ student }) => studentCriteria.every(([, key, value]) =>
        !search[key] || (student && String(value(student) ?? '').toLowerCase().startsWith(search[key]))));
      const worksByTask = Map.groupBy(results, (rad) => rad.zadatak.id);
      return [
        results.length > 0 && this.button('Preuzmi ZIP radova', async () => {
          if (await this.api.examDownload(predmetId, { ...this.solutionFilters(), ...search })) this.message('ZIP arhiva je sačuvana.');
        }),
        ...(this.assignments || []).map((task) => {
          const works = worksByTask.get(task.id) || [];
          return el('div', { class: 'exam-section' }, [
            el('div', { class: 'exam-row' }, [
              el('span', {}, [
                el('strong', { text: task.naziv }),
                el('small', { text: [groupName(task.grupa), task.grupa.termin?.rok && periodName(task.grupa.termin.rok)].filter(Boolean).join(' · ') }),
              ]),
              task.githubCommit ? this.button('Otvori zadatak', () => this.openAssignment(task))
                : el('small', { text: 'Fajlovi nisu objavljeni' }),
            ]),
            ...works.map((rad) => this.workRow(rad)),
            !works.length && el('p', { class: 'exam-detail', text: 'Nema predatih radova za izabrane filtere.' }),
          ]);
        }),
        this.assignments?.length === 0 && el('p', { class: 'exam-detail', text: 'Nema zadataka za izabrane filtere.' }),
      ].filter(Boolean);
    }

    // Ucitava zadatke i predaje prema izboru nastavnika.
    async loadTeacherReview() {
      const { predmetId, rokId, grupaId, terminId } = this.choice;
      this.assignments = this.results = null;
      if (!predmetId) return;
      const query = new URLSearchParams();
      if (grupaId) query.set('grupaId', grupaId);
      if (terminId) query.set('terminId', terminId);
      const periodIds = rokId ? [rokId] : [...new Set(this.terms.map(({ rok }) => rok.id))];
      const [tasks, works] = await Promise.all([
        Promise.all(periodIds.map((id) => this.get('/zadaci/predmet/' + predmetId + '?rokId=' + id + '&' + query))),
        this.get('/rad/predmet/' + predmetId + '?' + new URLSearchParams(this.solutionFilters())),
      ]);
      this.assignments = tasks.flat();
      this.results = works.filter(submitted);
    }

    // Kriterijumi za pretragu i ZIP preuzimanje resenja.
    solutionFilters() {
      const { rokId, terminId, grupaId } = this.choice;
      return Object.fromEntries(Object.entries({ rokId, terminId, grupaId, ...this.filters }).filter(([, value]) => value));
    }

    teacherFilters(update) {
      const room = select(this.rooms || [], (item) => item.naziv, this.filters.ucionicaId, 'Svi');
      room.addEventListener('change', () => this.run(async () => {
        this.filters.ucionicaId = Number(room.value) || undefined;
        this.results = null;
        this.render();
        await this.loadTeacherReview();
        this.render();
      }));
      return el('div', { class: 'exam-grid' }, [
        field('Učionica', room),
        ...studentCriteria.map(([caption, key, , maxlength]) => field(caption, el('input', {
          maxlength, inputmode: key === 'smer' ? undefined : 'numeric', value: this.studentSearch[key] || '',
          oninput: (event) => {
            this.studentSearch[key] = event.target.value;
            update();
          },
        }))),
      ]);
    }

    // Nastavnik bira lokalni projekat i objavljuje ga grupi.
    publishForm(grupaId) {
      const input = el('input', { required: true, maxlength: 140 });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        this.run(async () => {
          const result = await this.api.examPublish(input.value.trim(), grupaId);
          if (result) {
            await this.loadTeacherReview();
            this.render();
            this.message('Zadatak je objavljen: ' + result.naziv);
          }
        });
      } }, [field('Naziv zadatka', input), el('button', { class: 'exam-button', type: 'submit', text: 'Izaberi folder i objavi' })]);
    }

    workRow(rad) {
      const teacher = this.account.uloga === 'PROFESOR';
      return el('div', { class: 'exam-row' }, [
        el('span', {}, [
          el('strong', { text: teacher ? studentName(rad.student) : rad.zadatak.naziv }),
          el('small', { text: statusNames[rad.status] + (rad.poeni == null ? '' : ' · ' + rad.poeni + ' poena') }),
          rad.revizijaPredaje && el('small', { text: this.saveTime(rad.vremePredaje) + ' · ' + rad.revizijaPredaje }),
        ]),
        this.button(teacher ? 'Otvori rad' : 'Otvori', () => this.openReview(rad)),
      ]);
    }

    async openAssignment(task) {
      const directory = await this.api.examReview(task.id, true);
      await this.showReview({ task, directory }, task.naziv);
    }

    async openReview(rad) {
      await this.closeReview();
      const [fresh, comments, points, directory] = await Promise.all([
        this.get('/rad/' + rad.id),
        this.get('/komentar/rad/' + rad.id),
        this.get('/poeni-na-liniji/rad/' + rad.id),
        this.api.examReview(rad.id),
      ]);
      await this.showReview({ rad: fresh, comments, points, directory }, fresh.zadatak.naziv + ' · ' + studentName(fresh.student));
    }

    // Otvara studentsko resenje sa komentarima i poenima.
    async showReview(review, label) {
      this.closeCommentLine();
      this.review = review;
      this.readOnlyRoots.add(review.directory);
      await this.openFolder(review.directory, label);
      this.render();
      this.body.scrollTop = 0;
    }

    // Prikaz rada i dodeljenih poena studentu ili nastavniku.
    reviewSection() {
      const { rad, task } = this.review;
      if (task) return this.section('Početni zadatak', [
        el('p', { class: 'exam-detail', text: task.naziv + ' · ' + groupName(task.grupa) + ' · Samo za čitanje' }),
      ]);
      const teacher = this.account.uloga === 'PROFESOR';
      return this.section('Pregled rada', [
        el('p', { class: 'exam-detail', text: [rad.zadatak.naziv, groupName(rad.zadatak.grupa), studentName(rad.student),
          'Samo za čitanje', rad.poeni == null ? null : rad.poeni + ' poena'].filter(Boolean).join(' · ') }),
        teacher && el('p', { class: 'exam-detail', text: 'Kliknite na broj reda u editoru da dodate komentar ili poene.' }),
        teacher && rad.status === 'PREDAT' && this.gradeForm(),
        el('div', { class: 'exam-actions' }, [
          teacher && submitted(rad) && this.button('Napravi lokalnu kopiju', async () => {
            const directory = await this.api.examCopyReviewLocally(this.review.directory);
            await this.openFolder(directory, 'Lokalna kopija · ' + studentName(rad.student));
            this.message('Izmene u kopiji čuvaju se lokalno.');
          }, true),
          this.button('Zatvori pregled', () => this.closeReview()),
        ]),
      ]);
    }

    gradeForm() {
      const review = this.review;
      const suggested = review.points.reduce((sum, entry) => sum + entry.poeni, 0);
      const input = el('input', { type: 'number', min: 0, step: 'any', required: true, value: String(suggested) });
      return el('form', { class: 'exam-stack', onsubmit: (event) => {
        event.preventDefault();
        const poeni = input.valueAsNumber;
        if (!Number.isFinite(poeni) || poeni < 0) return;
        this.run(async () => {
          const graded = await this.post('/rad/' + review.rad.id + '/oceni', { poeni });
          review.rad = graded;
          await this.loadTeacherReview();
          this.render();
          this.message('Konačan rezultat je sačuvan.');
        });
      } }, [
        el('p', { class: 'exam-detail', text: 'Predlog iz poena na linijama: ' + suggested + ' · Konačan rezultat unosi profesor.' }),
        field('Konačan broj poena', input),
        el('button', { type: 'submit', class: 'exam-button exam-primary', text: 'Završi ocenjivanje' }),
      ]);
    }

    async closeReview() {
      const directory = this.review?.directory;
      if (!directory) return;
      await this.api.examCloseReview(directory);
      this.closeCommentLine();
      this.review = null;
      for (const doc of this.documents.docs.filter((item) => relative(directory, item.path))) this.documents.close(doc);
      if (VK.samePath(this.explorer.root?.path, directory)) await VK.commands.execute('file.openExamples');
      this.render();
    }

    closeCommentLine() {
      if (!this.inlineComment) return;
      const { widget, zone } = this.inlineComment;
      this.inlineComment = null;
      this.editor.removeContentWidget(widget);
      this.editor.changeViewZones((accessor) => accessor.removeZone(zone));
      this.markLines();
    }

    // Komentar se unosi uz izabranu liniju koda.
    showCommentLine(line) {
      const { editor, monaco, review } = this;
      const doc = this.documents.active;
      const file = relative(review?.directory, doc?.path);
      if (!review?.rad || !file || !line || line > doc.model.getLineCount()) return;
      const teacher = this.account?.uloga === 'PROFESOR';
      const comments = review.comments.filter(({ putanjaFajla, brojLinije }) => putanjaFajla === file && brojLinije === line);
      const points = review.points.filter(({ putanjaFajla, brojLinije }) => putanjaFajla === file && brojLinije === line);
      if (!teacher && !comments.length && !points.length) return;
      if (this.inlineComment?.model === doc.model && this.inlineComment.line === line) {
        editor.revealLineInCenterIfOutsideViewport(line, monaco.editor.ScrollType.Immediate);
        this.inlineComment.input?.focus();
        return;
      }
      this.closeCommentLine();

      const close = () => { this.closeCommentLine(); editor.focus(); };
      const title = 'Komentari i poeni · red ' + line;
      const target = { model: doc.model, line, commentRows: new Map() };
      const error = el('p', { class: 'exam-feedback exam-error', role: 'status', hidden: true });
      const list = el('div', { class: 'exam-inline-comment-list', tabindex: 0, 'aria-label': 'Sačuvani komentari',
        onwheel: (event) => event.stopPropagation() });
      for (const comment of comments) {
        const remove = teacher && el('button', {
          type: 'button', class: 'exam-button', text: 'Obriši', 'aria-label': 'Obriši komentar: ' + comment.komentar,
          onclick: async () => {
            if (remove.disabled || !window.confirm('Obrisati ovaj komentar?')) return;
            remove.disabled = true;
            error.hidden = true;
            try {
              await this.api.examRequest('DELETE', '/komentar/' + comment.id);
              review.comments = review.comments.filter(({ id }) => id !== comment.id);
              if (this.review !== review) return;
              const open = this.inlineComment;
              const row = open?.commentRows.get(comment.id);
              if (row) {
                row.remove();
                open.commentRows.delete(comment.id);
                if (open === target) open.input?.focus({ preventScroll: true });
              }
              this.markLines();
              this.message('Komentar je obrisan.');
            } catch (cause) {
              error.textContent = VK.errorMessage(cause);
              error.hidden = false;
              if (this.inlineComment !== target) this.message(error.textContent, true);
            } finally {
              remove.disabled = false;
            }
          },
        });
        const row = el('div', { class: 'exam-row' }, [el('p', { class: 'exam-detail', text: comment.komentar }), remove]);
        target.commentRows.set(comment.id, row);
        list.append(row);
      }
      for (const point of points) {
        const remove = teacher && review.rad.status === 'PREDAT' && el('button', {
          type: 'button', class: 'exam-button', text: 'Obriši', 'aria-label': 'Obriši poene: ' + point.poeni,
          onclick: async () => {
            if (remove.disabled || !window.confirm('Obrisati ove poene?')) return;
            remove.disabled = true;
            try {
              await this.api.examRequest('DELETE', '/poeni-na-liniji/' + point.id);
              review.points = review.points.filter(({ id }) => id !== point.id);
              if (this.review === review) {
                this.closeCommentLine();
                this.markLines();
                this.render();
                this.message('Poeni su obrisani.');
              }
            } catch (cause) {
              error.textContent = VK.errorMessage(cause);
              error.hidden = false;
              remove.disabled = false;
            }
          },
        });
        list.append(el('div', { class: 'exam-row' }, [
          el('p', { class: 'exam-detail exam-point-text', text: '+' + point.poeni + ' poena' }), remove,
        ]));
      }
      const card = el('section', { class: 'exam-inline-comment', 'aria-label': title, onkeydown: (event) => {
        event.stopPropagation();
        if (event.key === 'Escape') close();
      } }, [
        el('div', { class: 'exam-row' }, [
          el('strong', { text: title }),
          el('button', { type: 'button', class: 'exam-button', text: 'Zatvori', onclick: close }),
        ]),
        list,
      ]);
      if (teacher) {
        const input = el('textarea', { rows: 2, required: true, maxlength: 2000 });
        const save = el('button', { type: 'submit', class: 'exam-button exam-primary', text: 'Sačuvaj komentar' });
        const commentForm = el('form', { class: 'exam-stack', hidden: true, onsubmit: async (event) => {
          event.preventDefault();
          const komentar = input.value.trim();
          if (!komentar || save.disabled) return;
          save.disabled = true;
          error.hidden = true;
          try {
            const comment = await this.post('/komentar/rad/' + review.rad.id, {
              komentar, putanjaFajla: file, brojLinije: line,
            });
            review.comments.push(comment);
            if (this.review === review) {
              if (this.inlineComment === target) {
                this.closeCommentLine();
                editor.focus();
              }
              this.markLines();
              this.message('Komentar je sačuvan.');
            }
          } catch (cause) {
            error.textContent = VK.errorMessage(cause);
            error.hidden = false;
            if (this.inlineComment !== target) this.message(error.textContent, true);
          } finally {
            save.disabled = false;
          }
        } }, [field('Komentar na red ' + line, input), save]);
        const pointsInput = el('input', { type: 'number', min: 0, step: 'any', required: true });
        const pointsSave = el('button', { type: 'submit', class: 'exam-button exam-primary', text: 'Sačuvaj poene' });
        const pointsForm = el('form', { class: 'exam-stack', hidden: true, onsubmit: async (event) => {
          event.preventDefault();
          const poeni = pointsInput.valueAsNumber;
          if (!Number.isFinite(poeni) || poeni < 0 || pointsSave.disabled) return;
          pointsSave.disabled = true;
          try {
            const point = await this.post('/poeni-na-liniji/rad/' + review.rad.id,
              { putanjaFajla: file, brojLinije: line, poeni });
            review.points.push(point);
            if (this.review === review) {
              this.closeCommentLine();
              this.markLines();
              this.render();
              this.message('Poeni su sačuvani.');
            }
          } catch (cause) {
            error.textContent = VK.errorMessage(cause);
            error.hidden = false;
          } finally {
            pointsSave.disabled = false;
          }
        } }, [field('Poeni na red ' + line, pointsInput), pointsSave]);
        const choose = (form, focus) => {
          commentForm.hidden = form !== commentForm;
          pointsForm.hidden = form !== pointsForm;
          target.input = focus;
          focus.focus();
        };
        card.append(el('div', { class: 'exam-actions' }, [
          el('button', { type: 'button', class: 'exam-button', text: 'Ostavi komentar',
            onclick: () => choose(commentForm, input) }),
          review.rad.status === 'PREDAT' && el('button', { type: 'button', class: 'exam-button', text: 'Ostavi poene',
            onclick: () => choose(pointsForm, pointsInput) }),
        ]), commentForm, pointsForm, error);
      }

      target.widget = {
        getId: () => 'rcode.inlineComment',
        getDomNode: () => card,
        getPosition: () => ({
          position: { lineNumber: line, column: 1 },
          preference: [monaco.editor.ContentWidgetPositionPreference.BELOW, monaco.editor.ContentWidgetPositionPreference.ABOVE],
        }),
      };
      target.zoneOptions = { afterLineNumber: line, heightInPx: teacher ? 280 : 122,
        domNode: el('div') };
      editor.changeViewZones((accessor) => {
        target.zone = accessor.addZone(target.zoneOptions);
      });
      this.inlineComment = target;
      editor.addContentWidget(target.widget);
      this.markLines();
      editor.revealLineInCenter(line, monaco.editor.ScrollType.Immediate);
      if (target.input) requestAnimationFrame(() => {
        if (this.inlineComment === target) target.input.focus({ preventScroll: true });
      });
    }

    // Istice TODO mesta u zadatku i linije sa komentarima nastavnika.
    markLines() {
      const doc = this.documents.active;
      const file = relative(this.review?.directory, doc?.path);
      const commentable = Boolean(file && this.review?.rad && this.account?.uloga === 'PROFESOR');
      this.commentable.set(commentable);
      this.editor.getDomNode()?.classList.toggle('exam-commentable', commentable);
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
      const commentsByLine = Map.groupBy(
        (this.review?.comments || []).filter((comment) => comment.putanjaFajla === file),
        (comment) => comment.brojLinije,
      );
      const pointsByLine = Map.groupBy(
        (this.review?.points || []).filter((point) => point.putanjaFajla === file),
        (point) => point.brojLinije,
      );
      for (const line of new Set([...commentsByLine.keys(), ...pointsByLine.keys()])) {
        if (line < 1 || line > doc.model.getLineCount()) continue;
        const end = doc.model.getLineMaxColumn(line);
        const comments = commentsByLine.get(line) || [];
        const points = pointsByLine.get(line) || [];
        const text = [points.length && '★ ' + points.reduce((sum, point) => sum + point.poeni, 0) + ' poena',
          ...comments.map(({ komentar }) => komentar.replace(/\s+/gu, ' ').trim())].filter(Boolean).join(' · ');
        decorations.push({
          range: new this.monaco.Range(line, end, line, end),
          options: {
            showIfCollapsed: true,
            after: {
              content: '  // ' + text,
              inlineClassName: points.length ? 'exam-source-points' : 'exam-source-comment',
              cursorStops: this.monaco.editor.InjectedTextCursorStops.None,
            },
          },
        });
      }
      if (this.inlineComment?.model === doc.model) decorate(this.inlineComment.line, 'exam-comment-active');
      this.decorations.set(decorations);
    }
  };
})();
