/**
 * Payslip preview / print (Phase F).
 *
 * Kept apart from `payroll.ts` on purpose: that module is pure database +
 * arithmetic and is loaded by the plain-Node test suite, while this one pulls
 * in the Electron print engine. Nothing here decides any money — it only turns
 * a saved payroll line into a `PrintJob`.
 *
 * Like every other printed document the payslip itself is English; the preview
 * toolbar's labels follow the shop's language (D97).
 */
import { previewDocument, printDocument, type PrintJob } from './printService';
import { buildPayslipHtml, getPayslipData, type PayslipPaper } from './payroll';
import type { PrintPreviewLabels, PrintResult } from '../../shared/types';

function payslipJob(lineId: number, paper: PayslipPaper): PrintJob {
  const data = getPayslipData(lineId);
  if (!data) throw new Error('Payslip not found');
  return {
    html: buildPayslipHtml(data, paper),
    paper,
    printerKey: paper === 'a4' ? 'invoice' : 'receipt',
    jobName: 'Payslip',
  };
}

export function previewPayslip(
  lineId: number,
  paper: PayslipPaper = 'a4',
  labels?: PrintPreviewLabels
): Promise<PrintResult> {
  return previewDocument(payslipJob(lineId, paper), {
    title: 'Payslip',
    labels,
    allowShare: false,
    allowPdf: true,
  });
}

export function printPayslip(lineId: number, paper: PayslipPaper = 'a4'): Promise<PrintResult> {
  return printDocument(payslipJob(lineId, paper));
}
