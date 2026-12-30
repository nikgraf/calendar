// The popover and its full list also work without this script.
(() => {
  const guide = document.querySelector('#language-guide');
  const index = guide.querySelector('#language-index');
  const search = index.querySelector('input');
  const status = index.querySelector('[role="status"]');
  const total = status.textContent;
  const list = index.querySelector('ul');
  const info = guide.querySelector('#language-info');
  const back = guide.querySelector('#language-back');

  function normalize(value) {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replaceAll(/[\u0300-\u036f]/gu, '')
      .replaceAll('’', "'");
  }

  function show(button) {
    const name = button.textContent;
    const first = name === 'English' || name === 'German';
    info.querySelector('h4').textContent = name;
    info.querySelector('#language-first').hidden = !first;
    info.querySelector('#language-others').hidden = first;
    info.querySelector('span').textContent = name;
    for (const example of info.querySelectorAll('blockquote')) {
      example.hidden = example.dataset.language !== name;
    }
    info.querySelector('details').open = false;
    index.hidden = true;
    info.hidden = false;
    info.scrollTop = 0;
    back.hidden = false;
    back.onclick = () => {
      browse();
      button.focus();
    };
    back.focus();
  }

  function browse() {
    back.hidden = true;
    info.hidden = true;
    index.hidden = false;
  }

  const rows = Array.from(list.children, (item) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.textContent;
    button.addEventListener('click', () => show(button));
    item.replaceChildren(button);
    return { item, words: normalize(button.textContent + ' ' + (item.dataset.alias ?? '')) };
  });

  function filter() {
    const query = normalize(search.value.trim());
    let count = 0;
    for (const { item, words } of rows) {
      item.hidden = !words.includes(query);
      if (!item.hidden) {
        count++;
      }
    }
    list.scrollTop = 0;
    if (!query) {
      status.textContent = total;
    } else if (!count) {
      status.textContent = 'No match. Try another spelling or the English name.';
    } else {
      status.textContent = count === 1 ? '1 match' : count + ' matches';
    }
  }

  search.addEventListener('input', filter);
  search.addEventListener('keydown', (event) => {
    // compositionend can precede the confirming Enter. Only 229 still identifies
    // that key as part of the input method (MDN, Element: keydown event).
    // oxlint-disable-next-line typescript/no-deprecated
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      // Selecting a language focuses Back. Don't also activate it with this Enter.
      event.preventDefault();
      if (search.value.trim()) {
        list.querySelector('li:not([hidden]) button')?.click();
      }
    }
  });
  search.closest('label').hidden = false;
  browse();
  guide.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      search.focus();
    } else {
      browse();
      search.value = '';
      filter();
    }
  });
})();
