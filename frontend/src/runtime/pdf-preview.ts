/** PDF links and previews open at page width; the original files stay unchanged. */

/** Adds `#view=FitH&zoom=page-width` unless the link already sets a zoom or view. */
export function fitWidth(value: string): string {
  if (!value || value === 'about:blank') return value;
  const [base, ...fragment] = String(value).split('#'),
    params = new URLSearchParams(fragment.join('#'));
  if (params.has('zoom') || params.has('view')) return value;
  params.set('view', 'FitH');
  params.set('zoom', 'page-width');
  return base + '#' + params;
}

/** Same-origin API previews in iframes and new-tab links get the page-width fragment. */
function decorate(root: Node) {
  if (!(root instanceof Element)) return;
  const nodes = root.matches('iframe[src],a[href]')
    ? [root]
    : Array.from(root.querySelectorAll('iframe[src],a[href]'));
  for (const node of nodes) {
    const attr = node.matches('a') ? 'href' : 'src';
    if (
      node instanceof HTMLAnchorElement &&
      (node.hasAttribute('download') || node.target !== '_blank')
    )
      continue;
    const source = node.getAttribute(attr);
    if (!source) continue;
    try {
      const url = new URL(source, location.href);
      if (
        url.origin !== location.origin ||
        !url.pathname.startsWith('/api/') ||
        !/preview|\/document$|\.pdf$/i.test(url.pathname)
      )
        continue;
      const fitted = fitWidth(source);
      if (fitted !== source) node.setAttribute(attr, fitted);
    } catch {
      // A malformed link stays as it is.
    }
  }
}

export function installPdfPreview() {
  const start = () => {
    decorate(document.documentElement);
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'attributes') decorate(change.target);
        else change.addedNodes.forEach(decorate);
      }
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src', 'href'],
    });
  };
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
