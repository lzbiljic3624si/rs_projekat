(function () {
  'use strict';
  const VK = window.RCode;
  const { el } = VK;

  function openDialog(title, label, button, submit) {
    const existing = document.querySelector('.project-dialog');
    if (existing) existing.close();
    const input = el('input', { required: true, maxlength: 200 });
    const result = el('div', {});
    const dialog = el('dialog', { class: 'project-dialog', 'aria-label': title });
    const go = el('button', { type: 'submit', class: 'exam-button exam-primary', text: button });
    const close = el('button', { type: 'button', class: 'exam-button', text: 'Zatvori', onclick: () => dialog.close() });
    dialog.append(el('form', { class: 'exam-stack', onsubmit: async (event) => {
      event.preventDefault();
      go.disabled = true;
      result.textContent = '';
      try {
        await submit(input.value.trim(), result, dialog);
      } catch (error) {
        result.textContent = VK.errorMessage(error);
      } finally {
        go.disabled = false;
      }
    } }, [el('h2', { text: title }), el('label', { class: 'exam-field' }, [label, input]),
      el('div', { class: 'exam-actions' }, [go, close]), result]));
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  }

  VK.projectSearch = function ({ api, explorer, documents, editor }, inContents) {
    const root = explorer.root?.path;
    if (!root) return VK.toast('Prvo otvorite folder projekta.', 'warning');
    openDialog(inContents ? 'Pronađi u projektu' : 'Otvori fajl ili klasu',
      inContents ? 'Tekst' : 'Deo imena ili putanje', 'Traži', async (query, result, dialog) => {
        const snapshots = inContents ? documents.docs.filter((doc) => doc.path && documents.isDirty(doc) &&
          VK.samePath(doc.path.slice(0, root.length), root) && /[\\/]/.test(doc.path[root.length] || ''))
          .map((doc) => ({ file: doc.path, text: doc.model.getValue() })) : [];
        const { hits, limited } = await api.searchProject(root, query, inContents, snapshots);
        result.append(el('p', { role: 'status', text: hits.length
          ? (limited ? 'Prikaz je ograničen. Suzite pretragu.' : `Rezultata: ${hits.length}`)
          : 'Nema rezultata.' }));
        result.append(el('ul', { class: 'project-results' }, hits.map((hit) => el('li', {}, [
          el('button', { type: 'button', class: 'exam-button', text: hit.line
            ? `${hit.relative}:${hit.line}  ${hit.preview}` : hit.relative, onclick: async () => {
              try {
                if (explorer.root?.path !== root) throw new Error('Otvoreni projekat je promenjen.');
                await documents.open(hit.path);
                if (hit.line) {
                  const position = { lineNumber: hit.line, column: hit.column };
                  editor.setPosition(position);
                  editor.revealPositionInCenter(position);
                }
                dialog.close();
                editor.focus();
              } catch (error) {
                VK.toast(VK.errorMessage(error), 'error');
              }
            } }),
        ]))));
      });
  };

  VK.createJavaSource = function ({ api, explorer, documents, editor, exam }, isPackage) {
    const root = explorer.root?.path;
    if (!root) return VK.toast('Prvo otvorite folder projekta.', 'warning');
    const file = documents.active?.path;
    openDialog(isPackage ? 'Novi Java paket' : 'Nova Java klasa',
      isPackage ? 'Ime paketa, npr. rs.ispit' : 'Ime klase, npr. rs.ispit.Resenje', 'Napravi', async (name, _, dialog) => {
        if (explorer.root?.path !== root) throw new Error('Otvoreni projekat je promenjen.');
        const target = await api.createJava(root, file, name, isPackage);
        await explorer.refresh();
        if (target) {
          await documents.open(target);
          exam.autosave();
        }
        dialog.close();
        editor.focus();
      });
  };
})();
