const assert = require('node:assert/strict');
const test = require('node:test');
const { conversionQualityLevel } = require('@docconv/shared-types');
const { ConversionsService } = require('../dist/products/docs/conversions/conversions.service');

test('conversion quality accounts for editable PDF, OCR, tables and webpages', () => {
  for (const [sourceFormat, targetFormat, settingsJson] of [
    ['pdf', 'docx', undefined],
    ['pdf', 'docx', { pdfFidelityMode: 'ocr' }],
    ['pdf', 'xlsx', undefined],
    ['url', 'docx', undefined],
    ['jpeg', 'docx', undefined],
  ]) {
    assert.equal(conversionQualityLevel({ sourceFormat, targetFormat, settingsJson }), 'BEST_EFFORT');
  }
  assert.equal(conversionQualityLevel({
    sourceFormat: 'pdf', targetFormat: 'docx', settingsJson: { pdfFidelityMode: 'visual' },
  }), 'HIGH');
});

test('the status response exposes the quality level for an existing conversion', async () => {
  const prisma = {
    conversionJob: {
      findFirst: async () => ({
        id: 'job', status: 'COMPLETED', sourceFormat: 'url', targetFormat: 'docx',
        settingsJson: { urlMaxBytes: 20_000 }, outputFile: { originalFilename: 'page.docx' },
      }),
    },
  };
  const service = new ConversionsService(prisma);
  const status = await service.getJobStatus('job', 'org', 'user');
  assert.equal(status.qualityLevel, 'BEST_EFFORT');
  assert.equal(status.settingsJson, undefined);
  assert.equal(status.outputFilename, 'page.docx');
});
