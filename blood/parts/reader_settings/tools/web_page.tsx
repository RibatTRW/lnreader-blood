/** Stands in for the web page and keeps what LNReader gives it. */
export const shown: { html: string } = { html: '' };

export default function WebPage({ source }: { source: { html: string } }) {
  shown.html = source.html;
  return null;
}
