// 議事録の本文と決定事項の補足を Markdown として出す(CLAUDE.md: html: false の markdown-it だけを使う)
import MarkdownIt from "markdown-it";

// html: false なので、本文に書いた HTML のタグはそのまま文字として出る。
// リンクの javascript: などは markdown-it の validateLink が落とす
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

// 外部のリンクは別のタブで開き、開いた先に PhosHUB の画面を触らせない
const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const t = tokens[idx]!;
  t.attrSet("target", "_blank");
  t.attrSet("rel", "noopener noreferrer");
  return defaultLinkOpen(tokens, idx, options, env, self);
};

export function renderMarkdown(src: string): string {
  return md.render(src);
}

export function Markdown({ src }: { src: string }) {
  return <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(src) }} />;
}
