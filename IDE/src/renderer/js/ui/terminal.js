(function () {
  'use strict';
  const VK = window.RCode;

  VK.TerminalView = class TerminalView {
    constructor({ api, panel, explorer }) {
      Object.assign(this, { api, panel, explorer });
      this.screen = VK.$('terminal-screen');
      this.status = VK.$('terminal-status');
      this.reopen = VK.$('terminal-reopen');
      this.reviewTools = VK.$('review-terminal-tools');
      this.previewButton = VK.$('review-preview');
      this.stopButton = VK.$('review-terminal-stop');
      this.reopen.addEventListener('click', () => VK.commands.execute('view.showTerminal'));
      this.reviewTools.addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api.previewReview(this.reviewDirectory, VK.$('review-preview-port').valueAsNumber);
        } catch (error) {
          VK.toast(VK.errorMessage(error), 'error');
        }
      });
      this.stopButton.addEventListener('click', () => this.closeReview().catch((error) => VK.toast(VK.errorMessage(error), 'error')));
      explorer.on('root-changed', () => {
        if (this.reviewDirectory && this.reviewDirectory !== explorer.root?.path) {
          this.closeReview().catch((error) => VK.toast(VK.errorMessage(error), 'error'));
        }
      });
    }

    async open(directory = this.reviewDirectory) {
      this.panel.show('terminal');
      if (this.starting || this.closingReview) return;
      this.starting = true;
      try {
        if (!this.term) this.mount();
        this.fit.fit();
        this.term.focus();
        if (this.running && this.reviewDirectory === directory) return;
        if (this.reviewDirectory !== directory) this.term.reset();
        this.reviewDirectory = directory;
        this.reviewTools.hidden = !directory;
        this.stopButton.disabled = false;
        this.previewButton.disabled = true;
        this.running = !directory;
        this.status.hidden = !directory;
        if (directory) this.status.textContent = 'Priprema izolovane kopije…';
        this.reopen.hidden = true;
        if (directory) {
          await this.api.startReviewTerminal(directory, this.term.cols, this.term.rows);
          if (this.reviewDirectory === directory && !this.closingReview) {
            this.running = true;
            this.previewButton.disabled = false;
            this.status.hidden = true;
          }
        } else {
          await this.api.startTerminal(this.explorer.root?.path, this.term.cols, this.term.rows);
        }
      } catch (error) {
        if (this.reviewDirectory === directory && !this.closingReview) this.showStatus(VK.errorMessage(error));
        throw error;
      } finally {
        this.starting = false;
      }
    }

    async closeReview() {
      if (!this.reviewDirectory) return;
      if (this.closingReview) return this.closingReview;
      this.running = false;
      this.previewButton.disabled = true;
      this.stopButton.disabled = true;
      const closing = this.api.stopReviewTerminal();
      this.closingReview = closing;
      try {
        await closing;
        this.reviewDirectory = undefined;
        this.term.reset();
        this.reviewTools.hidden = true;
        this.showStatus('Testna kopija je zatvorena.');
        this.reopen.hidden = true;
      } finally {
        this.closingReview = null;
        this.stopButton.disabled = false;
      }
    }

    mount() {
      const style = getComputedStyle(this.screen);
      const color = (name) => style.getPropertyValue(name).trim();
      this.term = new window.Terminal({
        cursorBlink: true,
        fontFamily: color('--font-code'),
        fontSize: 13,
        theme: { background: color('--bg-hard'), foreground: color('--fg'), cursor: color('--yellow') },
      });
      this.fit = new window.FitAddon.FitAddon();
      this.term.loadAddon(this.fit);
      this.term.open(this.screen);
      this.term.onData((data) => {
        if (!this.running) return;
        const writing = this.reviewDirectory ? this.api.writeReviewTerminal(this.reviewDirectory, data) : this.api.writeTerminal(data);
        writing.catch((error) => this.showStatus(VK.errorMessage(error)));
      });
      this.term.onResize(({ cols, rows }) => {
        if (!this.running) return;
        const resizing = this.reviewDirectory ? this.api.resizeReviewTerminal(this.reviewDirectory, cols, rows) : this.api.resizeTerminal(cols, rows);
        resizing.catch((error) => this.showStatus(VK.errorMessage(error)));
      });
      this.api.onTerminalEvent(({ data, exitCode }) => {
        if (this.reviewDirectory) return;
        if (data !== undefined) this.term.write(data);
        else this.showStatus('Terminal je završen (' + exitCode + ').');
      });
      this.api.onReviewTerminalEvent(({ data, exitCode, directory }) => {
        if (this.reviewDirectory !== directory || this.closingReview) return;
        if (data !== undefined) this.term.write(data);
        else this.showStatus('Testni terminal je završen (' + exitCode + '). Sledeće pokretanje otvara svežu kopiju.');
      });
      this.observer = new ResizeObserver(() => {
        if (this.screen.clientWidth && this.screen.clientHeight) this.fit.fit();
      });
      this.observer.observe(this.screen);
    }

    showStatus(message) {
      this.running = false;
      this.status.textContent = message;
      this.status.hidden = false;
      this.reopen.hidden = false;
      this.reopen.textContent = this.reviewDirectory ? 'Pokreni novu testnu kopiju' : 'Pokreni terminal';
      this.previewButton.disabled = true;
    }
  };
})();
