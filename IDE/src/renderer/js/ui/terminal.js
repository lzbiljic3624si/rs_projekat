(function () {
  'use strict';
  const VK = window.RCode;

  VK.TerminalView = class TerminalView {
    constructor({ api, panel, explorer }) {
      Object.assign(this, { api, panel, explorer });
      this.screen = VK.$('terminal-screen');
      this.status = VK.$('terminal-status');
      this.reopen = VK.$('terminal-reopen');
      this.reopen.addEventListener('click', () => VK.commands.execute('view.showTerminal'));
    }

    async open() {
      this.panel.show('terminal');
      if (this.starting || this.running) return;
      this.starting = true;
      try {
        if (!this.term) this.mount();
        else this.term.reset();
        this.fit.fit();
        this.term.focus();
        this.status.hidden = true;
        this.reopen.hidden = true;
        this.running = true;
        await this.api.startTerminal(this.explorer.root?.path, this.term.cols, this.term.rows);
      } catch (error) {
        this.showStatus(VK.errorMessage(error));
        throw error;
      } finally {
        this.starting = false;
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
        if (this.running) this.api.writeTerminal(data).catch((error) => this.showStatus(VK.errorMessage(error)));
      });
      this.term.onResize(({ cols, rows }) => {
        if (this.running) this.api.resizeTerminal(cols, rows).catch((error) => this.showStatus(VK.errorMessage(error)));
      });
      this.api.onTerminalEvent(({ data, exitCode }) => {
        if (data !== undefined) this.term.write(data);
        else this.showStatus('Terminal je završen (' + exitCode + ').');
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
    }
  };
})();
