import { jsPDF } from "jspdf";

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

export function createPdfBlobFromMarkdown(
  markdown: string,
  fallback = "No content available.",
): Blob {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "letter",
  });

  const safeText = markdownToText(markdown) || fallback;
  const marginX = 54;
  const marginY = 54;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const lineHeight = 14;
  const usableWidth = pageWidth - marginX * 2;
  const usableHeight = pageHeight - marginY * 2;
  const maxLinesPerPage = Math.max(1, Math.floor(usableHeight / lineHeight));

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);

  const lines = doc.splitTextToSize(safeText, usableWidth) as string[];
  let cursorY = marginY;
  let lineCount = 0;

  for (let i = 0; i < lines.length; i++) {
    if (lineCount >= maxLinesPerPage) {
      doc.addPage();
      cursorY = marginY;
      lineCount = 0;
    }
    doc.text(lines[i], marginX, cursorY);
    cursorY += lineHeight;
    lineCount += 1;
  }

  return doc.output("blob");
}
