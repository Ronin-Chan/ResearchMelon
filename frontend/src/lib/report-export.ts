import { Document, Packer, Paragraph, TextRun } from "docx";
import { saveAs } from "file-saver";

function markdownToText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (match) => match.replace(/```/g, ""))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "- ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_{1,2}([^_]+)_{1,2}/g, "$1")
    .trim();
}

export function createTimestampedExportBaseName(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `research-melon-${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

export function downloadMarkdownReport(
  fileBase: string,
  markdown: string,
  fallback: string,
): void {
  const content = markdown || fallback;
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  saveAs(blob, `${fileBase}.md`);
}

export async function downloadWordReport(
  fileBase: string,
  markdown: string,
  fallback: string,
): Promise<void> {
  const text = markdownToText(markdown) || fallback;
  const lines = text.split("\n");
  const children =
    lines.length > 0
      ? lines.map(
          (line) =>
            new Paragraph({
              children: [new TextRun(line || " ")],
            }),
        )
      : [new Paragraph(fallback)];

  const doc = new Document({
    sections: [
      {
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `${fileBase}.docx`);
}
