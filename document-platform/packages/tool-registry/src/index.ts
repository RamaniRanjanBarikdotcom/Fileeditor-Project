import { CanonicalToolDefinition, featureEnabled } from '@docconv/shared-types';

const TEN_MINUTES = 600;
const MB = 1024 * 1024;

type ToolBasics = Pick<
  CanonicalToolDefinition,
  'slug' | 'operation' | 'category' | 'title' | 'description' | 'inputTypes' | 'outputTypes'
>;

/** A tool that runs entirely in the browser (no upload, no server quota). */
function browserTool(tool: ToolBasics, maxBytes = 100 * MB, maxFiles = 1): CanonicalToolDefinition {
  return {
    ...tool,
    id: tool.operation,
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: tool.operation,
      browser: { supported: true, maxBytes, maxFiles },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: `tool.${tool.operation}`,
  };
}

/** A tool processed by the conversion worker; files expire within ten minutes. */
function serverTool(tool: ToolBasics, maxBytes = 50 * MB): CanonicalToolDefinition {
  return {
    ...tool,
    id: tool.operation,
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: tool.operation,
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: `tool.${tool.operation}`,
  };
}

export const TOOL_REGISTRY = {
  'merge-pdf': {
    id: 'pdf.merge',
    slug: 'merge-pdf',
    operation: 'pdf.merge',
    category: 'PDF',
    title: 'Merge PDF',
    description: 'Combine multiple PDF files in your chosen order without uploading them.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.merge',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 20 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.mergePdf',
  },
  'split-pdf': {
    id: 'pdf.split',
    slug: 'split-pdf',
    operation: 'pdf.split',
    category: 'PDF',
    title: 'Split PDF',
    description: 'Export every PDF page as an individual PDF in your browser.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.split',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.splitPdf',
  },
  'extract-pdf-pages': {
    id: 'pdf.extractPages',
    slug: 'extract-pdf-pages',
    operation: 'pdf.extractPages',
    category: 'PDF',
    title: 'Extract PDF Pages',
    description: 'Create a new PDF from selected pages such as 1-3,5.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.extractPages',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.extractPdfPages',
  },
  'delete-pdf-pages': {
    id: 'pdf.deletePages',
    slug: 'delete-pdf-pages',
    operation: 'pdf.deletePages',
    category: 'PDF',
    title: 'Delete PDF Pages',
    description: 'Remove selected pages and download the remaining PDF locally.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.deletePages',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.deletePdfPages',
  },
  'rotate-pdf': {
    id: 'pdf.rotate',
    slug: 'rotate-pdf',
    operation: 'pdf.rotate',
    category: 'PDF',
    title: 'Rotate PDF',
    description: 'Rotate all pages by 90, 180, or 270 degrees in your browser.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.rotate',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.rotatePdf',
  },
  'watermark-pdf': {
    id: 'pdf.watermark',
    slug: 'watermark-pdf',
    operation: 'pdf.watermark',
    category: 'PDF',
    title: 'Watermark PDF',
    description: 'Apply a centered text watermark to every PDF page locally.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.watermark',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.watermarkPdf',
  },
  'number-pdf-pages': {
    id: 'pdf.addPageNumbers',
    slug: 'number-pdf-pages',
    operation: 'pdf.addPageNumbers',
    category: 'PDF',
    title: 'Add PDF Page Numbers',
    description: 'Add readable page numbers to every page without an upload.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.addPageNumbers',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.numberPdfPages',
  },
  'pdf-metadata': {
    id: 'pdf.editMetadata',
    slug: 'pdf-metadata',
    operation: 'pdf.editMetadata',
    category: 'PDF',
    title: 'Edit PDF Metadata',
    description: 'Set PDF title, author, subject, and keywords privately.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.editMetadata',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfMetadata',
  },
  'organize-pdf': {
    id: 'pdf.organize',
    slug: 'organize-pdf',
    operation: 'pdf.organize',
    category: 'PDF',
    title: 'Organize PDF Pages',
    description: 'Reorder or duplicate PDF pages with an exact page-order list.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.organize',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.organizePdf',
  },
  'alternate-mix-pdf': {
    id: 'pdf.alternateMix',
    slug: 'alternate-mix-pdf',
    operation: 'pdf.alternateMix',
    category: 'PDF',
    title: 'Alternate & Mix PDF',
    description: 'Interleave pages from two or more PDFs into one document.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.alternateMix',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 20 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.alternateMixPdf',
  },
  'crop-pdf': {
    id: 'pdf.crop',
    slug: 'crop-pdf',
    operation: 'pdf.crop',
    category: 'PDF',
    title: 'Crop PDF',
    description: 'Trim page margins without rasterizing the original PDF content.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.crop',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.cropPdf',
  },
  'resize-pdf': {
    id: 'pdf.resize',
    slug: 'resize-pdf',
    operation: 'pdf.resize',
    category: 'PDF',
    title: 'Resize PDF',
    description: 'Fit PDF pages onto A3, A4, A5, Letter, or Legal paper sizes.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.resize',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.resizePdf',
  },
  'n-up-pdf': {
    id: 'pdf.nUp',
    slug: 'n-up-pdf',
    operation: 'pdf.nUp',
    category: 'PDF',
    title: 'N-up PDF',
    description: 'Arrange two or four source pages on each output sheet.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.nUp',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.nUpPdf',
  },
  'header-footer-pdf': {
    id: 'pdf.headerFooter',
    slug: 'header-footer-pdf',
    operation: 'pdf.headerFooter',
    category: 'PDF',
    title: 'PDF Header & Footer',
    description: 'Add custom header and footer labels with automatic page-number tokens.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.headerFooter',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.headerFooterPdf',
  },
  'bates-numbering-pdf': {
    id: 'pdf.batesNumbering',
    slug: 'bates-numbering-pdf',
    operation: 'pdf.batesNumbering',
    category: 'PDF',
    title: 'Bates Numbering',
    description: 'Apply sequential, padded Bates identifiers to every PDF page.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.batesNumbering',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.batesNumberingPdf',
  },
  'flatten-pdf-forms': {
    id: 'pdf.flattenForms',
    slug: 'flatten-pdf-forms',
    operation: 'pdf.flattenForms',
    category: 'PDF',
    title: 'Flatten PDF Forms',
    description:
      'Make supported interactive form fields read-only while preserving their appearance.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.flattenForms',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.flattenPdfForms',
  },
  'word-to-pdf': {
    id: 'docx.toPdf',
    slug: 'word-to-pdf',
    operation: 'docx.toPdf',
    category: 'Document',
    title: 'Word to PDF',
    description: 'Convert Microsoft Word DOCX files to PDF through the LibreOffice worker.',
    inputTypes: ['docx'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'docx.toPdf',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 25 * MB, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.wordToPdf',
  },
  'pdf-to-docx': {
    id: 'pdf.toDocx',
    slug: 'pdf-to-docx',
    operation: 'pdf.toDocx',
    category: 'Document',
    title: 'PDF to Word Converter',
    description: 'Rebuild PDF layout, text, images and tables in an editable Word document.',
    inputTypes: ['pdf'],
    outputTypes: ['docx'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'pdf.toDocx',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfToDocx',
  },
  'pdf-to-markdown': {
    id: 'pdf.toMarkdown',
    slug: 'pdf-to-markdown',
    operation: 'pdf.toMarkdown',
    category: 'Document',
    title: 'PDF to Markdown Converter',
    description: 'Extract PDF or OCR content into clean, structured Markdown.',
    inputTypes: ['pdf'],
    outputTypes: ['markdown'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'pdf.toMarkdown',
      browser: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfToMarkdown',
  },
  'pdf-to-images': {
    id: 'pdf.toImages',
    slug: 'pdf-to-images',
    operation: 'pdf.toImages',
    category: 'Image',
    title: 'PDF to Image Converter',
    description: 'Render every PDF page as a high-resolution PNG or JPG with broad font support.',
    inputTypes: ['pdf'],
    outputTypes: ['png', 'jpg'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'pdf.toImages',
      browser: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: true, maxBytes: 30 * MB, maxFiles: 1 },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfToImages',
  },
  'pdf-ocr': {
    id: 'pdf.ocr',
    slug: 'pdf-ocr',
    operation: 'pdf.ocr',
    category: 'Document',
    title: 'PDF OCR & Text Extractor',
    description: 'Extract text from digital and scanned PDFs.',
    inputTypes: ['pdf'],
    outputTypes: ['txt'],
    availability: 'BETA',
    capability: {
      operation: 'pdf.ocr',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfOcr',
  },
  'url-to-pdf': {
    id: 'url.toPdf',
    slug: 'url-to-pdf',
    operation: 'url.toPdf',
    category: 'Web',
    title: 'URL to PDF Web Capture',
    description: 'Render public webpages with Chromium.',
    inputTypes: ['url'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'url.toPdf',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 4096, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.urlToPdf',
  },
  'url-to-docx': {
    id: 'url.toDocx',
    slug: 'url-to-docx',
    operation: 'url.toDocx',
    category: 'Web',
    title: 'URL to Word Converter',
    description: 'Extract a public webpage into editable DOCX.',
    inputTypes: ['url'],
    outputTypes: ['docx'],
    availability: 'BETA',
    capability: {
      operation: 'url.toDocx',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 4096, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.urlToDocx',
  },
  'html-to-pdf': {
    id: 'html.toPdf',
    slug: 'html-to-pdf',
    operation: 'html.toPdf',
    category: 'Developer',
    title: 'HTML to PDF Template Engine',
    description: 'Render HTML and CSS with Chromium.',
    inputTypes: ['html', 'txt'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'html.toPdf',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.htmlToPdf',
  },
  'markdown-to-pdf': {
    id: 'markdown.toPdf',
    slug: 'markdown-to-pdf',
    operation: 'markdown.toPdf',
    category: 'Developer',
    title: 'Markdown to PDF Converter',
    description: 'Render Markdown as a styled PDF.',
    inputTypes: ['markdown', 'md'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_SERVER',
    capability: {
      operation: 'markdown.toPdf',
      browser: { supported: false },
      node: { supported: false },
      native: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      preferred: 'NATIVE',
    },
    privacy: { browserPreferred: false, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.markdownToPdf',
  },
  'image-to-pdf': {
    id: 'image.toPdf',
    slug: 'image-to-pdf',
    operation: 'image.toPdf',
    category: 'Image',
    title: 'Image to PDF Converter',
    description: 'Convert images into PDF pages.',
    inputTypes: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_BOTH',
    capability: {
      operation: 'image.toPdf',
      browser: { supported: true, maxBytes: 25 * MB, maxFiles: 50 },
      node: { supported: true, maxBytes: 25 * MB, maxFiles: 50 },
      native: { supported: true, maxBytes: 250 * MB, maxFiles: 100 },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.imageToPdf',
  },
  'document-editor': {
    id: 'document.edit',
    slug: 'document-editor',
    operation: 'document.edit',
    category: 'Studio',
    title: 'Online Document Studio',
    description: 'Create and export documents in the browser.',
    inputTypes: ['html', 'markdown', 'txt'],
    outputTypes: ['pdf', 'docx', 'html'],
    availability: 'AVAILABLE_BOTH',
    capability: {
      operation: 'document.edit',
      browser: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      node: { supported: true, maxBytes: 10 * MB, maxFiles: 1 },
      native: { supported: true, maxBytes: 100 * MB, maxFiles: 1 },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.documentEditor',
  },
  'pdf-editor': {
    id: 'pdf.edit',
    slug: 'pdf-editor',
    operation: 'pdf.edit',
    category: 'PDF',
    title: 'Online PDF Text Editor',
    description:
      'Click and replace selectable PDF text, add new text, highlight, draw, and export a new PDF privately in your browser.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
    availability: 'AVAILABLE_LOCAL',
    capability: {
      operation: 'pdf.edit',
      browser: { supported: true, maxBytes: 75 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: false },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
    featureFlag: 'tool.pdfEditor',
  },
  // ── Phase 2: browser tools ──────────────────────────────────
  'split-pdf-by-bookmarks': browserTool({
    slug: 'split-pdf-by-bookmarks',
    operation: 'pdf.splitByBookmarks',
    category: 'PDF',
    title: 'Split PDF by Bookmarks',
    description: 'Create one PDF per chapter using the document outline.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'split-pdf-in-half': browserTool({
    slug: 'split-pdf-in-half',
    operation: 'pdf.splitHalf',
    category: 'PDF',
    title: 'Split PDF Pages in Half',
    description: 'Cut scanned two-page spreads into separate left and right pages.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'split-pdf-by-size': browserTool({
    slug: 'split-pdf-by-size',
    operation: 'pdf.splitBySize',
    category: 'PDF',
    title: 'Split PDF by File Size',
    description: 'Break a large PDF into parts below an email-friendly size limit.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }, 250 * MB),
  'split-pdf-by-text': browserTool({
    slug: 'split-pdf-by-text',
    operation: 'pdf.splitByText',
    category: 'PDF',
    title: 'Split PDF by Text',
    description: 'Start a new PDF at every page that contains a word or phrase.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'remove-pdf-annotations': browserTool({
    slug: 'remove-pdf-annotations',
    operation: 'pdf.removeAnnotations',
    category: 'PDF',
    title: 'Remove PDF Annotations',
    description: 'Delete comments, highlights, stamps and drawings from a PDF.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'flip-pdf': browserTool({
    slug: 'flip-pdf',
    operation: 'pdf.flip',
    category: 'PDF',
    title: 'Flip PDF Pages',
    description: 'Mirror pages horizontally or vertically.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'pdf-bookmarks': browserTool({
    slug: 'pdf-bookmarks',
    operation: 'pdf.addBookmarks',
    category: 'PDF',
    title: 'Add PDF Bookmarks',
    description: 'Create a clickable table of contents in the PDF outline.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'pdf-to-text': browserTool({
    slug: 'pdf-to-text',
    operation: 'pdf.toText',
    category: 'Document',
    title: 'PDF to Text',
    description: 'Extract the text of a digital PDF into a plain text file.',
    inputTypes: ['pdf'],
    outputTypes: ['txt'],
  }),
  'scan-to-pdf': browserTool(
    {
      slug: 'scan-to-pdf',
      operation: 'image.scanToPdf',
      category: 'Image',
      title: 'Scan to PDF',
      description: 'Photograph paper documents with your phone camera and save them as one PDF.',
      inputTypes: ['jpg', 'jpeg', 'png', 'webp'],
      outputTypes: ['pdf'],
    },
    30 * MB,
    50,
  ),

  // ── Phase 2: worker tools ───────────────────────────────────
  'compress-pdf': serverTool({
    slug: 'compress-pdf',
    operation: 'pdf.compress',
    category: 'PDF',
    title: 'Compress PDF',
    description: 'Reduce PDF file size by optimizing images, fonts and structure.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }, 100 * MB),
  'protect-pdf': serverTool({
    slug: 'protect-pdf',
    operation: 'pdf.protect',
    category: 'PDF',
    title: 'Protect PDF',
    description: 'Encrypt a PDF with a password using AES-256.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'unlock-pdf': serverTool({
    slug: 'unlock-pdf',
    operation: 'pdf.unlock',
    category: 'PDF',
    title: 'Unlock PDF',
    description: 'Remove the password from a PDF you are allowed to open.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'repair-pdf': serverTool({
    slug: 'repair-pdf',
    operation: 'pdf.repair',
    category: 'PDF',
    title: 'Repair PDF',
    description: 'Rebuild damaged PDFs and recover readable pages.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'grayscale-pdf': {
    ...serverTool({
      slug: 'grayscale-pdf',
      operation: 'pdf.grayscale',
      category: 'PDF',
      title: 'Grayscale PDF',
      description: 'Convert text, images and graphics to black and white for printing.',
      inputTypes: ['pdf'],
      outputTypes: ['pdf'],
    }),
    capability: {
      operation: 'pdf.grayscale',
      browser: { supported: true, maxBytes: 25 * MB, maxFiles: 1 },
      node: { supported: false },
      native: { supported: true, maxBytes: 50 * MB, maxFiles: 1 },
      preferred: 'BROWSER',
    },
    privacy: { browserPreferred: true, serverRetentionSeconds: TEN_MINUTES },
  },
  'ocr-pdf': serverTool({
    slug: 'ocr-pdf',
    operation: 'pdf.ocrSearchable',
    category: 'PDF',
    title: 'OCR PDF — Searchable PDF',
    description: 'Make scanned PDFs searchable and selectable while keeping their look.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }, 30 * MB),
  'redact-pdf': serverTool({
    slug: 'redact-pdf',
    operation: 'pdf.redact',
    category: 'PDF',
    title: 'Redact PDF',
    description: 'Permanently remove words, emails, phone and card numbers from a PDF.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'extract-images-from-pdf': serverTool({
    slug: 'extract-images-from-pdf',
    operation: 'pdf.extractImages',
    category: 'Image',
    title: 'Extract Images from PDF',
    description: 'Save every embedded picture from a PDF in its original quality.',
    inputTypes: ['pdf'],
    outputTypes: ['zip'],
  }),
  'pdf-to-excel': serverTool({
    slug: 'pdf-to-excel',
    operation: 'pdf.toExcel',
    category: 'Document',
    title: 'PDF to Excel',
    description: 'Pull tables out of PDFs into an editable Excel workbook.',
    inputTypes: ['pdf'],
    outputTypes: ['xlsx'],
  }),
  'pdf-to-powerpoint': serverTool({
    slug: 'pdf-to-powerpoint',
    operation: 'pdf.toPptx',
    category: 'Document',
    title: 'PDF to PowerPoint',
    description: 'Turn PDF pages into editable PowerPoint slides.',
    inputTypes: ['pdf'],
    outputTypes: ['pptx'],
  }),
  'pdf-to-pdfa': serverTool({
    slug: 'pdf-to-pdfa',
    operation: 'pdf.toPdfA',
    category: 'PDF',
    title: 'PDF to PDF/A',
    description: 'Convert to the ISO archival PDF/A format for long-term storage.',
    inputTypes: ['pdf'],
    outputTypes: ['pdf'],
  }),
  'powerpoint-to-pdf': serverTool({
    slug: 'powerpoint-to-pdf',
    operation: 'pptx.toPdf',
    category: 'Document',
    title: 'PowerPoint to PDF',
    description: 'Convert PPTX presentations to PDF with LibreOffice.',
    inputTypes: ['pptx'],
    outputTypes: ['pdf'],
  }),
  'excel-to-pdf': serverTool({
    slug: 'excel-to-pdf',
    operation: 'xlsx.toPdf',
    category: 'Document',
    title: 'Excel to PDF',
    description: 'Convert XLSX spreadsheets to PDF with LibreOffice.',
    inputTypes: ['xlsx'],
    outputTypes: ['pdf'],
  }),
} satisfies Record<string, CanonicalToolDefinition>;

export type ToolSlug = keyof typeof TOOL_REGISTRY;

export function getToolDefinition(slug: string): CanonicalToolDefinition | undefined {
  return Object.hasOwn(TOOL_REGISTRY, slug) ? TOOL_REGISTRY[slug as ToolSlug] : undefined;
}

export function listToolDefinitions(): CanonicalToolDefinition[] {
  return Object.values(TOOL_REGISTRY);
}

type ManifestRoute = `/${string}`;
type QueueIdentifier = `${string}:${string}`;

interface ManifestBase {
  key: string;
  name: string;
  description: string;
  flag: string;
  requiredEntitlement?: string;
  routes: { web: ManifestRoute; api: ManifestRoute; workspace?: ManifestRoute };
  queues: readonly QueueIdentifier[];
  published: boolean;
}

export interface FreeToolManifest extends ManifestBase {
  type: 'free-tool';
  slug: string;
  processing: 'client' | 'server';
  seo: { title: string; description: string; faq: Array<{ question: string; answer: string }> };
}

export interface CommercialProductManifest extends ManifestBase {
  type: 'paid-product' | 'licensed-app';
}

export type ProductManifest = FreeToolManifest | CommercialProductManifest;

const TOOL_MANIFESTS: readonly FreeToolManifest[] = listToolDefinitions().map((tool) => {
  const processing = tool.capability.preferred === 'BROWSER' ? 'client' : 'server';
  return {
    key: tool.slug, slug: tool.slug, name: tool.title, description: tool.description, type: 'free-tool',
    flag: 'FEATURE_DOCS', requiredEntitlement: 'docs.access', processing,
    routes: { web: `/tools/${tool.slug}`, api: `/api/v1/tools/${tool.slug}` },
    queues: processing === 'client' ? [] : ['docs:convert'],
    seo: {
      title: tool.title, description: tool.description,
      faq: [
        { question: `What does ${tool.title} accept?`, answer: `Supported inputs include ${tool.inputTypes.join(', ')}.` },
        { question: `What can I download after using ${tool.title}?`, answer: `Available outputs include ${tool.outputTypes.join(', ')}.` },
      ],
    },
    published: tool.availability !== 'COMING_SOON',
  };
});

const COMMERCIAL_MANIFESTS = [
  {
    key: 'blog', name: 'Blog Studio', type: 'paid-product', flag: 'FEATURE_BLOG_STUDIO', requiredEntitlement: 'blog.access',
    description: 'Research, write, publish and export articles.',
    routes: { web: '/saas/blog-studio', api: '/api/v1/blog-studio', workspace: '/app/blog-studio' },
    queues: ['blog:generate', 'blog:scrape-storefront'], published: true,
  },
  {
    key: 'invoice', name: 'Invoice Studio', type: 'paid-product', flag: 'FEATURE_INVOICING', requiredEntitlement: 'invoice.access',
    description: 'Manage invoices, purchases and stock.',
    routes: { web: '/saas/invoice-inventory', api: '/api/v1/invoicing', workspace: '/app/invoices' },
    queues: [], published: true,
  },
  {
    key: 'memory', name: 'AI Assistant', type: 'paid-product', flag: 'MEMORY_ENABLED', requiredEntitlement: 'memory.access',
    description: 'Use conversations and memory within a project.',
    routes: { web: '/app/assistant', api: '/api/v1/ai', workspace: '/app/assistant' },
    queues: ['memory:maintain'], published: true,
  },
  {
    key: 'scraper', name: 'Scraper', type: 'paid-product', flag: 'FEATURE_SCRAPER', requiredEntitlement: 'scraper.access',
    description: 'Collect authorized public pages and export structured records.',
    routes: { web: '/saas/scraper', api: '/api/v1/scraper', workspace: '/app/products/scraper' },
    queues: ['scraper:crawl'], published: true,
  },
  {
    key: 'commerce', name: 'Commerce Seller Tools', type: 'paid-product', flag: 'FEATURE_COMMERCE', requiredEntitlement: 'commerce.access',
    description: 'Manage seller listings, inventory, prices and orders.',
    routes: { web: '/saas/commerce', api: '/api/v1/commerce', workspace: '/app/products/commerce' },
    queues: ['commerce:sync-orders', 'commerce:sync-products', 'commerce:sync-inventory', 'commerce:apply-change', 'commerce:dead-letter'], published: true,
  },
  {
    key: 'apptoolkitlab-desktop-cli', name: 'AppToolkitLab Desktop CLI', type: 'licensed-app', flag: 'FEATURE_STORE_CHECKOUT',
    description: 'Run conversions on your own machine from the command line.',
    routes: { web: '/software/apptoolkitlab-desktop-cli', api: '/api/v1/products/apptoolkitlab-desktop-cli' },
    queues: [], published: true,
  },
  {
    key: 'nextjs-saas-starter-kit', name: 'Next.js SaaS Starter Kit', type: 'licensed-app', flag: 'FEATURE_STORE_CHECKOUT',
    description: 'Download the licensed starter kit from your software library.',
    routes: { web: '/software/nextjs-saas-starter-kit', api: '/api/v1/products/nextjs-saas-starter-kit' },
    queues: [], published: true,
  },
  {
    key: 'blog-studio-desktop-windows', name: 'Blog Studio for Windows', type: 'licensed-app', flag: 'FEATURE_BLOG_DESKTOP_SALES',
    description: 'Write and edit articles in the licensed desktop app.',
    routes: { web: '/software/blog-studio-desktop-windows', api: '/api/v1/products/blog-studio-desktop-windows' },
    queues: [], published: true,
  },
] as const satisfies readonly CommercialProductManifest[];

const MANIFESTS: readonly ProductManifest[] = [...TOOL_MANIFESTS, ...COMMERCIAL_MANIFESTS];
const MANIFESTS_BY_KEY = new Map(MANIFESTS.map((manifest) => [manifest.key, manifest]));

export function listToolManifests(): readonly FreeToolManifest[] {
  return TOOL_MANIFESTS;
}

export function listCommercialProductManifests(): readonly CommercialProductManifest[] {
  return COMMERCIAL_MANIFESTS;
}

export function listProductManifests(): readonly ProductManifest[] {
  return MANIFESTS;
}

export function getProductManifest(key: string): ProductManifest | undefined {
  return MANIFESTS_BY_KEY.get(key);
}

export function isProductManifestEnabled(manifest: ProductManifest, env: Record<string, string | undefined>): boolean {
  const configured = env[manifest.flag];
  if (manifest.type === 'free-tool') return featureEnabled(configured ?? env.FEATURE_PUBLIC_TOOLS ?? 'true');
  if (manifest.key === 'invoice' && configured === undefined) return env.NODE_ENV !== 'production';
  return featureEnabled(configured);
}
