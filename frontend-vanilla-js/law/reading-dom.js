export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function link(text, href, className) {
  const anchor = element('a', className, text);
  anchor.href = href;
  return anchor;
}

export function readingHeader(title, description) {
  const header = element('header', 'law-reading-head');
  const heading = element('h1', '', title);
  heading.tabIndex = -1;
  header.append(heading, element('p', '', description));
  return header;
}

// 판시사항처럼 접어 두는 본문. 단추와 본문을 고유 ID로 잇고 처음 열 때만 채운다
export function disclosure(label, id, fill) {
  const button = element('button', 'law-disclose', label);
  button.type = 'button';
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  const panel = element('div', 'law-panel');
  panel.id = id;
  panel.hidden = true;
  button.addEventListener('click', () => {
    const open = panel.hidden;
    if (open && !panel.firstChild) fill(panel);
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  });
  return [button, panel];
}
